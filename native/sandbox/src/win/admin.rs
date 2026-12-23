//! What needs an administrator: the UAC prompt, privileges, ending processes by account.

use super::sid::{self, wide};
use super::state;
use anyhow::{bail, Context, Result};
use std::ffi::c_void;
use std::path::Path;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, LUID};
use windows::Win32::Security::{
    AdjustTokenPrivileges, GetTokenInformation, LookupPrivilegeValueW, TokenElevation, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES,
    TOKEN_ELEVATION, TOKEN_PRIVILEGES, TOKEN_QUERY,
};
use windows::Win32::System::Threading::{GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, WaitForSingleObject};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

pub fn is_elevated() -> bool {
    unsafe {
        let mut tok = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok).is_err() {
            return false;
        }
        let mut e = TOKEN_ELEVATION::default();
        let mut len = 0u32;
        let ok = GetTokenInformation(tok, TokenElevation, Some(&mut e as *mut _ as *mut c_void), std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut len);
        let _ = CloseHandle(tok);
        ok.is_ok() && e.TokenIsElevated != 0
    }
}

/// Run `exe args` elevated (one UAC prompt); `tick` is called about five times a second meanwhile.
pub fn run_elevated(exe: &Path, args: &str, mut tick: impl FnMut()) -> Result<u32> {
    let (verb, file, params) = (wide("runas"), wide(&exe.to_string_lossy()), wide(args));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(params.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut info).context("the Windows prompt was refused, or the program could not start as administrator")?;
        if info.hProcess.is_invalid() {
            bail!("the administrator process did not start");
        }
        while WaitForSingleObject(info.hProcess, 200).0 != 0 {
            tick();
        }
        tick();
        let mut code = 0u32;
        GetExitCodeProcess(info.hProcess, &mut code)?;
        let _ = CloseHandle(info.hProcess);
        Ok(code)
    }
}

/// Switch on privileges this token holds but has off.
pub fn enable(names: &[&str]) -> Result<()> {
    unsafe {
        let mut tok = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut tok)?;
        for name in names {
            let mut luid = LUID::default();
            let w = wide(name);
            LookupPrivilegeValueW(PCWSTR::null(), PCWSTR(w.as_ptr()), &mut luid).with_context(|| format!("privilege {name}"))?;
            let p = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }] };
            AdjustTokenPrivileges(tok, false, Some(&p), 0, None, None).with_context(|| format!("enable {name}"))?;
        }
        let _ = CloseHandle(tok);
    }
    Ok(())
}

/// End every process of the sandbox account, also one that locked itself. Never anybody else's:
/// the SID must be the one Windows has for `silence-sbx`, and not the caller's.
pub fn end_all(expected_sid: &str) -> Result<super::sweep::Swept> {
    let real = sid::account_sid(state::USER)?;
    if real != expected_sid || crate::owner_only::current_user_sid()? == real {
        bail!("refused: this is not the sandbox account");
    }
    enable(&["SeDebugPrivilege"])?;
    super::sweep::sweep(&real, std::process::id())
}
