//! Command line of `silence-sandbox.exe`.

use super::install::{self, Options, Status};
use super::progress::Progress;
use super::session::{self, cli_env, Order};
use super::state::{self, State};
use super::{admin, bins, gate, home, probe, selfcheck, sweep};
use crate::spec::{Limits, RunSpec, RUNNER_FAILED, WALL_FAILED};
use anyhow::{bail, Context, Result};
use std::path::PathBuf;
use std::time::Duration;

const HELP: &str = "silence-sandbox
  status                       installed or not, and what is wrong (JSON)
  install [--read <dir>]…      put the wall up, or repair it (one Windows prompt, progress as JSON lines)
      --read <dir>             a tool folder that stays readable on a closed drive (default: Git)
      --rehearse               close the other drives, open them, compare, then close them
  uninstall                    take everything back (one Windows prompt)
  run [options] -- <command>   test the wall, then run a command behind it, stdio passed through
      --cwd <dir>              folder to start in (default: the sandbox home)
      --path <dirs>            put these folders first in PATH
      --env KEY=VALUE          set a variable (repeatable)
      --serve                  stop the command when stdin closes
  stop [--elevated]            end every process of the sandbox account; --elevated also finds
                               one that hides (Windows prompt)
  clean                        empty the sandbox home and temp folder, keep the AI sign-ins
  sign-out                     the same, sign-ins too
Exit codes of run: the command's own; 23526 = the wall is not whole, nothing was started;
23525 = the sandbox itself failed.";

pub fn main(args: &[String]) -> i32 {
    match dispatch(args) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("silence-sandbox: {e:#}");
            if args.first().is_some_and(|a| a == "run") { RUNNER_FAILED } else { 1 }
        }
    }
}

fn dispatch(args: &[String]) -> Result<i32> {
    let rest = args.get(1..).unwrap_or_default();
    match args.first().map(String::as_str) {
        Some("status") => {
            let s = install::status()?;
            println!("{}", serde_json::to_string_pretty(&s)?);
            Ok(if matches!(s, Status::Ready { .. }) { 0 } else { 3 })
        }
        Some(what @ ("install" | "uninstall")) => {
            let mut o = options(rest)?.0;
            if what == "install" && o.readable.is_empty() {
                o.readable.extend(install::find_git());
            }
            install::ask(what, &o)
        }
        Some("elevated") => elevated(rest),
        Some("run") => run(rest),
        Some("stop") => stop(rest.iter().any(|a| a == "--elevated")),
        Some(what @ ("clean" | "sign-out")) => {
            let door = gate::close_door()?;
            let _alone = door.empty(Duration::from_secs(1))?;
            let answer = session::ask(&std::env::current_exe()?, &Order::Clean { keep_sign_ins: what == "clean" }, b"", Duration::from_secs(300))?;
            let c: home::Cleaned = serde_json::from_str(answer.trim())?;
            println!("{}", serde_json::to_string(&c)?);
            Ok(if c.left.is_empty() { 0 } else { 3 })
        }
        // Inside the sandbox.
        Some("probe") => Ok(probe::main(args.get(1).context("probe name")?, args.get(2).map(String::as_str))),
        Some("probe-all") => probe::main_all(),
        Some(session::RUNNER_ARG) => Ok(session::runner_main()),
        _ => {
            println!("{HELP}");
            Ok(2)
        }
    }
}

/// Options of install, plus `--for` and `--progress` of its administrator side.
fn options(args: &[String]) -> Result<(Options, Option<String>, Option<PathBuf>)> {
    let (mut o, mut owner, mut progress) = (Options::default(), None, None);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = || it.next().cloned().with_context(|| format!("{a} needs a value"));
        match a.as_str() {
            "--read" => o.readable.push(value()?.into()),
            "--rehearse" => o.rehearse = true,
            "--for" => owner = Some(value()?),
            "--progress" => progress = Some(value()?.into()),
            _ => bail!("unknown option {a}"),
        }
    }
    Ok((o, owner, progress))
}

/// The administrator side, started by `install::ask` or `stop`.
fn elevated(args: &[String]) -> Result<i32> {
    let what = args.first().context("work")?;
    let (o, owner, progress) = options(&args[1..])?;
    let say = Progress::to_file(&progress.context("--progress")?)?;
    if what == "stop" {
        let st = State::load()?.context("the sandbox is not installed")?;
        let swept = admin::end_all(&st.user_sid)?;
        say.note(serde_json::to_string(&swept)?);
        return Ok(if swept.left.is_empty() { 0 } else { 3 });
    }
    Ok(install::work(what, &owner.context("--for")?, &o, &say))
}

fn stop(elevated: bool) -> Result<i32> {
    if elevated && !admin::is_elevated() {
        return install::ask("stop", &Options::default());
    }
    let door = gate::close_door()?; // no new runs from here on
    let swept: sweep::Swept = if elevated {
        admin::end_all(&State::load()?.context("the sandbox is not installed")?.user_sid)?
    } else {
        let order = Order::Sweep { caller: crate::owner_only::current_user_sid()? };
        serde_json::from_str(session::ask(&std::env::current_exe()?, &order, b"", Duration::from_secs(20))?.trim())?
    };
    println!("{}", serde_json::to_string(&swept)?);
    let _alone = door.empty(Duration::from_secs(10))?; // their launchers are gone too
    if let Some(st) = State::load()?.filter(|s| swept.left.is_empty() && s.missing_step().is_none()) {
        bins::settle(&bins::roots(&st), &st.user_sid, &bins::notes_dir());
    }
    Ok(if swept.left.is_empty() { 0 } else { 3 })
}

fn run(args: &[String]) -> Result<i32> {
    let (mut cwd, mut path, mut extra, mut serve) = (state::home_dir(), None::<String>, Vec::<(String, String)>::new(), false);
    let mut it = args.iter();
    let command: Vec<&String> = loop {
        let Some(a) = it.next() else { bail!("missing -- <command>") };
        let mut value = || it.next().cloned().with_context(|| format!("{a} needs a value"));
        match a.as_str() {
            "--" => break it.collect(),
            "--cwd" => cwd = PathBuf::from(value()?),
            "--path" => path = Some(value()?),
            "--env" => {
                let v = value()?;
                let (k, v) = v.split_once('=').context("--env KEY=VALUE")?;
                extra.push((k.into(), v.into()));
            }
            "--serve" => serve = true,
            _ => bail!("unknown option {a}"),
        }
    };
    if command.is_empty() {
        bail!("missing command");
    }
    let mut env = cli_env(&cwd, std::env::vars_os());
    if let Some(first) = path {
        for (_, v) in env.iter_mut().filter(|(k, _)| k.eq_ignore_ascii_case("PATH")) {
            *v = format!("{first};{v}");
        }
    }
    env.retain(|(k, _)| !extra.iter().any(|(e, _)| e.eq_ignore_ascii_case(k)));
    env.extend(extra);

    let _ = bins::settle_now(); // what it could not do, the check below tells
    let _shared = gate::share()?;
    let exe = std::env::current_exe()?;
    let st = State::load()?;
    let wrong = match &st {
        None => vec!["the sandbox is not installed".into()],
        Some(st) => match st.missing_step() {
            Some(step) => vec![format!("the installation stopped at \"{step}\": run install again")],
            None => selfcheck::check(&exe, st),
        },
    };
    if !wrong.is_empty() {
        wrong.iter().for_each(|w| eprintln!("silence-sandbox: wall: {w}"));
        return Ok(WALL_FAILED);
    }
    let run = RunSpec {
        command_line: command.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" "),
        cwd,
        env,
        limits: Limits { memory_mb: Some(8192), max_processes: Some(256) },
    };
    let st = st.context("the sandbox is not installed")?;
    let roots = bins::roots(&st);
    let note = bins::note(&bins::notes_dir(), &roots)?;
    let code = session::run(&exe, &Order::Cli { run, stop_on_eof: serve });
    bins::ended(&note, &roots, &st.user_sid);
    code
}

/// One argument, quoted the way the Windows C runtime reads it back.
fn quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in arg.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        let n = if c == '"' { slashes * 2 + 1 } else { slashes };
        out.extend(std::iter::repeat_n('\\', n));
        slashes = 0;
        out.push(c);
    }
    out.extend(std::iter::repeat_n('\\', slashes * 2));
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_like_the_c_runtime() {
        assert_eq!(quote("plain"), "plain");
        assert_eq!(quote("two words"), "\"two words\"");
        assert_eq!(quote(r#"a"b"#), r#""a\"b""#);
        assert_eq!(quote(r"C:\a b\"), r#""C:\a b\\""#);
        assert_eq!(quote(""), "\"\"");
    }

    #[test]
    fn unknown_options_are_refused() {
        assert!(options(&["--rehearse".into(), "--read".into(), "D:\\Git".into()]).unwrap().0.rehearse);
        assert!(options(&["--skip-check".into()]).is_err());
        assert!(run(&["--without".into(), "lock".into(), "--".into(), "x".into()]).is_err());
    }
}
