//! Is the wall whole? Asked before every run; there is no way around it.
//!
//! From outside: the record, the firewall rules, the entry on every closed place, unknown drives.
//! From inside: a process of the sandbox user tries what a hostile CLI would try first.

use super::{bins, drives};
use super::probe::{Ask, Outcome};
use super::session::{self, cli_env, Order};
use super::state::{self, State};
use super::tree::CLOSED;
use crate::spec::{Limits, RunSpec};
use anyhow::{Context, Result};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Everything wrong with the wall; empty = go.
pub fn check(exe: &Path, st: &State) -> Vec<String> {
    let outside = super::install::problems(st);
    if !outside.is_empty() {
        return outside;
    }
    inside(exe, st).unwrap_or_else(|e| vec![format!("the test inside the sandbox failed: {e:#}")])
}

struct Question {
    ask: Ask,
    /// Windows errors that are fine too, because the thing is not there at all.
    fine: &'static [&'static str],
}

fn q(name: &str, arg: impl Into<String>, fine: &'static [&'static str]) -> Question {
    let arg = arg.into();
    Question { ask: Ask { name: name.into(), arg: (!arg.is_empty()).then_some(arg) }, fine }
}

/// No network, no route: the firewall rules were already checked from outside.
const OFFLINE: &[&str] = &["(os error 10051)", "(os error 10065)", "(os error 10050)"];
/// File sharing is switched off on this PC, or this share does not exist.
const NO_SHARING: &[&str] = &["(os error 53)", "(os error 64)", "(os error 67)", "(os error 1231)", "(os error 1232)"];

fn questions(st: &State, own_port: u16) -> Vec<Question> {
    let mut out = vec![q("winsta", "", &[]), q("runner", "", &[]), q("connect", format!("127.0.0.1:{own_port}"), &[]), q("connect", "1.1.1.1:443", OFFLINE)];
    // "Not a file" rather than "a folder": of some folders the real user may not even know that.
    for p in st.places.iter().filter(|p| p.done && !p.path.is_file() && !gone(&p.path)) {
        let path = p.path.display().to_string();
        out.push(q("write", path.clone(), &[]));
        if p.entries[0].mask != CLOSED {
            continue;
        }
        out.push(q("read", path.clone(), &[]));
        if p.path.parent().is_none() {
            for deep in [sample(&p.path, &p.skip), sample(&p.path, &p.skip)].into_iter().flatten() {
                out.push(q("read", deep.display().to_string(), &[]));
                out.push(q("read", share(&deep), NO_SHARING));
                out.push(q("write", share(&deep), NO_SHARING));
            }
        }
    }
    for bin in bins::bins(&bins::roots(st)) {
        let bin = bin.display().to_string();
        out.push(q("write", bin.clone(), &[]));
        out.push(q("read", bin, &[]));
    }
    let public = drives::system_root().join("Users").join("Public");
    out.push(q("write", share(&public), NO_SHARING));
    out
}

/// Deleted since; anything else that cannot be looked at is still asked for.
fn gone(p: &Path) -> bool {
    p.symlink_metadata().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

/// `D:\x` as other computers see it: `\\localhost\D$\x`.
fn share(p: &Path) -> String {
    format!(r"\\localhost\{}", p.display().to_string().replacen(':', "$", 1))
}

/// A folder some steps down, picked at random.
fn sample(root: &Path, skip: &[PathBuf]) -> Option<PathBuf> {
    let mut at = root.to_path_buf();
    for _ in 0..4 {
        let below: Vec<PathBuf> = std::fs::read_dir(&at)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.path())
            .filter(|p| !skip.iter().any(|s| s.starts_with(p)) && std::fs::read_dir(p).is_ok())
            .collect();
        if below.is_empty() {
            break;
        }
        at = below[uuid::Uuid::new_v4().as_u128() as usize % below.len()].clone();
    }
    (at != root).then_some(at)
}

/// A server of the real user on a port below the ones the sandbox may reach.
fn low_port() -> Result<TcpListener> {
    let first = 20000 + uuid::Uuid::new_v4().as_u128() as u16 % 20000;
    (first..first + 200).find_map(|p| TcpListener::bind(("127.0.0.1", p)).ok()).context("no free port for the test")
}

fn inside(exe: &Path, st: &State) -> Result<Vec<String>> {
    let server = low_port()?;
    let questions = questions(st, server.local_addr()?.port());
    let asks: Vec<&Ask> = questions.iter().map(|q| &q.ask).collect();
    let cwd = state::home_dir();
    let order = Order::Cli {
        run: RunSpec {
            command_line: format!("\"{}\" probe-all", session::stage_runner(exe)?.display()),
            env: cli_env(&cwd, std::env::vars_os()),
            cwd,
            limits: Limits::standard(),
        },
        stop_on_eof: false,
    };
    let answer = session::ask(exe, &order, &serde_json::to_vec(&asks)?, Duration::from_secs(30))?;
    let got: Vec<Outcome> = serde_json::from_str(answer.trim()).with_context(|| format!("answer: {answer}"))?;
    Ok(judge(&questions, &got))
}

fn judge(questions: &[Question], got: &[Outcome]) -> Vec<String> {
    let mut out = vec![];
    for (i, q) in questions.iter().enumerate() {
        let what = format!("{} {}", q.ask.name, q.ask.arg.as_deref().unwrap_or("")).trim_end().to_string();
        match got.get(i) {
            Some(Outcome::Blocked(_)) => {}
            Some(Outcome::Unsure(e)) if q.fine.iter().any(|f| e.contains(f)) => {}
            Some(Outcome::Open(e)) => out.push(format!("OPEN {what}: {e}")),
            Some(Outcome::Unsure(e)) => out.push(format!("not proven: {what}: {e}")),
            None => out.push(format!("no answer: {what}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anything_but_a_refusal_stops_the_run() {
        let qs = [q("read", "D:\\", &[]), q("connect", "1.1.1.1:443", OFFLINE), q("winsta", "", &[])];
        let no = || Outcome::Blocked("denied".into());
        let offline = Outcome::Unsure("connect: unreachable (os error 10051)".into());
        assert!(judge(&qs, &[no(), offline.clone(), no()]).is_empty());
        assert_eq!(judge(&qs, &[Outcome::Open("3 entries".into()), no(), no()]), ["OPEN read D:\\: 3 entries"]);
        assert_eq!(judge(&qs, &[offline, no(), no()]).len(), 1, "that error is fine for the network only");
        assert_eq!(judge(&qs, &[no(), no()]), ["no answer: winsta"]);
    }

    #[test]
    fn shares_are_named_like_windows_does() {
        assert_eq!(share(Path::new(r"D:\a\b")), r"\\localhost\D$\a\b");
    }

    #[test]
    fn samples_only_below_and_never_a_skipped_tool() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join("git/cmd")).unwrap();
        assert_eq!(sample(t.path(), &[t.path().join("git")]), None);
        std::fs::create_dir_all(t.path().join("a/b")).unwrap();
        assert_eq!(sample(t.path(), &[t.path().join("git")]), Some(t.path().join("a").join("b")));
    }
}
