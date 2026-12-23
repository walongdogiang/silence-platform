//! "Deny access to this computer from the network" for the sandbox user.
//!
//! Tried against `\\localhost\D$`, where the file server uses the account's full groups and the CLI's
//! stripped token no longer counts. It did not help (Windows checks it only for logons from
//! outside); closing the folders to the account does. Kept only so `wall-off` can take it back.

use super::sid::{wide, OwnedSid};
use anyhow::{bail, Result};
use windows::core::PWSTR;
use windows::Win32::Foundation::NTSTATUS;
use windows::Win32::Security::Authentication::Identity::{
    LsaAddAccountRights, LsaClose, LsaOpenPolicy, LsaRemoveAccountRights, LSA_HANDLE, LSA_OBJECT_ATTRIBUTES, LSA_UNICODE_STRING,
    POLICY_CREATE_ACCOUNT, POLICY_LOOKUP_NAMES,
};

const RIGHT: &str = "SeDenyNetworkLogonRight";
const NOT_FOUND: NTSTATUS = NTSTATUS(0xC000_0034_u32 as i32);

pub fn deny_network_logon(user_sid: &str, on: bool) -> Result<()> {
    let sid = OwnedSid::parse(user_sid)?;
    let mut text = wide(RIGHT);
    let bytes = ((text.len() - 1) * 2) as u16;
    let right = [LSA_UNICODE_STRING { Length: bytes, MaximumLength: bytes + 2, Buffer: PWSTR(text.as_mut_ptr()) }];
    unsafe {
        let mut policy = LSA_HANDLE::default();
        let rc = LsaOpenPolicy(None, &LSA_OBJECT_ATTRIBUTES::default(), (POLICY_CREATE_ACCOUNT | POLICY_LOOKUP_NAMES) as u32, &mut policy);
        if rc.is_err() {
            bail!("open security policy: {:#x}", rc.0);
        }
        let rc = if on { LsaAddAccountRights(policy, sid.psid(), &right) } else { LsaRemoveAccountRights(policy, sid.psid(), false, Some(&right)) };
        let _ = LsaClose(policy);
        if rc.is_err() && !(rc == NOT_FOUND && !on) {
            bail!("change {RIGHT}: {:#x}", rc.0);
        }
    }
    Ok(())
}
