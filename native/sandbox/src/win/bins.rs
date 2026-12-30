//! The Recycle Bin of every drive. Windows makes it anew when it is gone or damaged, with a list of
//! its own that inherits nothing: our entry is lost, and every account may make folders in it.
//!
//! Made anew while nothing ran in the sandbox: it is closed again here, before the next run. Its
//! owner is the user, so that needs no administrator. Made anew while something ran: what ran could
//! have left a folder in there that stays its own, whatever the bin says, so nothing runs until
//! `install` has taken that away from it.
//!
//! How we know: every run leaves a note in the user's own folder, with the drives that are here. At
//! its end the drives whose bin is still closed come off the note; an empty one goes.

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

pub fn plain(bin: &Path) -> bool {
    bin.symlink_metadata().is_ok_and(|m| m.file_attributes() & (DIRECTORY | REPARSE) == DIRECTORY)
}

/// Why this bin is not closed, and what helps; `None` = it is.
fn open(bin: &Path, sid: &str) -> Option<String> {
    if !plain(bin) {
        return Some("is not a plain folder: delete it, Windows makes a new one".into());
    }
    match tree::denied(bin, sid) {
        Ok(found) if found.contains(&tree(CLOSED)) => None,
        Ok(_) => Some("is no longer closed: run install again".into()),
        Err(e) => Some(format!("cannot be looked at ({e:#}): run install again")),
    }
}

/// Is this drive here, and is its bin closed or not there?
fn whole(root: &Path, sid: &str) -> bool {
    root.exists() && bins(&[root.to_path_buf()]).iter().all(|b| open(b, sid).is_none())
}

pub fn problems(roots: &[PathBuf], sid: &str, notes: &Path) -> Vec<String> {
    let notes = Notes::read(notes);
    let mut out = vec![];
    for root in roots {
        for (bin, why) in bins(std::slice::from_ref(root)).into_iter().filter_map(|b| open(&b, sid).map(|why| (b, why))) {
            let meanwhile = if notes.about(root) { " (something ran in the sandbox meanwhile)" } else { "" };
            out.push(format!("{}{meanwhile} {why}", bin.display()));
        }
    }
    out
}

// ---- notes ----

pub fn notes_dir() -> PathBuf {
    state::user_dir().join("ran")
}

/// Before the command starts, with the drives that are here. Without a note nothing may run.
pub fn note(notes: &Path, roots: &[PathBuf]) -> Result<PathBuf> {
    let file = notes.join(uuid::Uuid::new_v4().to_string());
    let here: Vec<PathBuf> = roots.iter().filter(|r| r.exists()).cloned().collect();
    std::fs::create_dir_all(notes).and_then(|()| std::fs::write(&file, text(&here))).with_context(|| format!("write {}", file.display()))?;
    Ok(file)
}

fn text(roots: &[PathBuf]) -> String {
    roots.iter().map(|r| format!("{}\n", r.display())).collect()
}

/// The drives a note is about. One that is empty (cut off while it was written) or cannot be read
/// is about all of them: `None`.
fn about(note: &Path) -> Option<Vec<PathBuf>> {
    let text = std::fs::read_to_string(note).ok().filter(|t| t.ends_with('\n'))?;
    Some(text.lines().map(PathBuf::from).collect())
}

/// After the last process of the run has ended. A drive plugged in meanwhile counts too.
pub fn ended(note: &Path, roots: &[PathBuf], sid: &str) {
    let mut drives = about(note).unwrap_or_else(|| roots.to_vec());
    drives.extend(roots.iter().filter(|r| r.exists() && !drives.contains(r)).cloned().collect::<Vec<_>>());
    keep(note, drives, sid);
}

/// The note stays for the drives whose bin is open, or which are not here to be looked at.
fn keep(note: &Path, mut drives: Vec<PathBuf>, sid: &str) {
    drives.retain(|r| !whole(r, sid));
    let _ = if drives.is_empty() { std::fs::remove_file(note) } else { std::fs::write(note, text(&drives)) };
}

/// Every note there is.
struct Notes(Vec<Option<Vec<PathBuf>>>);
impl Notes {
    fn files(notes: &Path) -> std::io::Result<Vec<PathBuf>> {
        match std::fs::read_dir(notes) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(vec![]),
            list => list?.map(|f| f.map(|f| f.path())).collect(),
        }
    }
    /// Notes that cannot be looked for count as one about every drive.
    fn read(notes: &Path) -> Self {
        Self(Self::files(notes).map_or_else(|_| vec![None], |files| files.iter().map(|f| about(f)).collect()))
    }
    fn about(&self, root: &Path) -> bool {
        self.0.iter().any(|n| n.as_ref().is_none_or(|roots| roots.iter().any(|r| r == root)))
    }
}

/// Only while nothing runs in the sandbox: what is still true of the notes. After `install`, too,
/// which has taken back what was left in the bins that are here.
pub fn tidy(roots: &[PathBuf], sid: &str, notes: &Path) {
    for note in Notes::files(notes).unwrap_or_default() {
        keep(&note, about(&note).unwrap_or_else(|| roots.to_vec()), sid);
    }
}

pub fn forget(notes: &Path) {
    let _ = std::fs::remove_dir_all(notes);
}

// ---- closing again ----

/// Only while nothing runs in the sandbox. What it cannot do, `problems` tells afterwards.
pub fn settle(roots: &[PathBuf], sid: &str, notes: &Path) {
    tidy(roots, sid, notes);
    let left = Notes::read(notes);
    for root in roots.iter().filter(|r| !left.about(r)) {
        for b in bins(std::slice::from_ref(root)).iter().filter(|b| open(b, sid).is_some() && plain(b)) {
            let _ = tree::put(b, sid, &[tree(CLOSED)]);
        }
    }
}

/// Before each run and each `status`. Does nothing while something runs or changes the sandbox.
pub fn settle_now() -> Result<()> {
    let installed = || State::load().map(|s| s.filter(|s| s.missing_step().is_none()));
    let notes = notes_dir();
    let Some(st) = installed()? else { return Ok(()) };
    if Notes::read(&notes).0.is_empty() && problems(&roots(&st), &st.user_sid, &notes).is_empty() {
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
        fn note(&self) -> PathBuf {
            note(&self.notes, &self.roots).unwrap()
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
        let (a, b) = (pc.note(), pc.note());
        ended(&a, &pc.roots, WHO);
        assert!(!a.exists(), "the bin was closed all the time");
        pc.anew();
        ended(&b, &pc.roots, WHO);
        assert!(b.exists());
        for _ in 0..2 {
            pc.settle();
            assert!(pc.wrong()[0].contains("something ran in the sandbox meanwhile"), "{:?}", pc.wrong());
        }
        tree::put(&pc.bin, WHO, &[tree(CLOSED)]).unwrap(); // as install does
        tidy(&pc.roots, WHO, &pc.notes);
        assert!(!b.exists() && pc.wrong().is_empty());
    }

    #[test]
    fn a_note_of_a_launcher_that_was_ended_goes_while_the_bins_are_closed() {
        let pc = Pc::new();
        pc.settle();
        let note = pc.note();
        pc.settle();
        assert!(!note.exists());
        // Cut off while it was written: about every drive.
        std::fs::write(&note, "").unwrap();
        pc.anew();
        pc.settle();
        assert!(note.exists() && pc.wrong()[0].contains("meanwhile"), "{:?}", pc.wrong());
    }

    #[test]
    fn a_drive_that_is_away_keeps_its_own_note_and_stops_no_other() {
        let (c, e) = (Pc::new(), Pc::new());
        let both = [c.roots[0].clone(), e.roots[0].clone()];
        settle(&both, WHO, &c.notes);
        let note = note(&c.notes, &both).unwrap();
        // The bin of E: is made anew while something runs, then the drive is unplugged.
        e.anew();
        let away = e.roots[0].with_extension("away");
        std::fs::rename(&both[1], &away).unwrap();
        ended(&note, &both, WHO);
        assert!(note.exists());
        c.anew();
        settle(&both, WHO, &c.notes);
        tidy(&both, WHO, &c.notes); // as an install without that drive
        assert!(problems(&both, WHO, &c.notes).is_empty(), "C: is closed again by itself");
        std::fs::rename(&away, &both[1]).unwrap();
        settle(&both, WHO, &c.notes);
        let wrong = problems(&both, WHO, &c.notes);
        assert!(wrong.len() == 1 && wrong[0].contains("meanwhile"), "{wrong:?}");
        // One that was away from the start does not keep a note alive.
        settle(&c.roots, WHO, &c.notes);
        let gone = [c.roots[0].clone(), c.roots[0].join("unplugged")];
        let calm = Pc::new();
        let n = super::note(&calm.notes, &gone).unwrap();
        ended(&n, &gone, WHO);
        assert!(!n.exists());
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
