//! Ends every process of the sandbox account.
//!
//! Runs as the sandbox user itself, so Windows refuses it everybody else's processes. On top of
//! that it checks who it is, and the owner of each process, through the same handle it then ends
//! the process with. Names play no part.
//!
//! Limit: a process that locked itself cannot be opened, not even by its own account, and looks
//! like one of Windows'. The launcher's job ends those; what got outside the job needs an
//! administrator (`admin::end_all`).

use super::proc::Handle;
use super::sid;
use super::state;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{OpenProcess, OpenProcessToken, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE};

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct Swept {
    /// Names of the programs that were ended.
    pub ended: Vec<String>,
    /// Belong to the account and are still there.
    pub left: Vec<String>,
}

/// May this process sweep? Only as the sandbox account, never as the one who asked.
pub fn allowed(me: &str, sandbox: &str, caller: &str) -> bool {
    !me.is_empty() && me == sandbox && me != caller
}

/// Runner side. `caller`: SID of the user who asked.
pub fn sweep_as_sandbox(caller: &str) -> Result<Swept> {
    let me = crate::owner_only::current_user_sid()?;
    if !allowed(&me, &sid::account_sid(state::USER)?, caller) {
        bail!("refused: not running as {}", state::USER);
    }
    super::lock::lock_self()?; // nothing swept may end the sweeper first
    sweep(&me, std::process::id())
}

/// End what belongs to `owner`, until two looks in a row find nothing.
pub(super) fn sweep(owner: &str, not: u32) -> Result<Swept> {
    let start = Instant::now();
    let mut out = Swept::default();
    let mut quiet = 0;
    loop {
        out.left.clear();
        for (pid, parent, name) in processes()? {
            if pid == not || pid == 0 {
                continue;
            }
            let rights = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE;
            let Ok(h) = (unsafe { OpenProcess(rights, false, pid) }) else { continue };
            let h = Handle(h);
            if owner_of(h.0).as_deref() != Some(owner) {
                continue;
            }
            let ended = unsafe { TerminateProcess(h.0, 1).is_ok() && WaitForSingleObject(h.0, 2000).0 == 0 };
            quiet = 0;
            if ended && parent == not {
                continue; // the sweeper's own console window: ended too, not worth a line
            }
            if ended { &mut out.ended } else { &mut out.left }.push(name);
        }
        quiet += 1;
        if quiet > 2 || start.elapsed() > Duration::from_secs(10) {
            return Ok(out);
        }
        std::thread::sleep(Duration::from_millis(60));
    }
}

fn owner_of(process: HANDLE) -> Option<String> {
    unsafe {
        let mut t = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut t).ok()?;
        let t = Handle(t);
        let mut buf = [0u64; 16];
        let mut len = 0u32;
        GetTokenInformation(t.0, TokenUser, Some(buf.as_mut_ptr() as *mut c_void), std::mem::size_of_val(&buf) as u32, &mut len).ok()?;
        sid::to_string((*(buf.as_ptr() as *const TOKEN_USER)).User.Sid).ok()
    }
}

pub(super) fn processes() -> Result<Vec<(u32, u32, String)>> {
    unsafe {
        let snap = Handle(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).context("list processes")?);
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut out = vec![];
        let mut more = Process32FirstW(snap.0, &mut e).is_ok();
        while more {
            let end = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            out.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..end])));
            more = Process32NextW(snap.0, &mut e).is_ok();
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_sandbox_account_may_sweep() {
        assert!(allowed("S-sbx", "S-sbx", "S-user"));
        assert!(!allowed("S-user", "S-sbx", "S-user"), "started by mistake as the real user");
        assert!(!allowed("S-user", "S-user", "S-user"), "the account name points at the real user");
        assert!(!allowed("", "", "S-user"));
    }

    #[test]
    fn the_real_user_is_refused_and_nothing_ends() {
        let mut child = std::process::Command::new("ping").args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let me = crate::owner_only::current_user_sid().unwrap();
        assert!(sweep_as_sandbox(&me).is_err());
        assert!(child.try_wait().unwrap().is_none(), "still running");
        child.kill().unwrap();
    }

    #[test]
    fn a_stranger_owns_nothing_here() {
        assert_eq!(sweep("S-1-5-21-1-2-3-4242", std::process::id()).unwrap(), Swept::default());
    }

    #[test]
    fn knows_the_owner_of_a_process() {
        let me = unsafe { windows::Win32::System::Threading::GetCurrentProcess() };
        assert_eq!(owner_of(me), Some(crate::owner_only::current_user_sid().unwrap()));
    }
}
