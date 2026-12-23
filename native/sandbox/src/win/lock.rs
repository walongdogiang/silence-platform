//! Closes the runner to the processes it starts.
//!
//! The runner and the CLI run as the same user, and the runner's own token still has the real
//! user's logon SID. A child that opens the runner can borrow that token and get back to the
//! user's desktop (critique round 3), so the runner locks its process, thread and token first.

use super::sid::wide;
use anyhow::{Context, Result};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows::Win32::Security::{
    SetKernelObjectSecurity, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, TOKEN_ACCESS_MASK,
};
use windows::Win32::System::Threading::{GetCurrentProcess, GetCurrentThread, OpenProcessToken};

/// SYSTEM only. `OW` (OWNER RIGHTS) replaces the owner's built-in right to rewrite this list.
const NOBODY: &str = "D:P(A;;GA;;;SY)(A;;RC;;;OW)";
const WRITE_DAC: u32 = 0x0004_0000;

/// A security descriptor parsed from SDDL.
pub struct Descriptor(pub PSECURITY_DESCRIPTOR);

impl Descriptor {
    pub fn parse(sddl: &str) -> Result<Self> {
        let w = wide(sddl);
        let mut sd = PSECURITY_DESCRIPTOR::default();
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(PCWSTR(w.as_ptr()), SDDL_REVISION_1, &mut sd, None)
                .with_context(|| format!("parse {sddl}"))?;
        }
        Ok(Self(sd))
    }
}

impl Drop for Descriptor {
    fn drop(&mut self) {
        unsafe {
            let _ = LocalFree(HLOCAL(self.0 .0));
        }
    }
}

/// Let `sid` wait for the end of this process, and nothing more: the runner stops the CLI when the
/// launcher dies, however it dies.
pub fn let_watch(sid: &str) -> Result<()> {
    let me = crate::owner_only::current_user_sid()?;
    let sd = Descriptor::parse(&format!("D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;{me})(A;;0x100000;;;{sid})"))?;
    unsafe { SetKernelObjectSecurity(GetCurrentProcess(), DACL_SECURITY_INFORMATION, sd.0).context("let the runner watch") }
}

/// Lock this process, its (only) thread and its token. Call before starting anything.
pub fn lock_self() -> Result<()> {
    let sd = Descriptor::parse(NOBODY)?;
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ACCESS_MASK(WRITE_DAC), &mut token).context("open own token")?;
        let locked = SetKernelObjectSecurity(token, DACL_SECURITY_INFORMATION, sd.0);
        let _ = CloseHandle(token);
        locked.context("lock token")?;
        SetKernelObjectSecurity(GetCurrentThread(), DACL_SECURITY_INFORMATION, sd.0).context("lock thread")?;
        SetKernelObjectSecurity(GetCurrentProcess(), DACL_SECURITY_INFORMATION, sd.0).context("lock process")?;
    }
    Ok(())
}
