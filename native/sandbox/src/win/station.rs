//! A window station of the sandbox's own: no clipboard, windows or key presses of the real user.

use super::lock::Descriptor;
use super::sid::wide;
use anyhow::{Context, Result};
use std::ffi::c_void;
use windows::core::PCWSTR;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Security::{SetUserObjectSecurity, DACL_SECURITY_INFORMATION};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, CloseWindowStation, CreateDesktopW, CreateWindowStationW, GetProcessWindowStation,
    GetUserObjectInformationW, SetProcessWindowStation, DESKTOP_CONTROL_FLAGS, HDESK, HWINSTA, UOI_NAME,
};

const STATION_ALL: u32 = 0x000F_037F;
const DESKTOP_ALL: u32 = 0x000F_01FF;

pub struct Station {
    station: HWINSTA,
    desktop: HDESK,
    /// `station\desktop`, for `STARTUPINFO.lpDesktop`.
    pub path: String,
}

impl Station {
    /// `user_sid`: who may use it. The access list is set after creation: the one passed at
    /// creation is ignored for an unnamed station, and a named one needs admin rights.
    pub fn create(user_sid: &str) -> Result<Self> {
        unsafe {
            let station = CreateWindowStationW(PCWSTR::null(), 0, STATION_ALL, None).context("CreateWindowStation")?;
            let name = name_of(HANDLE(station.0)).context("station name")?;
            let before = GetProcessWindowStation().context("GetProcessWindowStation")?;
            SetProcessWindowStation(station).context("SetProcessWindowStation")?;
            let default = wide("Default");
            let desktop = CreateDesktopW(PCWSTR(default.as_ptr()), PCWSTR::null(), None, DESKTOP_CONTROL_FLAGS(0), DESKTOP_ALL, None);
            let _ = SetProcessWindowStation(before);
            let desktop = desktop.context("CreateDesktop")?;
            allow(HANDLE(station.0), user_sid, STATION_ALL).context("station access")?;
            allow(HANDLE(desktop.0), user_sid, DESKTOP_ALL).context("desktop access")?;
            Ok(Self { station, desktop, path: format!("{name}\\Default") })
        }
    }
}

impl Drop for Station {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseDesktop(self.desktop);
            let _ = CloseWindowStation(self.station);
        }
    }
}

unsafe fn allow(object: HANDLE, sid: &str, mask: u32) -> Result<()> {
    let sd = Descriptor::parse(&format!("D:P(A;;{mask:#x};;;SY)(A;;{mask:#x};;;{sid})"))?;
    SetUserObjectSecurity(object, &DACL_SECURITY_INFORMATION, sd.0).context("SetUserObjectSecurity")?;
    Ok(())
}

unsafe fn name_of(object: HANDLE) -> Result<String> {
    let mut buf = [0u16; 256];
    let mut need = 0u32;
    GetUserObjectInformationW(object, UOI_NAME, Some(buf.as_mut_ptr() as *mut c_void), std::mem::size_of_val(&buf) as u32, Some(&mut need))
        .context("GetUserObjectInformation")?;
    let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
    Ok(String::from_utf16_lossy(&buf[..len]))
}
