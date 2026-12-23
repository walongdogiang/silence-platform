//! Empties the sandbox home and temp folder between jobs, as the sandbox user.
//!
//! Only the sign-in files stay, as fresh copies: anything else a job leaves (settings, MCP
//! servers, hooks, shell start files) could run in the next one. The real user never deletes or
//! writes here: the folders below belong to the AI, which may have turned them into links.

use super::state;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

/// The sign-in files of Claude, Codex and agy, below the home.
pub const SIGN_INS: [&str; 4] = [
    r".claude\.credentials.json",
    r".codex\auth.json",
    r".gemini\antigravity-cli\antigravity-oauth-token-unified",
    r".gemini\antigravity-cli\antigravity-oauth-token-unified-session",
];
const LARGEST: u64 = 64 * 1024;
const REPARSE: u32 = 0x400;
const READ_ONLY: u32 = 0x1;
/// Copies wait here while the rest goes; a copy without the mark is unfinished and worthless.
const KEEP: &str = ".keep";
const MARK: &str = "complete";

/// Settings every job starts with.
const TEMPLATES: [(&str, &str); 2] = [
    // The firewall also stops certificate revocation checks; without this curl refuses every site.
    (".curlrc", "ssl-revoke-best-effort\n"),
    (".gitconfig", "[core]\n\tlongpaths = true\n[credential]\n\thelper =\n"),
];

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Cleaned {
    pub kept: Vec<String>,
    /// Could not be deleted: no new job may start.
    pub left: Vec<PathBuf>,
}

pub fn clean(keep_sign_ins: bool) -> Result<Cleaned> {
    clean_in(&state::home_dir(), &state::tmp_root(), keep_sign_ins, &|_| Ok(()))
}

/// `at`: called between the stages; tests stop it there.
fn clean_in(home: &Path, tmp: &Path, keep: bool, at: &dyn Fn(&str) -> Result<()>) -> Result<Cleaned> {
    let mut out = Cleaned::default();
    let store = home.join(KEEP);
    if keep {
        if !plain_file(home, &store.join(MARK)) {
            remove(&store, &mut out.left);
            std::fs::create_dir(&store).context("make room for the sign-ins")?;
            for (i, name) in SIGN_INS.iter().enumerate() {
                if let Some(bytes) = sign_in(home, name)? {
                    write_new(&store.join(i.to_string()), &bytes)?;
                }
            }
            at("copied")?;
            write_new(&store.join(MARK), b"1")?;
        }
        at("marked")?;
    } else {
        remove(&store, &mut out.left);
    }
    for (dir, stays) in [(home, Some(KEEP)), (tmp, None)] {
        for item in std::fs::read_dir(dir).with_context(|| format!("list {}", dir.display()))? {
            let item = item?;
            if stays.is_none_or(|s| item.file_name() != s) {
                remove(&item.path(), &mut out.left);
            }
        }
    }
    at("emptied")?;
    if keep {
        for (i, name) in SIGN_INS.iter().enumerate() {
            let copy = store.join(i.to_string());
            if plain_file(home, &copy) {
                let to = home.join(name);
                std::fs::create_dir_all(to.parent().context("folder")?)?;
                write_new(&to, &std::fs::read(&copy)?).with_context(|| format!("put back {name}"))?;
                at("one back")?;
            }
            if home.join(name).exists() {
                out.kept.push(name.to_string());
            }
        }
        // The mark first: without it the next run copies from the home again, which is whole now.
        remove(&store.join(MARK), &mut out.left);
        at("mark gone")?;
        remove(&store, &mut out.left);
    }
    for (name, text) in TEMPLATES {
        let p = home.join(name);
        if std::fs::symlink_metadata(&p).is_err() {
            write_new(&p, text.as_bytes())?;
        }
    }
    Ok(out)
}

/// A regular file, and no link on the way to it.
fn plain_file(home: &Path, path: &Path) -> bool {
    let Ok(below) = path.strip_prefix(home) else { return false };
    let mut p = home.to_path_buf();
    for part in below.components() {
        p.push(part);
        match std::fs::symlink_metadata(&p) {
            Ok(m) if m.file_attributes() & REPARSE == 0 => {}
            _ => return false,
        }
    }
    path.is_file()
}

fn sign_in(home: &Path, name: &str) -> Result<Option<Vec<u8>>> {
    let p = home.join(name);
    if !plain_file(home, &p) {
        return Ok(None);
    }
    if std::fs::metadata(&p)?.len() > LARGEST {
        bail!("{name} is too big for a sign-in file");
    }
    Ok(Some(std::fs::read(&p).with_context(|| format!("read {name}"))?))
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).share_mode(0).open(path).with_context(|| format!("write {}", path.display()))?;
    f.write_all(bytes)?;
    f.sync_all()?;
    Ok(())
}

/// Delete `path` and what is below it. A link goes, what it points to stays. `left`: what would not go.
fn remove(path: &Path, left: &mut Vec<PathBuf>) {
    let Ok(m) = std::fs::symlink_metadata(path) else { return };
    let (dir, link) = (m.file_attributes() & 0x10 != 0, m.file_attributes() & REPARSE != 0);
    let gone = |p: &Path| if dir { std::fs::remove_dir(p) } else { std::fs::remove_file(p) }.is_ok();
    if dir && !link {
        let mut inside = std::fs::read_dir(path);
        if inside.is_err() && own_again(path) {
            inside = std::fs::read_dir(path);
        }
        for item in inside.into_iter().flatten().flatten() {
            remove(&item.path(), left);
        }
    }
    if gone(path) {
        return;
    }
    // The AI may have made it read-only or taken its own rights away; it still owns it.
    if !link {
        own_again(path);
    }
    if m.file_attributes() & READ_ONLY != 0 && !link {
        let mut p = m.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        let _ = std::fs::set_permissions(path, p);
    }
    if !gone(path) && left.len() < 50 {
        left.push(path.to_path_buf());
    }
}

/// Give this account full rights on something it owns.
fn own_again(path: &Path) -> bool {
    super::tree::own(path).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let (h, tmp) = (t.path().join("home"), t.path().join("tmp"));
        for name in SIGN_INS {
            let p = h.join(name);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, name).unwrap();
        }
        std::fs::create_dir_all(tmp.join("job/repo")).unwrap();
        std::fs::write(tmp.join("job/repo/a.txt"), "x").unwrap();
        for bait in [".claude.json", ".claude/settings.json", ".bashrc", ".gitconfig", ".codex/config.toml", ".gemini/config/mcp_config.json"] {
            let p = h.join(bait);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "bait").unwrap();
        }
        (t, h, tmp)
    }

    fn files(root: &Path) -> Vec<String> {
        let mut out = vec![];
        let mut todo = vec![root.to_path_buf()];
        while let Some(d) = todo.pop() {
            for i in std::fs::read_dir(d).unwrap().flatten() {
                if i.file_type().unwrap().is_dir() {
                    todo.push(i.path());
                } else {
                    out.push(i.path().strip_prefix(root).unwrap().to_string_lossy().into_owned());
                }
            }
        }
        out.sort();
        out
    }

    fn only_sign_ins(h: &Path) {
        let mut want: Vec<String> = SIGN_INS.iter().map(|s| s.to_string()).chain(TEMPLATES.iter().map(|t| t.0.to_string())).collect();
        want.sort();
        assert_eq!(files(h), want);
        for name in SIGN_INS {
            assert_eq!(std::fs::read_to_string(h.join(name)).unwrap(), name);
        }
        assert!(!std::fs::read_to_string(h.join(".gitconfig")).unwrap().contains("bait"));
    }

    #[test]
    fn keeps_the_sign_ins_and_nothing_else() {
        let (_t, h, tmp) = home();
        let c = clean_in(&h, &tmp, true, &|_| Ok(())).unwrap();
        assert_eq!((c.kept.len(), c.left.len()), (4, 0));
        only_sign_ins(&h);
        assert!(files(&tmp).is_empty());
    }

    #[test]
    fn an_interruption_never_loses_a_sign_in() {
        for stage in ["copied", "marked", "emptied", "one back", "mark gone"] {
            let (_t, h, tmp) = home();
            assert!(clean_in(&h, &tmp, true, &|s| if s == stage { bail!("power cut") } else { Ok(()) }).is_err(), "{stage}");
            clean_in(&h, &tmp, true, &|_| Ok(())).unwrap();
            only_sign_ins(&h);
        }
    }

    #[test]
    fn signing_out_leaves_nothing() {
        let (_t, h, tmp) = home();
        assert!(clean_in(&h, &tmp, false, &|_| Ok(())).unwrap().kept.is_empty());
        assert_eq!(files(&h), [".curlrc", ".gitconfig"]);
    }

    #[test]
    fn links_go_and_their_targets_stay() {
        let (t, h, tmp) = home();
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("auth.json"), "not yours").unwrap();
        std::fs::remove_dir_all(h.join(".codex")).unwrap();
        for link in [h.join(".codex"), tmp.join("job").join("out")] {
            assert!(std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(link).arg(&outside).output().unwrap().status.success());
        }
        let c = clean_in(&h, &tmp, true, &|_| Ok(())).unwrap();
        assert!(c.left.is_empty() && !c.kept.iter().any(|k| k.contains("auth.json")), "{c:?}");
        assert_eq!(std::fs::read_to_string(outside.join("auth.json")).unwrap(), "not yours");
    }

    #[test]
    fn read_only_and_locked_files_go_too() {
        let (_t, h, tmp) = home();
        let f = h.join("stubborn.txt");
        std::fs::write(&f, "x").unwrap();
        let mut p = std::fs::metadata(&f).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(&f, p).unwrap();
        let d = tmp.join("shut");
        std::fs::create_dir(&d).unwrap();
        std::fs::write(d.join("in.txt"), "x").unwrap();
        let me = crate::owner_only::current_user_sid().unwrap();
        super::super::tree::put(&d, &me, &[super::super::tree::tree(super::super::tree::CLOSED)]).unwrap();
        assert!(std::fs::read_dir(&d).is_err());
        let c = clean_in(&h, &tmp, true, &|_| Ok(())).unwrap();
        assert!(c.left.is_empty(), "{c:?}");
        only_sign_ins(&h);
    }
}
