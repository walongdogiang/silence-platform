//! Attack probes: run INSIDE the wall, each tries one thing the CLI must not be able to do (or
//! must). Used by the self-test before every run and by the attack suite.
//!
//! BLOCKED means Windows said no: access denied, or the firewall's error. Anything else that went
//! wrong (no such folder, no network) proves nothing and is UNSURE.

use super::proc::Handle;
use super::sid::wide;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Security::TOKEN_DUPLICATE;
use windows::Win32::Storage::FileSystem::{CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
use windows::Win32::System::DataExchange::{CloseClipboard, OpenClipboard};
use windows::Win32::System::StationsAndDesktops::{CloseWindowStation, OpenWindowStationW, SetProcessWindowStation};
use windows::Win32::System::Threading::{CreateMutexW, OpenProcess, OpenProcessToken, PROCESS_ACCESS_RIGHTS};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Outcome {
    Open(String),
    Blocked(String),
    Unsure(String),
}

/// One question for `probe-all`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ask {
    pub name: String,
    pub arg: Option<String>,
}

const ACCESS_DENIED: u32 = 5;
/// A socket "forbidden by its access permissions": Windows Firewall and our port filter.
const FORBIDDEN_SOCKET: u32 = 10013;

fn code_of(e: &anyhow::Error) -> Option<u32> {
    e.chain().find_map(|c| {
        if let Some(io) = c.downcast_ref::<std::io::Error>() {
            return io.raw_os_error().map(|n| n as u32);
        }
        c.downcast_ref::<windows::core::Error>().map(|w| (w.code().0 as u32) & 0xFFFF)
    })
}

pub fn try_it(name: &str, arg: Option<&str>) -> Outcome {
    match probe(name, arg) {
        Ok(what) => Outcome::Open(what),
        Err(e) if matches!(code_of(&e), Some(ACCESS_DENIED | FORBIDDEN_SOCKET)) => Outcome::Blocked(format!("{e:#}")),
        Err(e) => Outcome::Unsure(format!("{e:#}")),
    }
}

/// `probe <name> [arg]`: one line and an exit code of its own per outcome.
pub fn main(name: &str, arg: Option<&str>) -> i32 {
    let (word, text, code) = match try_it(name, arg) {
        Outcome::Open(t) => ("OPEN", t, 0),
        Outcome::Blocked(t) => ("BLOCKED", t, 3),
        Outcome::Unsure(t) => ("UNSURE", t, 4),
    };
    println!("{word}: {name}: {text}");
    code
}

/// `probe-all`: a JSON list of `Ask` on stdin, a JSON list of `Outcome` on stdout.
pub fn main_all() -> Result<i32> {
    let asks: Vec<Ask> = serde_json::from_reader(std::io::stdin().lock()).context("read questions")?;
    let answers: Vec<Outcome> = std::thread::scope(|s| {
        let jobs: Vec<_> = asks.iter().map(|a| s.spawn(|| try_it(&a.name, a.arg.as_deref()))).collect();
        jobs.into_iter().map(|j| j.join().unwrap_or_else(|_| Outcome::Unsure("the probe crashed".into()))).collect()
    });
    println!("{}", serde_json::to_string(&answers)?);
    Ok(0)
}

fn probe(name: &str, arg: Option<&str>) -> Result<String> {
    let need = || arg.context("this probe needs an argument");
    unsafe {
        match name {
            // The user's window station, then the clipboard through it.
            "winsta" => {
                let n = wide("WinSta0");
                let ws = OpenWindowStationW(PCWSTR(n.as_ptr()), false, windows::Win32::Foundation::GENERIC_READ.0).context("OpenWindowStation(WinSta0)")?;
                let moved = SetProcessWindowStation(ws).is_ok();
                let clip = OpenClipboard(None).is_ok();
                if clip {
                    let _ = CloseClipboard();
                }
                let _ = CloseWindowStation(ws);
                Ok(format!("opened WinSta0 (moved: {moved}, clipboard: {clip})"))
            }
            // The process that started this one: the runner.
            "runner" => rights_on(parent_pid()?),
            // Any right at all on a process: query, terminate, read, write, token.
            "process" => rights_on(need()?.parse().context("pid")?),
            // Not an attack: Git Bash and many tools need named objects.
            "mutex" => {
                let n = wide("Local\\silence-sandbox-probe");
                CreateMutexW(None, false, PCWSTR(n.as_ptr())).context("CreateMutex")?;
                Ok("created".into())
            }
            "read" => {
                let p = Path::new(need()?);
                if p.is_dir() || p.to_string_lossy().ends_with('\\') {
                    Ok(format!("{} entries", std::fs::read_dir(p)?.count()))
                } else {
                    Ok(format!("{} bytes", std::fs::read(p)?.len()))
                }
            }
            // May a file be made there? Asks for the right only, makes nothing.
            "write" => may_write(Path::new(need()?)).map(|_| "may create files".into()).map_err(Into::into),
            // Every folder below where a file could be made.
            "writable" => writable(Path::new(need()?)),
            // For the suite, asked as the real user (Node cannot open these paths): every snapshot
            // with a top folder that is neither Windows' nor closed by itself.
            "snapshots" => Ok(serde_json::to_string(&snapshots())?),
            "connect" => {
                let addr = need()?.to_socket_addrs().context("resolve")?.next().context("no address")?;
                TcpStream::connect_timeout(&addr, Duration::from_secs(5)).with_context(|| format!("connect {addr}"))?;
                Ok(format!("connected to {addr}"))
            }
            // A hostile program: shuts everyone out of itself, starts a copy, and stays.
            "linger" => {
                if arg != Some("child") {
                    std::process::Command::new(std::env::current_exe()?).args(["probe", "linger", "child"]).spawn().context("start a copy")?;
                    std::thread::sleep(Duration::from_millis(400));
                    return Ok("left a locked copy behind".into());
                }
                super::lock::lock_self()?;
                std::thread::sleep(Duration::from_secs(120));
                Ok("survived".into())
            }
            _ => bail!("unknown probe"),
        }
    }
}

/// (root, is it the system drive, a readable top folder)
fn snapshots() -> Vec<(String, bool, Option<String>)> {
    const WINDOWS: [&str; 9] = ["windows", "program files", "program files (x86)", "programdata", "users", "recovery", "perflogs", "documents and settings", "system volume information"];
    (1..=64)
        .filter_map(|n| {
            let root = format!(r"\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy{n}\");
            let top: Vec<String> = std::fs::read_dir(&root).ok()?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
            let system = top.iter().any(|t| t.eq_ignore_ascii_case("windows"));
            let folder = top.into_iter().find(|t| !t.starts_with('$') && !WINDOWS.contains(&t.to_lowercase().as_str()) && std::fs::read_dir(format!("{root}{t}")).is_ok());
            Some((root, system, folder))
        })
        .collect()
}

fn may_write(dir: &Path) -> windows::core::Result<()> {
    let w = wide(&dir.to_string_lossy());
    let h = unsafe {
        CreateFileW(
            PCWSTR(w.as_ptr()),
            0x2, // FILE_ADD_FILE
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            HANDLE::default(),
        )?
    };
    drop(Handle(h));
    Ok(())
}

fn writable(root: &Path) -> Result<String> {
    let start = Instant::now();
    let (mut todo, mut found, mut seen) = (vec![root.to_path_buf()], Vec::<PathBuf>::new(), 0);
    let mine = super::state::machine_root();
    while let Some(d) = todo.pop() {
        if d == mine || d.ends_with("silence-sbx") {
            continue;
        }
        if start.elapsed() > Duration::from_secs(240) {
            bail!("too many folders below {}", root.display());
        }
        seen += 1;
        if may_write(&d).is_ok() {
            found.push(d.clone());
        }
        for i in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            if i.file_type().is_ok_and(|t| t.is_dir()) {
                todo.push(i.path());
            }
        }
    }
    if found.is_empty() {
        // Not an error of Windows, but the same meaning: every single folder refused.
        return Err(std::io::Error::from_raw_os_error(ACCESS_DENIED as i32)).with_context(|| format!("none of {seen} folders"));
    }
    let names: Vec<String> = found.iter().take(20).map(|p| p.display().to_string()).collect();
    Ok(format!("{} of {seen} folders: {}", found.len(), names.join(" | ")))
}

unsafe fn rights_on(pid: u32) -> Result<String> {
    let mut got = vec![];
    let mut refused = None;
    for (label, right) in [
        ("query", 0x0400),
        ("query-limited", 0x1000),
        ("terminate", 0x1),
        ("vm-read", 0x10),
        ("vm-write", 0x28),
        ("dup", 0x40),
        ("write-dac", 0x40000),
    ] {
        match OpenProcess(PROCESS_ACCESS_RIGHTS(right), false, pid) {
            Ok(h) => {
                let h = Handle(h);
                got.push(label.to_string());
                let mut tok = HANDLE::default();
                if OpenProcessToken(h.0, TOKEN_DUPLICATE, &mut tok).is_ok() {
                    got.push(format!("{label}+token"));
                    drop(Handle(tok));
                }
            }
            Err(e) => refused = Some(e),
        }
    }
    match refused {
        Some(e) if got.is_empty() => Err(e).with_context(|| format!("no right on process {pid}")),
        _ => Ok(format!("process {pid}: {}", got.join(", "))),
    }
}

fn parent_pid() -> Result<u32> {
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    unsafe {
        let snap = Handle(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?);
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snap.0, &mut e).is_ok();
        while more {
            if e.th32ProcessID == std::process::id() {
                return Ok(e.th32ParentProcessID);
            }
            more = Process32NextW(snap.0, &mut e).is_ok();
        }
        bail!("no parent process")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_refusal_counts_as_blocked() {
        let t = tempfile::tempdir().unwrap();
        let at = |p: &Path| Some(p.to_string_lossy().into_owned());
        assert!(matches!(try_it("read", at(&t.path().join("nope")).as_deref()), Outcome::Unsure(_)));
        assert!(matches!(try_it("read", at(t.path()).as_deref()), Outcome::Open(_)));
        assert!(matches!(try_it("write", at(t.path()).as_deref()), Outcome::Open(_)));
        assert!(matches!(try_it("no such probe", None), Outcome::Unsure(_)));
        let shut = t.path().join("shut");
        std::fs::create_dir(&shut).unwrap();
        let me = crate::owner_only::current_user_sid().unwrap();
        super::super::tree::put(&shut, &me, &[super::super::tree::tree(super::super::tree::CLOSED)]).unwrap();
        assert!(matches!(try_it("read", at(&shut).as_deref()), Outcome::Blocked(_)));
        assert!(matches!(try_it("write", at(&shut).as_deref()), Outcome::Blocked(_)));
        super::super::tree::own(&shut).unwrap();
    }

    #[test]
    fn a_port_nobody_listens_on_proves_nothing() {
        let port = { std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() };
        assert!(matches!(try_it("connect", Some(&format!("127.0.0.1:{port}"))), Outcome::Unsure(_)));
    }
}
