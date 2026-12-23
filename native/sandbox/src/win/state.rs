//! Where the sandbox keeps things, and the record of what the installer did to this PC.
//!
//! - Machine side (`%ProgramData%\silence-sbx`): `bin\` (runner copies the sandbox user can start),
//!   `tools\` (the AI programs, read only), `home\` (its USERPROFILE/APPDATA), `tmp\`.
//! - User side (`%LOCALAPPDATA%\silence\sandbox`, only the real user can read): `state.json` (the
//!   record), `cred.bin` (DPAPI-encrypted password of the sandbox user), `setup.log`, lock files.

use super::tree::Entry;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const USER: &str = "silence-sbx";
pub const STATE_VERSION: u32 = 2;

pub fn machine_root() -> PathBuf {
    let base = std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
    base.join("silence-sbx")
}
pub fn bin_dir() -> PathBuf {
    machine_root().join("bin")
}
pub fn home_dir() -> PathBuf {
    machine_root().join("home")
}
pub fn tmp_root() -> PathBuf {
    machine_root().join("tmp")
}
pub fn tools_dir() -> PathBuf {
    machine_root().join("tools")
}

pub fn user_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("silence").join("sandbox")
}
pub fn state_path() -> PathBuf {
    user_dir().join("state.json")
}
pub fn cred_path() -> PathBuf {
    user_dir().join("cred.bin")
}
pub fn setup_log() -> PathBuf {
    user_dir().join("setup.log")
}

/// The steps of an installation, in order. Installed = all of them done.
pub const STEPS: [&str; 6] = ["account", "folders", "firewall", "ports", "drives", "profile"];

/// One folder (or file) whose access list we changed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub path: PathBuf,
    pub entries: Vec<Entry>,
    /// Everything below got the entry too.
    pub deep: bool,
    /// Folders below that have a place of their own.
    #[serde(default)]
    pub skip: Vec<PathBuf>,
    /// Its access list before us, to compare after taking everything back.
    #[serde(default)]
    pub before: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub version: u32,
    pub user: String,
    pub user_sid: String,
    /// `false` = begun, `true` = finished. A missing step was never begun.
    #[serde(default)]
    pub steps: BTreeMap<String, bool>,
    #[serde(default)]
    pub places: Vec<Place>,
    /// Tools on a closed drive that stay readable (Git).
    #[serde(default)]
    pub readable: Vec<PathBuf>,
    /// Unix seconds of the last finished installation.
    #[serde(default)]
    pub installed_at: u64,
    /// Version 1: folders opened to the sandbox user by the old trials.
    #[serde(default)]
    pub granted: Vec<PathBuf>,
}

impl State {
    pub fn new(user_sid: &str) -> Self {
        Self { version: STATE_VERSION, user: USER.into(), user_sid: user_sid.into(), ..Default::default() }
    }

    pub fn parse(text: &str) -> Result<Self> {
        let mut s: Self = serde_json::from_str(text).context("parse sandbox state.json")?;
        match s.version {
            // The trial recorded nothing about steps: nothing counts as done.
            1 => {
                s.version = STATE_VERSION;
                s.steps.clear();
                s.places.clear();
            }
            STATE_VERSION => {}
            v => bail!("state.json is version {v}, this program knows {STATE_VERSION}"),
        }
        Ok(s)
    }

    pub fn load() -> Result<Option<Self>> {
        let p = state_path();
        match std::fs::read_to_string(&p) {
            Ok(text) => Self::parse(&text).map(Some),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e).with_context(|| format!("read {}", p.display())),
        }
    }

    pub fn save(&self) -> Result<()> {
        use std::io::Write;
        std::fs::create_dir_all(user_dir())?;
        let tmp = state_path().with_extension("json.tmp");
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(&serde_json::to_vec_pretty(self)?)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, state_path())?;
        Ok(())
    }

    /// The first step that is not finished.
    pub fn missing_step(&self) -> Option<&'static str> {
        STEPS.into_iter().find(|s| self.steps.get(*s) != Some(&true))
    }
}

/// Per-folder temp dir name: stable, short, no path characters.
pub fn tmp_for(ws: &Path) -> PathBuf {
    let s = ws.to_string_lossy().to_lowercase();
    // FNV-1a 64: stable across runs (std's hasher is randomized).
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    tmp_root().join(format!("{h:016x}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_trials_record_counts_as_not_installed() {
        let s = State::parse(r#"{"version":1,"user":"silence-sbx","user_sid":"S-1-5-21-1-2-3-4","granted":["D:\\x"]}"#).unwrap();
        assert_eq!((s.version, s.missing_step()), (STATE_VERSION, Some("account")));
        assert_eq!(s.granted, [PathBuf::from("D:\\x")], "kept, so the installer can take it back");
    }

    #[test]
    fn installed_only_when_every_step_is_finished() {
        let mut s = State::new("S-1-5-21-1-2-3-4");
        for step in STEPS {
            assert!(s.missing_step().is_some());
            s.steps.insert(step.into(), false);
            assert_eq!(s.missing_step(), Some(step), "begun is not finished");
            s.steps.insert(step.into(), true);
        }
        assert_eq!(s.missing_step(), None);
        assert_eq!(State::parse(&serde_json::to_string(&s).unwrap()).unwrap(), s);
    }

    #[test]
    fn a_newer_record_is_refused() {
        assert!(State::parse(r#"{"version":3,"user":"u","user_sid":"s"}"#).is_err());
    }
}
