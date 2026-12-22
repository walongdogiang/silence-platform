//! What the sandbox user may reach on this PC itself.
//!
//! Windows Firewall never looks at loopback, and Windows counts the PC's own LAN address as
//! loopback too (trial finding). So a filter in the Windows Filtering Platform: the sandbox user
//! may connect to our proxy and to the dynamic ports (tests start their own servers there);
//! every other local port is closed. Adding and removing needs admin; it survives a restart.

use super::lock::Descriptor;
use super::sid::wide;
use anyhow::{bail, Result};
use windows::core::{GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::NetworkManagement::WindowsFilteringPlatform::*;
use windows::Win32::Security::{GetSecurityDescriptorLength, PSECURITY_DESCRIPTOR};

/// The proxy's fixed port: below the dynamic range, parts of which Windows reserves.
pub const PROXY_PORT: u16 = 47616;
const DYNAMIC: (u16, u16) = (49152, 65535);
const RPC_C_AUTHN_WINNT: u32 = 10;
const NOT_FOUND: [u32; 2] = [0x8032_0003, 0x8032_0007]; // filter, sublayer

const SUBLAYER: GUID = GUID::from_u128(0x5b11e4ce_0280_4c00_a001_000000000000);
fn filter_key(n: u32) -> GUID {
    GUID::from_u128(0x5b11e4ce_0280_4c00_a001_000000000100 + n as u128)
}

struct Engine(HANDLE);
impl Engine {
    fn open() -> Result<Self> {
        let mut h = HANDLE::default();
        check("open", unsafe { FwpmEngineOpen0(PCWSTR::null(), RPC_C_AUTHN_WINNT, None, None, &mut h) })?;
        Ok(Self(h))
    }
}
impl Drop for Engine {
    fn drop(&mut self) {
        unsafe {
            FwpmEngineClose0(self.0);
        }
    }
}

fn check(what: &str, rc: u32) -> Result<()> {
    if rc != 0 {
        bail!("loopback filter: {what} failed: {rc:#x}");
    }
    Ok(())
}

pub fn install(user_sid: &str) -> Result<()> {
    remove()?;
    let engine = Engine::open()?;
    let mut name = wide("5ilence sandbox: this PC");
    let display = FWPM_DISPLAY_DATA0 { name: PWSTR(name.as_mut_ptr()), description: PWSTR::null() };
    let sub = FWPM_SUBLAYER0 { subLayerKey: SUBLAYER, displayData: display, flags: FWPM_SUBLAYER_FLAG_PERSISTENT, weight: 0xFFFF, ..Default::default() };
    check("add sublayer", unsafe { FwpmSubLayerAdd0(engine.0, &sub, PSECURITY_DESCRIPTOR::default()) })?;

    let sd = Descriptor::parse(&format!("O:SYG:SYD:(A;;CC;;;{user_sid})"))?;
    let mut user = FWP_BYTE_BLOB { size: unsafe { GetSecurityDescriptorLength(sd.0) }, data: sd.0 .0 as *mut u8 };
    let mut n = 0;
    for layer in [FWPM_LAYER_ALE_AUTH_CONNECT_V4, FWPM_LAYER_ALE_AUTH_CONNECT_V6] {
        // Highest weight first: the two openings, then everything else on this PC closed.
        for (ports, weight, action) in [
            (Some((PROXY_PORT, PROXY_PORT)), 15u8, FWP_ACTION_PERMIT),
            (Some(DYNAMIC), 14, FWP_ACTION_PERMIT),
            (None, 1, FWP_ACTION_BLOCK),
        ] {
            let u16v = |v| FWP_VALUE0 { r#type: FWP_UINT16, Anonymous: FWP_VALUE0_0 { uint16: v } };
            let mut range = ports.map(|(low, high)| FWP_RANGE0 { valueLow: u16v(low), valueHigh: u16v(high) });
            let mut conditions = vec![
                FWPM_FILTER_CONDITION0 {
                    fieldKey: FWPM_CONDITION_ALE_USER_ID,
                    matchType: FWP_MATCH_EQUAL,
                    conditionValue: FWP_CONDITION_VALUE0 { r#type: FWP_SECURITY_DESCRIPTOR_TYPE, Anonymous: FWP_CONDITION_VALUE0_0 { sd: &mut user } },
                },
                FWPM_FILTER_CONDITION0 {
                    fieldKey: FWPM_CONDITION_FLAGS,
                    matchType: FWP_MATCH_FLAGS_ALL_SET,
                    conditionValue: FWP_CONDITION_VALUE0 { r#type: FWP_UINT32, Anonymous: FWP_CONDITION_VALUE0_0 { uint32: FWP_CONDITION_FLAG_IS_LOOPBACK } },
                },
            ];
            if let Some(r) = &mut range {
                conditions.push(FWPM_FILTER_CONDITION0 {
                    fieldKey: FWPM_CONDITION_IP_REMOTE_PORT,
                    matchType: FWP_MATCH_RANGE,
                    conditionValue: FWP_CONDITION_VALUE0 { r#type: FWP_RANGE_TYPE, Anonymous: FWP_CONDITION_VALUE0_0 { rangeValue: r } },
                });
            }
            let filter = FWPM_FILTER0 {
                filterKey: filter_key(n),
                displayData: display,
                flags: FWPM_FILTER_FLAG_PERSISTENT,
                layerKey: layer,
                subLayerKey: SUBLAYER,
                weight: FWP_VALUE0 { r#type: FWP_UINT8, Anonymous: FWP_VALUE0_0 { uint8: weight } },
                numFilterConditions: conditions.len() as u32,
                filterCondition: conditions.as_mut_ptr(),
                action: FWPM_ACTION0 { r#type: action, ..Default::default() },
                ..Default::default()
            };
            check("add filter", unsafe { FwpmFilterAdd0(engine.0, &filter, PSECURITY_DESCRIPTOR::default(), None) })?;
            n += 1;
        }
    }
    Ok(())
}

pub fn remove() -> Result<()> {
    let engine = Engine::open()?;
    for n in 0..6 {
        let rc = unsafe { FwpmFilterDeleteByKey0(engine.0, &filter_key(n)) };
        if rc != 0 && !NOT_FOUND.contains(&rc) {
            check("delete filter", rc)?;
        }
    }
    let rc = unsafe { FwpmSubLayerDeleteByKey0(engine.0, &SUBLAYER) };
    if rc != 0 && !NOT_FOUND.contains(&rc) {
        check("delete sublayer", rc)?;
    }
    Ok(())
}
