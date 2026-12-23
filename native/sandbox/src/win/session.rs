//! Work behind the wall, with stdin, stdout and stderr passed straight through.
//!
//! Launcher (real user) --CreateProcessWithLogonW--> runner (sandbox user, locked) --> CLI
//! (sandbox user, token without the real user's logon SID, own window station, one job).
//!
//! The launcher holds a second job around the runner: when the launcher ends, however it ends,
//! Windows ends everything inside, also a process that locked itself.
//!
//! stdin carries a length-prefixed order first, then the caller's bytes unchanged.

use super::job::Job;
use super::proc::{dup_inheritable, ended, pipe_for, read_thread, spawn_on, wait, Handle};
use super::sid::wide;
use super::station::Station;
use super::{account, home, lock, names, state, sweep, token};
use crate::spec::{Limits, RunSpec, RUNNER_FAILED, RUNNER_PREFIX};
use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{ERROR_BROKEN_PIPE, HANDLE};
use windows::Win32::Storage::FileSystem::ReadFile;
use windows::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows::Win32::System::Pipes::PeekNamedPipe;
use windows::Win32::System::Threading::{
    CreateProcessWithLogonW, OpenProcess, ResumeThread, TerminateProcess, CREATE_NO_WINDOW, CREATE_PROCESS_LOGON_FLAGS, CREATE_SUSPENDED, PROCESS_INFORMATION,
    PROCESS_SYNCHRONIZE, STARTF_USESTDHANDLES, STARTUPINFOW,
};

pub const RUNNER_ARG: &str = "session-runner";
/// How long the CLI may live on after its caller is gone.
const ORPHAN_GRACE: Duration = Duration::from_secs(10);

/// What the runner is to do as the sandbox user.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Order {
    /// Run a command behind the wall. `stop_on_eof`: stop it when the caller's stdin closes (a
    /// server), or let it finish (a one-shot command).
    Cli { run: RunSpec, stop_on_eof: bool },
    /// End every process of the sandbox account. `caller`: SID of the real user.
    Sweep { caller: String },
    /// Empty home and tmp.
    Clean { keep_sign_ins: bool },
}

#[derive(Serialize, Deserialize)]
struct Envelope {
    order: Order,
    /// When this process ends, the CLI is stopped.
    launcher: u32,
}

struct Started {
    process: Handle,
    job: Job,
    to: std::fs::File,
    out: Handle,
    err: Handle,
}

/// Start the runner with an order; its stdin stays open for the caller's bytes.
fn start(exe: &Path, order: &Order) -> Result<Started> {
    let st = state::State::load()?.ok_or_else(|| anyhow!("the sandbox is not installed"))?;
    let password = String::from_utf8(account::unprotect(&std::fs::read(state::cred_path()).context("read cred.bin")?)?).context("password is not UTF-8")?;
    names::allow(&st.user_sid)?;
    lock::let_watch(&st.user_sid)?;
    let runner = stage_runner(exe)?;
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
    let job = Job::new(&Limits::default())?;
    unsafe {
        CreateProcessWithLogonW(
            PCWSTR(user.as_ptr()),
            PCWSTR(domain.as_ptr()),
            PCWSTR(pass.as_ptr()),
            CREATE_PROCESS_LOGON_FLAGS(0), // no Windows profile: its registry could not be written then
            PCWSTR(app.as_ptr()),
            PWSTR(line.as_mut_ptr()),
            CREATE_NO_WINDOW | CREATE_SUSPENDED,
            None,
            PCWSTR(cwd.as_ptr()),
            &si,
            &mut pi,
        )
        .context("CreateProcessWithLogonW (is the Secondary Logon service off?)")?;
    }
    drop(password);
    let (process, thread) = (Handle(pi.hProcess), Handle(pi.hThread));
    if let Err(e) = job.assign(process.0) {
        unsafe {
            let _ = TerminateProcess(process.0, 1);
        }
        return Err(e.context("put the runner in a job"));
    }
    unsafe {
        ResumeThread(thread.0);
    }
    drop((in_r, out, err));

    let mut to = into_file(in_w);
    let head = serde_json::to_vec(&Envelope { order: order.clone(), launcher: std::process::id() })?;
    to.write_all(&(head.len() as u32).to_le_bytes()).context("send the order")?;
    to.write_all(&head).context("send the order")?;
    Ok(Started { process, job, to, out: out_r, err: err_r })
}

fn into_file(h: Handle) -> std::fs::File {
    let f = unsafe { std::fs::File::from_raw_handle(h.0 .0 as _) };
    std::mem::forget(h); // the File owns the handle now
    f
}

/// Launcher side, stdio passed through. Blocks until the CLI ends; returns its exit code.
pub fn run(exe: &Path, order: &Order) -> Result<i32> {
    let Started { process, job, mut to, out, err } = start(exe, order)?;
    std::thread::spawn(move || {
        let mut from = std::io::stdin().lock();
        let mut buf = vec![0u8; 64 * 1024];
        while let Ok(n) = from.read(&mut buf) {
            if n == 0 || to.write_all(&buf[..n]).is_err() {
                break;
            }
        }
    });
    let to_out = std::thread::spawn(move || forward(out, std::io::stdout()));
    let to_err = std::thread::spawn(move || forward(err, std::io::stderr()));
    let code = wait(process.0, None)?.unwrap_or(1) as i32;
    drop(job); // what the CLI left behind ends here, and with it the last holders of the pipes
    let _ = to_out.join();
    let _ = to_err.join();
    Ok(code)
}

/// Launcher side, for the program's own questions: `input` in, output back.
pub fn ask(exe: &Path, order: &Order, input: &[u8], limit: Duration) -> Result<String> {
    let Started { process, job, mut to, out, err } = start(exe, order)?;
    let _ = to.write_all(input);
    drop(to);
    let (out, err) = (read_thread(out), read_thread(err));
    let code = wait(process.0, Some(limit))?;
    drop(job);
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    match code {
        Some(0) => Ok(String::from_utf8_lossy(&out).into_owned()),
        Some(c) => bail!("exit {c:#x}: {}", String::from_utf8_lossy(&err).trim()),
        None => bail!("no answer after {} s", limit.as_secs()),
    }
}

/// The sandbox user cannot read the real user's profile, where this program often lives: one copy
/// per build in `%ProgramData%\silence-sbx\bin`.
pub fn stage_runner(exe: &Path) -> Result<PathBuf> {
    let meta = std::fs::metadata(exe).with_context(|| format!("stat {}", exe.display()))?;
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let dir = state::bin_dir();
    let dest = dir.join(format!("silence-sandbox-{}-{mtime}.exe", meta.len()));
    if !dest.exists() {
        let tmp = dir.join(format!("{}.partial", std::process::id()));
        std::fs::copy(exe, &tmp).with_context(|| format!("copy the runner to {}", dir.display()))?;
        std::fs::rename(&tmp, &dest)?;
        // Old copies: best effort (one may still be running).
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            if e.path() != dest && e.path().extension().is_some_and(|x| x == "exe") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    Ok(dest)
}

/// The CLI's whole environment: the allowlisted part of `base` (no secrets), with home and temp
/// folders the sandbox user may write in, and every AI's data in the sandbox home.
pub fn cli_env<I>(cwd: &Path, base: I) -> Vec<(String, String)>
where
    I: IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
{
    let tmp = state::tmp_for(cwd);
    let home = state::home_dir();
    let set: [(&str, PathBuf); 11] = [
        // Certificate revocation checks connect directly, which the firewall stops. curl reads
        // `ssl-revoke-best-effort` from $CURL_HOME/.curlrc (see `home.rs`); cargo knows only on/off.
        ("CURL_HOME", home.clone()),
        ("CARGO_HTTP_CHECK_REVOKE", "false".into()),
        ("TEMP", tmp.clone()),
        ("TMP", tmp),
        ("USERPROFILE", home.clone()),
        ("HOME", home.clone()),
        ("APPDATA", home.join("AppData").join("Roaming")),
        ("LOCALAPPDATA", home.join("AppData").join("Local")),
        ("HOMEPATH", home.to_string_lossy().trim_start_matches(|c: char| c != '\\').into()),
        ("CODEX_HOME", home.join(".codex")), // it ignores USERPROFILE
        ("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "true".into()), // there is no Credential Manager without a profile
    ];
    let mut env: Vec<(String, String)> = crate::env::scrub(base)
        .into_iter()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .filter(|(k, _)| !set.iter().any(|(o, _)| o.eq_ignore_ascii_case(k)))
        .collect();
    env.extend(set.map(|(k, v)| (k.to_string(), v.to_string_lossy().into_owned())));
    env
}

/// Copy until the CLI and everything it started closed the pipe; pass each piece on at once.
fn forward(from: Handle, mut to: impl Write) {
    let mut file = into_file(from);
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
    let Envelope { order, launcher } = serde_json::from_slice(&head).context("parse the order")?;
    let (run, stop_on_eof) = match order {
        Order::Cli { run, stop_on_eof } => (run, stop_on_eof),
        Order::Sweep { caller } => {
            println!("{}", serde_json::to_string(&sweep::sweep_as_sandbox(&caller)?)?);
            return Ok(0);
        }
        Order::Clean { keep_sign_ins } => {
            println!("{}", serde_json::to_string(&home::clean(keep_sign_ins)?)?);
            return Ok(0);
        }
    };

    let launcher = Handle(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, launcher) }.context("watch the launcher")?);
    let me = crate::owner_only::current_user_sid()?;
    let station = Station::create(&me)?;
    let restricted = token::walled_own_token()?;
    for (k, dir) in &run.env {
        if ["TEMP", "CODEX_HOME"].iter().any(|n| k.eq_ignore_ascii_case(n)) {
            let _ = std::fs::create_dir_all(dir); // here, as the sandbox user: the real user never writes in this area
        }
    }
    let job = Job::new(&run.limits)?;
    let (cin, out, err) = unsafe { (dup_inheritable(stdin)?, dup_inheritable(GetStdHandle(STD_OUTPUT_HANDLE)?)?, dup_inheritable(GetStdHandle(STD_ERROR_HANDLE)?)?) };
    // Last step before the CLI starts: afterwards not even the runner can open its own token.
    lock::lock_self()?;
    let child = spawn_on(restricted.0, &run, cin.0, out.0, err.0, &job, Some(&station.path))?;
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
        if stop_on_eof && gone.is_none() && closed(stdin) {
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
