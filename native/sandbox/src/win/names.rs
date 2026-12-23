//! Named objects (mutexes, shared memory…) for the sandbox user.
//!
//! Windows lets only the signed-in user's logon SID create them in the session's folder
//! (`\Sessions\<n>\BaseNamedObjects`). The CLI's token has lost that SID, so Git Bash and others
//! would die at start. The signed-in user may change the folder's access list, no admin needed;
//! Windows forgets the change at sign-out, so the launcher repeats it before every run.

use super::lock::Descriptor;
use super::sid::wide;
use anyhow::{bail, Context, Result};
use std::ffi::c_void;
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL, UNICODE_STRING};
use windows::Win32::Security::Authorization::{ConvertSecurityDescriptorToStringSecurityDescriptorW, SDDL_REVISION_1};
use windows::Win32::Security::{GetKernelObjectSecurity, SetKernelObjectSecurity, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR};
use windows::Win32::System::Threading::GetCurrentProcessId;

const READ_CONTROL: u32 = 0x0002_0000;
const WRITE_DAC: u32 = 0x0004_0000;
const OBJ_CASE_INSENSITIVE: u32 = 0x40;

#[repr(C)]
struct ObjectAttributes {
    length: u32,
    root: HANDLE,
    name: *const UNICODE_STRING,
    attributes: u32,
    security: *const c_void,
    qos: *const c_void,
}

#[link(name = "ntdll")]
extern "system" {
    fn NtOpenDirectoryObject(handle: *mut HANDLE, access: u32, attributes: *const ObjectAttributes) -> i32;
}

/// Query, traverse, create object, create subfolder: not delete, not change access.
fn entry(sid: &str) -> String {
    format!("(A;;0xf;;;{sid})")
}

pub fn allow(sid: &str) -> Result<()> {
    change(|sddl| (!sddl.contains(sid)).then(|| format!("{sddl}{}", entry(sid))))
}

pub fn forget(sid: &str) -> Result<()> {
    change(|sddl| {
        let kept: String = sddl.split_inclusive(')').filter(|ace| !ace.contains(sid)).collect();
        (kept != sddl).then_some(kept)
    })
}

/// Rewrite the access list; `edit` returns `None` when nothing has to change.
fn change(edit: impl Fn(&str) -> Option<String>) -> Result<()> {
    unsafe {
        let mut session = 0u32;
        windows::Win32::System::RemoteDesktop::ProcessIdToSessionId(GetCurrentProcessId(), &mut session)?;
        let mut path = wide(&format!("\\Sessions\\{session}\\BaseNamedObjects"));
        let bytes = ((path.len() - 1) * 2) as u16;
        let name = UNICODE_STRING { Length: bytes, MaximumLength: bytes + 2, Buffer: PWSTR(path.as_mut_ptr()) };
        let attributes = ObjectAttributes {
            length: std::mem::size_of::<ObjectAttributes>() as u32,
            root: HANDLE::default(),
            name: &name,
            attributes: OBJ_CASE_INSENSITIVE,
            security: std::ptr::null(),
            qos: std::ptr::null(),
        };
        let mut dir = HANDLE::default();
        let status = NtOpenDirectoryObject(&mut dir, READ_CONTROL | WRITE_DAC, &attributes);
        if status < 0 {
            bail!("open the session's named objects: {status:#x}");
        }
        let done = rewrite(dir, edit);
        let _ = CloseHandle(dir);
        done
    }
}

unsafe fn rewrite(dir: HANDLE, edit: impl Fn(&str) -> Option<String>) -> Result<()> {
    let mut need = 0u32;
    let _ = GetKernelObjectSecurity(dir, DACL_SECURITY_INFORMATION.0, PSECURITY_DESCRIPTOR::default(), 0, &mut need);
    let mut buf = vec![0u64; (need as usize).div_ceil(8)];
    let sd = PSECURITY_DESCRIPTOR(buf.as_mut_ptr() as *mut c_void);
    GetKernelObjectSecurity(dir, DACL_SECURITY_INFORMATION.0, sd, need, &mut need).context("read access list")?;
    let mut text = PWSTR::null();
    ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, DACL_SECURITY_INFORMATION, &mut text, None)?;
    let sddl = text.to_string()?;
    let _ = LocalFree(HLOCAL(text.0 as *mut c_void));
    if let Some(new) = edit(&sddl) {
        let sd = Descriptor::parse(&new)?;
        SetKernelObjectSecurity(dir, DACL_SECURITY_INFORMATION, sd.0).context("write access list")?;
    }
    Ok(())
}
