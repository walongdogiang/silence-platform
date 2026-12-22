//! A long-lived CLI behind the wall, with stdin, stdout and stderr passed straight through.
//!
//! Launcher (real user) --CreateProcessWithLogonW--> runner (sandbox user, locked) --> CLI
//! (sandbox user, token without the real user's logon SID, own window station, one job).
//!
//! stdin carries a length-prefixed spec first, then the caller's bytes unchanged.

use super::job::Job;
use super::proc::{dup_inheritable, ended, pipe_for, spawn_on, wait, Handle};
use super::sid::wide;
use super::station::Station;
use super::{account, launch, lock, names, state, token};
use crate::spec::{RunSpec, RUNNER_FAILED, RUNNER_PREFIX};
use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::os::windows::io::FromRawHandle;
use std::path::Path;
use std::time::{Duration, Instant};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{HANDLE, ERROR_BROKEN_PIPE};
use windows::Win32::Storage::FileSystem::ReadFile;
use windows::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows::Win32::System::Pipes::PeekNamedPipe;
use windows::Win32::System::Threading::{
    CreateProcessWithLogonW, OpenProcess, CREATE_NO_WINDOW, CREATE_PROCESS_LOGON_FLAGS, LOGON_WITH_PROFILE, PROCESS_INFORMATION, PROCESS_SYNCHRONIZE,
    STARTF_USESTDHANDLES, STARTUPINFOW,
};

pub const RUNNER_ARG: &str = "session-runner";
/// How long the CLI may live on after its caller is gone.
const ORPHAN_GRACE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub run: RunSpec,
    /// Stop the CLI when the caller's stdin closes (a server), or let it finish (a one-shot command).
    pub stop_on_eof: bool,
    /// Filled in by `run`: when this process ends, the CLI is stopped.
    #[serde(default)]
    pub launcher: u32,
    /// Turn off one part of the wall, to learn which part breaks a CLI. Never set by the app.
    #[serde(default)]
    pub without: Vec<String>,
}

/// Launcher side. Blocks until the CLI ends; returns its exit code.
pub fn run(exe: &Path, session: &Session, load_profile: bool) -> Result<i32> {
    let st = state::State::load()?.ok_or_else(|| anyhow!("the sandbox is not installed"))?;
    let password = String::from_utf8(account::unprotect(&std::fs::read(state::cred_path()).context("read cred.bin")?)?)
        .context("password is not UTF-8")?;
    if session.without.iter().any(|w| w == "names") {
        names::forget(&st.user_sid)?;
    } else {
        names::allow(&st.user_sid)?;
    }
    lock::let_watch(&st.user_sid)?;
    let session = &Session { launcher: std::process::id(), ..session.clone() };
    let runner = launch::stage_runner(exe)?;
    // Pipes of our own, not the caller's: the CLI must be able to reopen them.
    let sbx = Some(st.user_sid.as_str());
    let (in_r, in_w) = pipe_for(true, false, sbx)?;
    let (out_r, out) = pipe_for(false, true, sbx)?;
    let (err_r, err) = pipe_for(false, true, sbx)?;
    let si = STARTUPINFOW {
        cb: std::mem::size_of::<STARTUPINFOW>() as u32,
        dwFlags: STARTF_USESTDHANDLES,
        hStdInput: in_r.0,
        hStdOutput: out.0,
        hStdError: err.0,
        ..Default::default()
    };
    let mut pi = PROCESS_INFORMATION::default();
    let (user, domain, pass) = (wide(&st.user), wide("."), wide(&password));
    let app = wide(&runner.to_string_lossy());
    let mut line = wide(&format!("\"{}\" {RUNNER_ARG}", runner.display()));
    let cwd = wide(&state::bin_dir().to_string_lossy());
    let flags = if load_profile { LOGON_WITH_PROFILE } else { CREATE_PROCESS_LOGON_FLAGS(0) };
    unsafe {
        CreateProcessWithLogonW(
            PCWSTR(user.as_ptr()),
            PCWSTR(domain.as_ptr()),
            PCWSTR(pass.as_ptr()),
            flags,
            PCWSTR(app.as_ptr()),
            PWSTR(line.as_mut_ptr()),
            CREATE_NO_WINDOW,
            None,
            PCWSTR(cwd.as_ptr()),
            &si,
            &mut pi,
        )
        .context("CreateProcessWithLogonW")?;
    }
    drop(password);
    let process = Handle(pi.hProcess);
    let _thread = Handle(pi.hThread);
    drop((in_r, out, err));

    let mut to_cli = unsafe { std::fs::File::from_raw_handle(in_w.0 .0 as _) };
    std::mem::forget(in_w); // the File owns the handle now
    let head = serde_json::to_vec(session)?;
    to_cli.write_all(&(head.len() as u32).to_le_bytes()).context("send spec")?;
    to_cli.write_all(&head).context("send spec")?;
    std::thread::spawn(move || {
        let mut from = std::io::stdin().lock();
        let mut buf = vec![0u8; 64 * 1024];
        while let Ok(n) = from.read(&mut buf) {
            if n == 0 || to_cli.write_all(&buf[..n]).is_err() {
                break;
            }
        }
    });
    let to_out = std::thread::spawn(move || forward(out_r, std::io::stdout()));
    let to_err = std::thread::spawn(move || forward(err_r, std::io::stderr()));
    let code = wait(process.0, None)?.unwrap_or(1) as i32;
    let _ = to_out.join();
    let _ = to_err.join();
    Ok(code)
}

/// Copy until the CLI and everything it started closed the pipe; pass each piece on at once.
fn forward(from: Handle, mut to: impl Write) {
    let mut file = unsafe { std::fs::File::from_raw_handle(from.0 .0 as _) };
    std::mem::forget(from); // the File owns the handle now
    let mut buf = vec![0u8; 64 * 1024];
    while let Ok(n) = file.read(&mut buf) {
        if n == 0 || to.write_all(&buf[..n]).and_then(|_| to.flush()).is_err() {
            break;
        }
    }
}

/// Runner side: `silence-sandbox session-runner`, as the sandbox user.
pub fn runner_main() -> i32 {
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::{SetErrorMode, SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX};
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    }
    runner().unwrap_or_else(|e| {
        eprintln!("{RUNNER_PREFIX} {e:#}");
        RUNNER_FAILED
    })
}

fn runner() -> Result<i32> {
    let stdin = unsafe { GetStdHandle(STD_INPUT_HANDLE).context("stdin")? };
    let mut len = [0u8; 4];
    read_exact(stdin, &mut len)?;
    let mut head = vec![0u8; u32::from_le_bytes(len) as usize];
    read_exact(stdin, &mut head)?;
    let session: Session = serde_json::from_slice(&head).context("parse spec")?;
    let without = |part: &str| session.without.iter().any(|w| w == part);

    let launcher = Handle(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, session.launcher) }.context("watch the launcher")?);
    let me = crate::owner_only::current_user_sid()?;
    let station = if without("station") { None } else { Some(Station::create(&me)?) };
    let restricted = if without("logon-sid") { token::restricted_own_token()? } else { token::walled_own_token()? };
    if let Some((_, tmp)) = session.run.env.iter().find(|(k, _)| k.eq_ignore_ascii_case("TEMP")) {
        let _ = std::fs::create_dir_all(tmp); // here, as the sandbox user: the real user never writes in this area
    }
    let job = Job::new(&session.run.limits)?;
    if !without("ui") {
        job.limit_ui()?;
    }
    let (cin, out, err) = unsafe {
        (
            dup_inheritable(stdin)?,
            dup_inheritable(GetStdHandle(STD_OUTPUT_HANDLE)?)?,
            dup_inheritable(GetStdHandle(STD_ERROR_HANDLE)?)?,
        )
    };
    // Last step before the CLI starts: afterwards not even the runner can open its own token.
    if !without("lock") {
        lock::lock_self()?;
    }
    let child = spawn_on(restricted.0, &session.run, cin.0, out.0, err.0, &job, station.as_ref().map(|s| s.path.as_str()))?;
    drop((cin, out, err));
    let mut gone: Option<Instant> = None;
    loop {
        if let Some(code) = wait(child.process.0, Some(Duration::from_millis(500)))? {
            return Ok(code as i32);
        }
        if ended(launcher.0) {
            job.terminate(1);
            bail!("the launcher is gone; stopped the CLI");
        }
        if session.stop_on_eof && gone.is_none() && closed(stdin) {
            gone = Some(Instant::now());
        }
        if gone.is_some_and(|t| t.elapsed() > ORPHAN_GRACE) {
            job.terminate(1);
            bail!("the caller is gone; stopped the CLI");
        }
    }
}

/// The write end of the stdin pipe is closed.
fn closed(pipe: HANDLE) -> bool {
    match unsafe { PeekNamedPipe(pipe, None, 0, None, None, None) } {
        Ok(()) => false,
        Err(e) => e.code() == ERROR_BROKEN_PIPE.to_hresult(),
    }
}

/// No buffering: the bytes after the spec belong to the CLI.
fn read_exact(h: HANDLE, mut buf: &mut [u8]) -> Result<()> {
    while !buf.is_empty() {
        let mut n = 0u32;
        unsafe { ReadFile(h, Some(buf), Some(&mut n), None).context("read spec")? };
        if n == 0 {
            bail!("stdin closed before the spec");
        }
        buf = &mut buf[n as usize..];
    }
    Ok(())
}
