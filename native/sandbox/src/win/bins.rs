//! The Recycle Bin of every drive. Windows makes it anew when it is gone or damaged, with a list of
//! its own that inherits nothing: our entry is lost, and every account may make folders in it.
//!
//! Nothing runs then until `install` has been here again. It closes the bin and deletes what the
//! sandbox account made in there, which it would own whatever the bin says (`tree::erase_of`).

use super::state::State;
use super::tree::{self, tree, CLOSED};
use super::drives;
use std::io::ErrorKind;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};

const REPARSE: u32 = 0x400;
const DIRECTORY: u32 = 0x10;

/// The system drive and every drive the installation closed. Never another one (a USB stick):
/// uninstall would not know that it has something to take back there.
pub fn roots(st: &State) -> Vec<PathBuf> {
    let closed = st.places.iter().filter(|p| p.done && p.path.parent().is_none() && p.entries.first().is_some_and(|e| e.mask == CLOSED));
    std::iter::once(drives::system_root()).chain(closed.map(|p| p.path.clone())).collect()
}

/// Their bins, those that are there.
pub fn bins(roots: &[PathBuf]) -> Vec<PathBuf> {
    let there = |p: &PathBuf| !p.symlink_metadata().is_err_and(|e| e.kind() == ErrorKind::NotFound);
    roots.iter().filter(|r| r.exists()).map(|r| r.join("$RECYCLE.BIN")).filter(there).collect()
}

pub fn is_bin(p: &Path) -> bool {
    p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("$RECYCLE.BIN"))
}

pub fn plain(bin: &Path) -> bool {
    bin.symlink_metadata().is_ok_and(|m| m.file_attributes() & (DIRECTORY | REPARSE) == DIRECTORY)
}

/// Which bins are not closed, and what helps.
pub fn problems(roots: &[PathBuf], sid: &str) -> Vec<String> {
    let open = |bin: &PathBuf| {
        if !plain(bin) {
            return Some("is not a plain folder: delete it, Windows makes a new one".into());
        }
        match tree::denied(bin, sid) {
            Ok(found) if found.contains(&tree(CLOSED)) => None,
            Ok(_) => Some("is no longer closed: run install again".into()),
            // Only administrators may look at its list. The test from inside asks for every bin.
            Err(e) if drives::refused(&e) => None,
            Err(e) => Some(format!("cannot be looked at ({e:#}): run install again")),
        }
    };
    bins(roots).iter().filter_map(|b| open(b).map(|why: String| format!("{} {why}", b.display()))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win::state;

    /// Nobody's account: the entries stay harmless on the machine running the tests.
    const WHO: &str = "S-1-5-21-1-2-3-4242";

    #[test]
    fn a_bin_that_is_not_closed_is_a_problem_on_every_drive() {
        let t = tempfile::tempdir().unwrap();
        let roots = [t.path().join("c"), t.path().join("d"), t.path().join("unplugged")];
        let bin = |n: usize| roots[n].join("$Recycle.Bin");
        assert!(problems(&roots, WHO).is_empty(), "no drive, no bin, nothing to close");
        for n in 0..2 {
            std::fs::create_dir_all(bin(n)).unwrap();
        }
        assert_eq!(problems(&roots, WHO).len(), 2);
        tree::put(&bin(0), WHO, &[tree(CLOSED)]).unwrap();
        let left = problems(&roots, WHO);
        assert!(left.len() == 1 && left[0].contains(r"\d\") && left[0].contains("is no longer closed: run install again"), "{left:?}");

        std::fs::remove_dir(bin(1)).unwrap();
        assert!(std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(bin(1)).arg(t.path()).output().unwrap().status.success());
        assert!(problems(&roots, WHO)[0].contains("is not a plain folder"));
        std::fs::remove_dir(bin(1)).unwrap();

        // One whose list the user may not see is left to the test from inside: install would not help.
        use crate::win::acl::{replace_protected, Entry, Inherit, Mode};
        std::fs::create_dir(bin(1)).unwrap();
        let only = |mask| replace_protected(&bin(1), &[Entry { sid: "S-1-3-4", mode: Mode::Grant, mask, inherit: Inherit::None }]).unwrap();
        only(0x0010_0080); // the owner too: attributes only
        assert!(tree::denied(&bin(1), WHO).is_err());
        assert!(problems(&roots, WHO).is_empty());
    }

    #[test]
    fn only_drives_that_were_closed() {
        let mut st = State::new(WHO);
        let place = |path: &str, mask, done| state::Place { path: path.into(), entries: vec![tree(mask)], deep: true, skip: vec![], before: String::new(), done };
        st.places = vec![place(r"Q:\", CLOSED, true), place(r"R:\", CLOSED, false), place(r"Q:\x", CLOSED, true), place(r"S:\", tree::NO_WRITE, true)];
        assert_eq!(roots(&st), [drives::system_root(), r"Q:\".into()]);
    }
}
