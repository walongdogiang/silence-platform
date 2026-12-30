//! Who may work in the sandbox at the same time: runs share it, everything that cleans or
//! changes it needs it alone. Lock files of the real user; Windows frees them when a process ends.

use super::proc::Handle;
use super::sid::wide;
use super::state;
use anyhow::{bail, Context, Result};
use std::path::Path;
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, LockFileEx, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY, LOCK_FILE_FLAGS, OPEN_ALWAYS,
};
use windows::Win32::System::IO::OVERLAPPED;

/// Held until dropped.
pub struct Held {
    _file: Handle,
}

fn lock(path: &Path, alone: bool) -> Result<Option<Held>> {
    std::fs::create_dir_all(path.parent().context("lock folder")?)?;
    let w = wide(&path.to_string_lossy());
    unsafe {
        let h = CreateFileW(PCWSTR(w.as_ptr()), (GENERIC_READ | GENERIC_WRITE).0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_ALWAYS, FILE_FLAGS_AND_ATTRIBUTES(0), HANDLE::default())
            .with_context(|| format!("open {}", path.display()))?;
        let file = Handle(h);
        let mut at = OVERLAPPED::default();
        let how = LOCKFILE_FAIL_IMMEDIATELY | if alone { LOCKFILE_EXCLUSIVE_LOCK } else { LOCK_FILE_FLAGS(0) };
        Ok(LockFileEx(file.0, how, 0, 1, 0, &mut at).is_ok().then_some(Held { _file: file }))
    }
}

fn wait_for(path: &Path, limit: Duration) -> Result<Option<Held>> {
    let t = Instant::now();
    loop {
        if let Some(h) = lock(path, true)? {
            return Ok(Some(h));
        }
        if t.elapsed() > limit {
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// For one run.
pub fn share() -> Result<Held> {
    share_in(&state::user_dir())
}
fn share_in(dir: &Path) -> Result<Held> {
    // Passing through `closing` keeps new runs out while `stop` waits for the old ones.
    let Some(_door) = lock(&dir.join("closing.lock"), false)? else { bail!("the sandbox is being stopped, cleaned or changed") };
    // Held alone with this door open: `alone_now`, for a moment.
    let t = Instant::now();
    loop {
        match lock(&dir.join("runs.lock"), false)? {
            Some(h) => return Ok(h),
            None if t.elapsed() < Duration::from_secs(3) => std::thread::sleep(Duration::from_millis(20)),
            None => bail!("the sandbox is being stopped, cleaned or changed"),
        }
    }
}

/// Nothing runs and nothing else changes the sandbox while this is held; `None` when something does.
pub fn alone_now() -> Result<Option<(Held, Held)>> {
    alone_now_in(&state::user_dir())
}
fn alone_now_in(dir: &Path) -> Result<Option<(Held, Held)>> {
    let Some(door) = lock(&dir.join("closing.lock"), false)? else { return Ok(None) };
    Ok(lock(&dir.join("runs.lock"), true)?.map(|alone| (alone, door)))
}

/// No new runs from here on; `empty` waits until the old ones are gone.
pub struct Closing {
    dir: std::path::PathBuf,
    _door: Held,
}

pub fn close_door() -> Result<Closing> {
    close_door_in(&state::user_dir())
}
fn close_door_in(dir: &Path) -> Result<Closing> {
    match wait_for(&dir.join("closing.lock"), Duration::from_secs(3))? {
        Some(door) => Ok(Closing { dir: dir.into(), _door: door }),
        None => bail!("another stop, clean or install is at work"),
    }
}
impl Closing {
    pub fn empty(&self, limit: Duration) -> Result<Held> {
        match wait_for(&self.dir.join("runs.lock"), limit)? {
            Some(h) => Ok(h),
            None => bail!("something is still running in the sandbox (stop it first)"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_share_and_cleaning_needs_it_alone() {
        let t = tempfile::tempdir().unwrap();
        let (a, b) = (share_in(t.path()).unwrap(), share_in(t.path()).unwrap());
        let door = close_door_in(t.path()).unwrap();
        assert!(share_in(t.path()).is_err(), "no new run while stopping");
        assert!(door.empty(Duration::from_millis(60)).is_err(), "two runs are still there");
        drop((a, b));
        let alone = door.empty(Duration::from_millis(60)).unwrap();
        drop((alone, door));
        assert!(share_in(t.path()).is_ok());
    }

    #[test]
    fn alone_for_a_moment_waits_for_nobody_and_a_run_waits_for_it() {
        let t = tempfile::tempdir().unwrap();
        let run = share_in(t.path()).unwrap();
        assert!(alone_now_in(t.path()).unwrap().is_none(), "something runs");
        drop(run);
        let door = close_door_in(t.path()).unwrap();
        assert!(alone_now_in(t.path()).unwrap().is_none(), "stop, clean or install is at work");
        drop(door);
        let alone = alone_now_in(t.path()).unwrap().unwrap();
        let dir = t.path().to_path_buf();
        let run = std::thread::spawn(move || share_in(&dir).is_ok());
        std::thread::sleep(Duration::from_millis(100));
        drop(alone);
        assert!(run.join().unwrap());
    }
}
