//! The Recycle Bin of every drive. Windows makes it anew when it is gone or damaged, with a list of
//! its own that inherits nothing: our entry is lost, and every account may make folders in it.
//!
//! Made anew while nothing ran in the sandbox: it is closed again here, before the next run. Its
//! owner is the user, so that needs no administrator. Made anew while something ran: what ran could
//! have left a folder in there that stays its own, whatever the bin says, so nothing runs until
//! `install` has taken that away from it.
//!
//! How we know: every run leaves a note in the user's own folder and takes it back only when all
//! bins are still closed at its end.

use super::state::{self, State};
use super::tree::{self, tree, CLOSED};
use super::{drives, gate};
use anyhow::{Context, Result};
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

fn plain(bin: &Path) -> bool {
    bin.symlink_metadata().is_ok_and(|m| m.file_attributes() & (DIRECTORY | REPARSE) == DIRECTORY)
}

/// Why this bin is not closed; `None` = it is.
fn open(bin: &Path, sid: &str) -> Option<String> {
    if !plain(bin) {
        return Some("is not a plain folder".into());
    }
    match tree::denied(bin, sid) {
        Ok(found) if found.contains(&tree(CLOSED)) => None,
        Ok(_) => Some("is no longer closed".into()),
        Err(e) => Some(format!("cannot be looked at ({e:#})")),
    }
}

pub fn problems(roots: &[PathBuf], sid: &str, notes: &Path) -> Vec<String> {
    let meanwhile = if noted(notes) { ", and something ran in the sandbox meanwhile" } else { "" };
    bins(roots).iter().filter_map(|b| open(b, sid).map(|why| format!("{} {why}{meanwhile}: run install again", b.display()))).collect()
}

// ---- notes ----

pub fn notes_dir() -> PathBuf {
    state::user_dir().join("ran")
}

/// Is there a note? One that cannot be looked for counts.
pub fn noted(notes: &Path) -> bool {
    match std::fs::read_dir(notes) {
        Ok(mut list) => list.next().is_some(),
        Err(e) => e.kind() != ErrorKind::NotFound,
    }
}

/// Before the command starts. Without a note nothing may run.
pub fn note(notes: &Path) -> Result<PathBuf> {
    let file = notes.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(notes).and_then(|()| std::fs::write(&file, "")).with_context(|| format!("write {}", file.display()))?;
    Ok(file)
}

/// After the last process of the run has ended.
pub fn ended(note: &Path, roots: &[PathBuf], sid: &str) {
    if all_closed(roots, sid) {
        let _ = std::fs::remove_file(note);
    }
}

pub fn forget(notes: &Path) -> Result<()> {
    match std::fs::remove_dir_all(notes) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e).with_context(|| format!("delete {}", notes.display())),
        _ => Ok(()),
    }
}

/// A drive that is not plugged in may have a bin that was open.
fn all_closed(roots: &[PathBuf], sid: &str) -> bool {
    roots.iter().all(|r| r.exists()) && bins(roots).iter().all(|b| open(b, sid).is_none())
}

// ---- closing again ----

/// Only while nothing runs in the sandbox. What it cannot do, `problems` tells afterwards.
pub fn settle(roots: &[PathBuf], sid: &str, notes: &Path) {
    if all_closed(roots, sid) {
        let _ = forget(notes); // their launchers were ended, the bins were closed all the time
    } else if !noted(notes) {
        for b in bins(roots).iter().filter(|b| open(b, sid).is_some() && plain(b)) {
            let _ = tree::put(b, sid, &[tree(CLOSED)]);
        }
    }
}

/// Before each run and each `status`. Does nothing while something runs or changes the sandbox.
pub fn settle_now() -> Result<()> {
    let installed = || State::load().map(|s| s.filter(|s| s.missing_step().is_none()));
    let notes = notes_dir();
    let Some(st) = installed()? else { return Ok(()) };
    if !noted(&notes) && all_closed(&roots(&st), &st.user_sid) {
        return Ok(());
    }
    let Some(_alone) = gate::alone_now()? else { return Ok(()) };
    if let Some(st) = installed()? { // again: uninstall may have been here
        settle(&roots(&st), &st.user_sid, &notes);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win::acl::{replace_protected, Entry as Ace, Inherit, Mode, FULL, READ_EXECUTE};
    use crate::win::sid::{ADMINISTRATORS, SYSTEM, USERS};

    /// Nobody's account: the entries stay harmless on the machine running the tests.
    const WHO: &str = "S-1-5-21-1-2-3-4242";
    const OWNER_RIGHTS: &str = "S-1-3-4";

    struct Pc {
        _t: tempfile::TempDir,
        roots: Vec<PathBuf>,
        bin: PathBuf,
        notes: PathBuf,
    }
    impl Pc {
        fn new() -> Self {
            let t = tempfile::tempdir().unwrap();
            let root = t.path().join("drive");
            std::fs::create_dir(&root).unwrap();
            let pc = Pc { bin: root.join("$Recycle.Bin"), roots: vec![root], notes: t.path().join("ran"), _t: t };
            pc.anew();
            pc
        }
        /// As Windows makes it: a list of its own, nothing inherited.
        fn anew(&self) {
            let _ = std::fs::remove_dir_all(&self.bin);
            std::fs::create_dir(&self.bin).unwrap();
            let all = |sid, mask| Ace { sid, mode: Mode::Grant, mask, inherit: Inherit::Tree };
            let me = crate::owner_only::current_user_sid().unwrap();
            replace_protected(&self.bin, &[all(ADMINISTRATORS, FULL), all(SYSTEM, FULL), all(&me, FULL), Ace { inherit: Inherit::None, ..all(USERS, READ_EXECUTE) }]).unwrap();
        }
        fn settle(&self) {
            settle(&self.roots, WHO, &self.notes);
        }
        fn wrong(&self) -> Vec<String> {
            problems(&self.roots, WHO, &self.notes)
        }
    }

    #[test]
    fn a_bin_made_anew_is_closed_again() {
        let pc = Pc::new();
        let before = tree::sddl(&pc.bin).unwrap();
        assert!(pc.wrong()[0].contains("is no longer closed: run install again"), "{:?}", pc.wrong());
        pc.settle();
        assert_eq!(pc.wrong(), [""; 0]);
        tree::put(&pc.bin, WHO, &[]).unwrap();
        assert_eq!(tree::sddl(&pc.bin).unwrap(), before, "one entry more, nothing else");
    }

    #[test]
    fn not_when_something_ran_meanwhile() {
        let pc = Pc::new();
        pc.settle();
        let (a, b) = (note(&pc.notes).unwrap(), note(&pc.notes).unwrap());
        ended(&a, &pc.roots, WHO);
        assert!(!a.exists(), "the bin was closed all the time");
        pc.anew();
        ended(&b, &pc.roots, WHO);
        assert!(b.exists());
        for _ in 0..2 {
            pc.settle();
            assert!(pc.wrong()[0].contains("something ran in the sandbox meanwhile"), "{:?}", pc.wrong());
        }
        forget(&pc.notes).unwrap(); // as install does
        pc.settle();
        assert!(pc.wrong().is_empty());
    }

    #[test]
    fn a_note_of_a_launcher_that_was_ended_goes_while_the_bins_are_closed() {
        let pc = Pc::new();
        pc.settle();
        note(&pc.notes).unwrap();
        let mut two = pc.roots.clone();
        two.push(pc.roots[0].join("unplugged"));
        settle(&two, WHO, &pc.notes);
        assert!(noted(&pc.notes), "the bin of a drive that is not here may have been open");
        pc.settle();
        assert!(!noted(&pc.notes));
    }

    #[test]
    fn what_cannot_be_closed_stays_a_problem() {
        let pc = Pc::new();
        // Not ours to change, like a bin that an administrator's program made.
        replace_protected(&pc.bin, &[Ace { sid: OWNER_RIGHTS, mode: Mode::Grant, mask: READ_EXECUTE, inherit: Inherit::None }]).unwrap();
        pc.settle();
        let elevated = crate::win::admin::is_elevated(); // CI: an administrator still cannot, without its privileges
        assert_eq!(pc.wrong().len(), 1, "elevated: {elevated}");

        let pc = Pc::new();
        std::fs::remove_dir_all(&pc.bin).unwrap();
        assert!(pc.wrong().is_empty(), "no bin, nothing to close");
        let elsewhere = pc.roots[0].join("elsewhere");
        std::fs::create_dir(&elsewhere).unwrap();
        assert!(std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(&pc.bin).arg(&elsewhere).output().unwrap().status.success());
        pc.settle();
        assert!(pc.wrong()[0].contains("is not a plain folder"), "{:?}", pc.wrong());
        assert!(tree::denied(&pc.bin, WHO).unwrap().is_empty() && tree::denied(&elsewhere, WHO).unwrap().is_empty());
        std::fs::remove_dir(&pc.bin).unwrap();
    }

    #[test]
    fn only_drives_that_were_closed() {
        let mut st = State::new(WHO);
        let place = |path: &str, mask, done| state::Place { path: path.into(), entries: vec![tree(mask)], deep: true, skip: vec![], before: String::new(), done };
        st.places = vec![place(r"Q:\", CLOSED, true), place(r"R:\", CLOSED, false), place(r"Q:\x", CLOSED, true), place(r"S:\", tree::NO_WRITE, true)];
        assert_eq!(roots(&st), [drives::system_root(), r"Q:\".into()]);
    }
}
