//! Command line of `silence-sandbox.exe`.

use super::session::{self, Session};
use super::{probe, setup, state};
use crate::spec::{Limits, RunSpec};
use anyhow::{bail, Context, Result};
use std::path::PathBuf;

const HELP: &str = "silence-sandbox (trial, T-280.1)
  status                       what is installed on this PC
  run [options] -- <command>   run a command behind the wall, stdio passed through
      --cwd <dir>              folder to start in (default: the sandbox home)
      --path <dirs>            put these folders first in PATH
      --env KEY=VALUE          set a variable (repeatable)
      --serve                  stop the command when stdin closes
      --profile                load the Windows profile of the sandbox user
      --without <part>         lock | station | logon-sid | ui | names (trial only)
  probe <name> [arg]           attack probe, to be started through `run`
  close <dir> | reopen <dir>   no reading or writing there for the sandbox user
  wall-on | wall-off           local ports, file sharing, inbound (elevated prompt)
  setup | uninstall            install or take away everything (elevated prompt)";

pub fn main(args: &[String]) -> i32 {
    match dispatch(args) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("silence-sandbox: {e:#}");
            1
        }
    }
}

fn dispatch(args: &[String]) -> Result<i32> {
    match args.first().map(String::as_str) {
        Some("status") => {
            println!("{}", serde_json::to_string(&setup::status())?);
            Ok(0)
        }
        Some("run") => run(&args[1..]),
        Some("probe") => Ok(probe::main(args.get(1).context("probe name")?, args.get(2).map(String::as_str))),
        Some(session::RUNNER_ARG) => Ok(session::runner_main()),
        Some(what @ ("wall-on" | "wall-off")) => {
            setup::wall(what == "wall-on")?;
            println!("{what}: done");
            Ok(0)
        }
        Some(what @ ("close" | "reopen")) => {
            let dir = PathBuf::from(args.get(1).context("folder")?);
            println!("{} ms", setup::close_folder(&dir, what == "close")?.as_millis());
            Ok(0)
        }
        Some("setup") => setup::setup_elevated().map(|_| 0),
        Some("uninstall") => setup::uninstall_elevated().map(|_| 0),
        _ => {
            println!("{HELP}");
            Ok(2)
        }
    }
}

fn run(args: &[String]) -> Result<i32> {
    let (mut cwd, mut path, mut extra) = (state::home_dir(), None::<String>, Vec::<(String, String)>::new());
    let (mut serve, mut profile, mut without) = (false, false, Vec::new());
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
            "--profile" => profile = true,
            "--without" => without.push(value()?),
            _ => bail!("unknown option {a}"),
        }
    };
    if command.is_empty() {
        bail!("missing command");
    }
    let mut env = setup::default_env(&cwd, std::env::vars_os());
    if let Some(first) = path {
        for (k, v) in env.iter_mut().filter(|(k, _)| k.eq_ignore_ascii_case("PATH")) {
            let _ = k;
            *v = format!("{first};{v}");
        }
    }
    env.retain(|(k, _)| !extra.iter().any(|(e, _)| e.eq_ignore_ascii_case(k)));
    env.extend(extra);
    let session = Session {
        launcher: 0,
        run: RunSpec {
            command_line: command.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" "),
            cwd,
            env,
            limits: Limits { memory_mb: Some(8192), max_processes: Some(256) },
        },
        stop_on_eof: serve,
        without,
    };
    session::run(&std::env::current_exe()?, &session, profile)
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
    use super::quote;

    #[test]
    fn quotes_like_the_c_runtime() {
        assert_eq!(quote("plain"), "plain");
        assert_eq!(quote("two words"), "\"two words\"");
        assert_eq!(quote(r#"a"b"#), r#""a\"b""#);
        assert_eq!(quote(r"C:\a b\"), r#""C:\a b\\""#);
        assert_eq!(quote(""), "\"\"");
    }
}
