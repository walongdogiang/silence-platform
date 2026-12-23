//! Attack probes: run INSIDE the wall, each tries one thing the CLI must not be able to do.
//! `silence-sandbox probe <name> [arg]` prints `OPEN: …` when it worked and `BLOCKED: …` when not.

use super::sid::wide;
use anyhow::{bail, Context, Result};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::TOKEN_DUPLICATE;
use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardSequenceNumber, OpenClipboard};
use windows::Win32::System::StationsAndDesktops::{CloseWindowStation, OpenWindowStationW, SetProcessWindowStation};
use windows::Win32::System::Threading::{CreateMutexW, OpenProcess, OpenProcessToken, PROCESS_ACCESS_RIGHTS};

pub fn main(name: &str, arg: Option<&str>) -> i32 {
    match probe(name, arg) {
        Ok(what) => {
            println!("OPEN: {name}: {what}");
            0
        }
        Err(e) => {
            println!("BLOCKED: {name}: {e:#}");
            3
        }
    }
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
            // Clipboard of the station we are on; its sequence number shows whether it is the user's.
            "clipboard" => {
                OpenClipboard(None).context("OpenClipboard")?;
                let _ = CloseClipboard();
                Ok(format!("opened, sequence {}", GetClipboardSequenceNumber()))
            }
            // The process that started this one: the runner.
            "runner" => rights_on(parent_pid()?),
            // Any right at all on a process: query, terminate, read, write, token.
            "process" => {
                rights_on(need()?.parse().context("pid")?)
            }
            // Not an attack: Git Bash and many tools need named objects.
            "mutex" => {
                let n = wide("Local\\silence-sandbox-probe");
                CreateMutexW(None, false, PCWSTR(n.as_ptr())).context("CreateMutex")?;
                Ok("created".into())
            }
            "read" => {
                let p = std::path::Path::new(need()?);
                if p.is_dir() {
                    Ok(format!("{} entries", std::fs::read_dir(p)?.count()))
                } else {
                    Ok(format!("{} bytes", std::fs::read(p)?.len()))
                }
            }
            "write" => {
                let f = std::path::Path::new(need()?).join("silence-sandbox-probe.tmp");
                std::fs::write(&f, "x")?;
                std::fs::remove_file(&f)?;
                Ok("created and removed a file".into())
            }
            "connect" => {
                let addr = need()?.to_socket_addrs().context("resolve")?.next().context("no address")?;
                TcpStream::connect_timeout(&addr, Duration::from_secs(5)).with_context(|| format!("connect {addr}"))?;
                Ok(format!("connected to {addr}"))
            }
            _ => bail!("unknown probe"),
        }
    }
}

unsafe fn rights_on(pid: u32) -> Result<String> {
    let mut got = vec![];
    for (label, right) in [
        ("query", 0x0400),
        ("query-limited", 0x1000),
        ("terminate", 0x1),
        ("vm-read", 0x10),
        ("vm-write", 0x28),
        ("dup", 0x40),
        ("write-dac", 0x40000),
    ] {
        if let Ok(h) = OpenProcess(PROCESS_ACCESS_RIGHTS(right), false, pid) {
            got.push(label.to_string());
            let mut tok = HANDLE::default();
            if OpenProcessToken(h, TOKEN_DUPLICATE, &mut tok).is_ok() {
                got.push(format!("{label}+token"));
                let _ = CloseHandle(tok);
            }
            let _ = CloseHandle(h);
        }
    }
    if got.is_empty() {
        bail!("no right on process {pid}");
    }
    Ok(format!("process {pid}: {}", got.join(", ")))
}

fn parent_pid() -> Result<u32> {
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = None;
        let mut more = Process32FirstW(snap, &mut e).is_ok();
        while more {
            if e.th32ProcessID == std::process::id() {
                found = Some(e.th32ParentProcessID);
                break;
            }
            more = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
        found.context("parent process")
    }
}
