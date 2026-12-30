//! Which places on this PC are closed to the sandbox user, and how.
//!
//! - Every drive but the system drive: closed, all of it.
//! - `C:\`: nothing new at the top; every top folder but Windows, Program Files, ProgramData and
//!   Users is closed, and so is any made later.
//! - `C:\ProgramData`: readable, not writable. `C:\Users\Public`: closed (through file sharing the
//!   account counts as a signed-in user there).
//! - Tools on a closed drive (Git): readable, not writable.

use super::sid::wide;
use super::state::{self, Place};
use super::tree::{below, here, tree, Entry, CLOSED, NO_WRITE};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};

const REPARSE: u32 = 0x400;
const PERSISTENT_ACLS: u32 = 0x8;
const REMOVABLE: u32 = 2;
const FIXED: u32 = 3;

#[derive(Debug, Clone, PartialEq)]
pub struct Drive {
    pub root: PathBuf,
    /// The file system has access lists; without them nothing can be closed (exFAT, FAT32).
    pub lockable: bool,
}

/// Fixed and removable drives with a disk in them.
pub fn drives() -> Vec<Drive> {
    let mask = unsafe { GetLogicalDrives() };
    (0..26u8)
        .filter(|i| mask & (1 << i) != 0)
        .filter_map(|i| {
            let root = format!("{}:\\", (b'A' + i) as char);
            let w = wide(&root);
            let mut flags = 0u32;
            unsafe {
                if ![REMOVABLE, FIXED].contains(&GetDriveTypeW(PCWSTR(w.as_ptr()))) {
                    return None;
                }
                GetVolumeInformationW(PCWSTR(w.as_ptr()), None, None, None, Some(&mut flags), None).ok()?;
            }
            Some(Drive { root: root.into(), lockable: flags & PERSISTENT_ACLS != 0 })
        })
        .collect()
}

pub fn system_root() -> PathBuf {
    PathBuf::from(format!("{}\\", std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())))
}

/// Top folders of the system drive that Windows and programs need, plus the store of old
/// snapshots, where only Windows itself has access.
const SYSTEM_FOLDERS: [&str; 6] = ["windows", "program files", "program files (x86)", "programdata", "users", "system volume information"];

/// Defender guards its folders itself, against administrators too. Left alone; the attack suite
/// checks that the sandbox user cannot write there.
const DEFENDER: [&str; 2] = ["Windows Defender", "Windows Defender Advanced Threat Protection"];

fn is_under(path: &Path, root: &Path) -> bool {
    let (p, r) = (path.to_string_lossy().to_lowercase(), root.to_string_lossy().to_lowercase());
    p.starts_with(&r) && (r.ends_with('\\') || p.len() == r.len() || p.as_bytes().get(r.len()) == Some(&b'\\'))
}

fn place(path: PathBuf, entries: &[Entry], deep: bool, readable: &[PathBuf]) -> Place {
    let skip = if deep { readable.iter().filter(|r| is_under(r, &path)).cloned().collect() } else { vec![] };
    Place { path, entries: entries.to_vec(), deep, skip, before: String::new(), done: false }
}

/// Everything to close now. `readable`: tool folders that stay readable.
pub fn plan(drives: &[Drive], system: &Path, readable: &[PathBuf]) -> Vec<Place> {
    let mut out = vec![place(system.into(), &[here(NO_WRITE), below(CLOSED)], false, &[])];
    if let Ok(list) = std::fs::read_dir(system) {
        let mut top: Vec<_> = list.flatten().collect();
        top.sort_by_key(|e| e.file_name());
        for item in top {
            let attributes = item.metadata().map(|m| m.file_attributes()).unwrap_or(0);
            if SYSTEM_FOLDERS.contains(&item.file_name().to_string_lossy().to_lowercase().as_str()) || attributes & REPARSE != 0 {
                continue;
            }
            let dir = attributes & 0x10 != 0;
            out.push(if dir { place(item.path(), &[tree(CLOSED)], true, readable) } else { place(item.path(), &[here(CLOSED)], false, &[]) });
        }
    }
    let shared = system.join("ProgramData");
    let mut skip = vec![state::machine_root()];
    skip.extend(DEFENDER.iter().map(|d| shared.join("Microsoft").join(d)));
    out.push(Place { skip, ..place(shared, &[tree(NO_WRITE)], true, &[]) });
    out.push(place(system.join("Users").join("Public"), &[tree(CLOSED)], true, readable));
    out.push(place(system.join("Windows").join("Temp"), &[tree(NO_WRITE)], false, &[]));
    for d in drives.iter().filter(|d| d.lockable && !is_under(system, &d.root)) {
        out.push(place(d.root.clone(), &[tree(CLOSED)], true, readable));
    }
    // After the drives they are on: closing skips them, then they get their own entry.
    let closed: Vec<PathBuf> = out.iter().filter(|p| p.entries[0].mask == CLOSED && p.deep).map(|p| p.path.clone()).collect();
    for r in readable.iter().filter(|r| closed.iter().any(|c| is_under(r, c))) {
        out.push(place(r.clone(), &[tree(NO_WRITE)], true, &[]));
    }
    out.retain(|p| p.path.exists() || std::fs::symlink_metadata(&p.path).is_ok());
    out
}

/// What the self-test asks: is each place still closed, and is there a drive nobody closed?
pub fn problems(places: &[Place], drives: &[Drive], system: &Path, sid: &str) -> Vec<String> {
    let mut out = vec![];
    for d in drives.iter().filter(|d| !is_under(system, &d.root)) {
        if !d.lockable {
            out.push(format!("drive {} cannot be closed (no access lists on it): unplug it", d.root.display()));
        } else if !places.iter().any(|p| p.path == d.root && p.done) {
            out.push(format!("drive {} is not closed: run install again", d.root.display()));
        }
    }
    for p in places {
        match super::tree::denied(&p.path, sid) {
            Ok(found) if p.entries.iter().all(|e| found.contains(e)) => {}
            Ok(_) => out.push(format!("{} is no longer closed: run install again", p.path.display())),
            Err(_) if std::fs::symlink_metadata(&p.path).is_err() => {} // deleted since
            // Only administrators may look at this one (C:\MSOCache). The test from inside asks for it.
            Err(e) if refused(&e) => {}
            Err(e) => out.push(format!("{}: {e:#}", p.path.display())),
        }
    }
    out
}

pub fn refused(e: &anyhow::Error) -> bool {
    e.chain().filter_map(|c| c.downcast_ref::<windows::core::Error>()).any(|w| w.code() == windows::Win32::Foundation::E_ACCESSDENIED)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        for d in ["Windows/Temp", "Program Files", "ProgramData/x", "Users/Public", "xampp/deep", "System Volume Information"] {
            std::fs::create_dir_all(t.path().join(d)).unwrap();
        }
        std::fs::write(t.path().join("file.dll"), "x").unwrap();
        t
    }

    #[test]
    fn plans_the_system_drive_around_windows() {
        let t = fake();
        let git = t.path().join("xampp").join("deep");
        let plan = plan(&[], t.path(), std::slice::from_ref(&git));
        let of = |name: &str| plan.iter().find(|p| p.path == t.path().join(name));
        for untouched in ["Windows", "Program Files", "Users", "System Volume Information"] {
            assert!(of(untouched).is_none(), "{untouched}");
        }
        assert_eq!(of("ProgramData").unwrap().entries, [tree(NO_WRITE)]);
        assert_eq!(of("Users\\Public").unwrap().entries, [tree(CLOSED)]);
        assert_eq!(of("file.dll").unwrap().entries, [here(CLOSED)]);
        assert_eq!(of("xampp").unwrap().skip, std::slice::from_ref(&git));
        assert_eq!(plan.last().unwrap().path, git, "the tool comes after the folder around it");
        assert_eq!(plan.last().unwrap().entries, [tree(NO_WRITE)]);
    }

    #[test]
    fn links_at_the_top_are_left_alone() {
        let t = fake();
        let link = t.path().join("Documents and Settings");
        let ok = std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(&link).arg(t.path().join("Users")).output().unwrap();
        assert!(ok.status.success());
        assert!(!plan(&[], t.path(), &[]).iter().any(|p| p.path == link));
        std::fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn reports_an_open_place_and_an_unknown_drive() {
        const WHO: &str = "S-1-5-21-1-2-3-4242";
        let t = fake();
        let mut places = plan(&[], t.path(), &[]);
        places.retain(|p| p.path.ends_with("xampp"));
        assert_eq!(problems(&places, &[], t.path(), WHO).len(), 1);
        super::super::tree::put(&places[0].path, WHO, &places[0].entries).unwrap();
        assert!(problems(&places, &[], t.path(), WHO).is_empty());
        let usb = [Drive { root: "Q:\\".into(), lockable: false }, Drive { root: "R:\\".into(), lockable: true }];
        assert_eq!(problems(&places, &usb, t.path(), WHO).len(), 2);
    }

    #[test]
    fn under_compares_whole_names() {
        assert!(is_under(Path::new(r"D:\Git\cmd"), Path::new(r"d:\git")));
        assert!(!is_under(Path::new(r"D:\Github"), Path::new(r"D:\Git")));
        assert!(is_under(Path::new(r"D:\x"), Path::new(r"D:\")));
    }
}
