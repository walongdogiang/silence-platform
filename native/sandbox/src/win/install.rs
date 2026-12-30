//! Install and uninstall: one Windows prompt, every step can be repeated, and `state.json` says
//! "installed" only when all of them are finished.

use super::acl::{self, Entry, Inherit, Mode, FULL, MODIFY, READ_EXECUTE};
use super::drives::{self, plan, Drive};
use super::gate;
use super::progress::{new_lines, Event, Progress};
use super::sid::{self, wide};
use super::state::{self, Place, State, STEPS, USER};
use super::tree::{self, walk, Counters, Memory, Work};
use super::{account, admin, bins};
use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::UI::Shell::DeleteProfileW;

/// Hard disks get slower with many readers, solid ones do not get much faster.
const THREADS: usize = 4;

pub fn log(msg: &str) {
    use std::io::Write;
    let _ = std::fs::create_dir_all(state::user_dir());
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(state::setup_log()) {
        let _ = f.write_all(format!("[{}] {msg}\n", unix_now()).as_bytes());
    }
}

pub fn unix_now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[derive(Debug, Default, Clone)]
pub struct Options {
    /// Tool folders that stay readable on a closed drive.
    pub readable: Vec<PathBuf>,
    /// Close the other drives, open them, compare every access list, close them again.
    pub rehearse: bool,
}

// ---- the side that asks ----

/// `what`: `install` or `uninstall`. Passes progress through; returns the exit code.
pub fn ask(what: &str, options: &Options) -> Result<i32> {
    let me = crate::owner_only::current_user_sid()?;
    if admin::is_elevated() {
        return Ok(work(what, &me, options, &Progress::to_terminal()));
    }
    std::fs::create_dir_all(state::user_dir())?;
    let file = state::user_dir().join(format!("progress-{}.jsonl", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let mut args = format!("elevated {what} --for {me} --progress \"{}\"", file.display());
    for r in &options.readable {
        args.push_str(&format!(" --read \"{}\"", r.display()));
    }
    if options.rehearse {
        args.push_str(" --rehearse");
    }
    let mut at = 0;
    let code = admin::run_elevated(&std::env::current_exe()?, &args, || new_lines(&file, &mut at).iter().for_each(|l| println!("{l}")));
    let _ = std::fs::remove_file(&file);
    Ok(code? as i32)
}

/// The administrator side. `owner`: SID of the user who asked; the password is stored for them.
pub fn work(what: &str, owner: &str, options: &Options, say: &Progress) -> i32 {
    let t = Instant::now();
    let r = (|| {
        if !admin::is_elevated() {
            bail!("needs administrator rights");
        }
        if crate::owner_only::current_user_sid()? != owner {
            bail!("the prompt was answered with another Windows account; use the account that runs Studio");
        }
        admin::enable(&["SeBackupPrivilege", "SeRestorePrivilege"])?;
        match what {
            "install" => install(options, say),
            "uninstall" => uninstall(say),
            _ => bail!("unknown work {what}"),
        }
    })();
    match r {
        Ok(()) => {
            say.say(&Event::Done { seconds: t.elapsed().as_secs() });
            0
        }
        Err(e) => {
            say.say(&Event::Failed { text: format!("{e:#}") });
            1
        }
    }
}

// ---- install ----

fn install(options: &Options, say: &Progress) -> Result<()> {
    let door = gate::close_door()?;
    let mut old = State::load()?;
    if let Some(sid) = old.as_ref().map(|s| s.user_sid.clone()).filter(|_| account::exists(USER)) {
        // Leftovers of a run whose launcher is gone; a run in progress holds the lock below.
        let _alone = door.empty(Duration::from_secs(1))?;
        if sid == sid::account_sid(USER)? {
            let swept = admin::end_all(&sid)?;
            if !swept.ended.is_empty() {
                say.note(format!("ended {} leftover process(es) of {USER}: {}", swept.ended.len(), swept.ended.join(", ")));
            }
        }
    }
    let _alone = door.empty(Duration::from_secs(1))?;

    say.say(&Event::Step { step: "account".into() });
    let sid = make_account(say)?;
    if let Some(o) = old.as_ref().filter(|o| o.user_sid != sid) {
        if !o.places.is_empty() {
            bail!("the account was made anew outside this program: run uninstall first, then install");
        }
        old = None;
    }
    let mut st = old.unwrap_or_else(|| State::new(&sid));
    st.steps.insert("account".into(), true);
    st.readable = options.readable.iter().map(|r| canonical(r)).collect::<Result<_>>()?;
    for step in &STEPS[1..] {
        st.steps.insert(step.to_string(), false);
    }
    st.save()?;

    let done = |st: &mut State, step: &str| {
        st.steps.insert(step.into(), true);
        st.save()
    };
    say.say(&Event::Step { step: "folders".into() });
    take_back_grants(&mut st, say)?;
    make_folders(&sid)?;
    done(&mut st, "folders")?;

    say.say(&Event::Step { step: "firewall".into() });
    super::rights::deny_network_logon(&sid, false)?; // a trial left it; it closed nothing
    super::firewall::install(&sid)?;
    done(&mut st, "firewall")?;

    say.say(&Event::Step { step: "ports".into() });
    super::loopback::install(&sid)?;
    done(&mut st, "ports")?;

    say.say(&Event::Step { step: "drives".into() });
    let drives = drives::drives();
    if options.rehearse {
        rehearse(&mut st, &drives, say)?;
    }
    close_places(&mut st, &drives, say)?;
    close_bins(&st, say)?;
    done(&mut st, "drives")?;

    say.say(&Event::Step { step: "profile".into() });
    drop_profile(&sid, say);
    st.installed_at = unix_now();
    done(&mut st, "profile")
}

/// Keeps a working account and password: the AI sign-ins live as long as they do.
fn make_account(say: &Progress) -> Result<String> {
    let works = account::exists(USER)
        && std::fs::read(state::cred_path()).ok().and_then(|b| account::unprotect(&b).ok()).and_then(|b| String::from_utf8(b).ok()).is_some_and(|p| {
            let _ = account::set_enabled(USER, true);
            account::password_works(USER, &p)
        });
    if !works {
        let password = account::random_password();
        account::create_or_reset(USER, &password).context("create the sandbox account")?;
        account::set_enabled(USER, true)?;
        std::fs::create_dir_all(state::user_dir())?;
        std::fs::write(state::cred_path(), account::protect(password.as_bytes())?).context("write cred.bin")?;
        say.note("the sandbox account got a new password");
    }
    account::hide(USER).context("hide the sandbox account")?;
    sid::account_sid(USER)
}

/// Version 1 opened folders to the sandbox user.
fn take_back_grants(st: &mut State, say: &Progress) -> Result<()> {
    for g in std::mem::take(&mut st.granted) {
        if g.exists() {
            say.note(format!("taking back access to {}", g.display()));
            walk(&g, &[], &st.user_sid, &Work::Open { memory: None }, &Counters::default(), THREADS)?;
        }
    }
    st.save()
}

/// `%ProgramData%\silence-sbx`: SYSTEM and administrators, the installing user (puts tools and
/// runner copies there), the sandbox user (reads). It writes only in `home` and `tmp`.
fn make_folders(sbx: &str) -> Result<()> {
    let me = crate::owner_only::current_user_sid()?;
    for d in [state::bin_dir(), state::home_dir(), state::tmp_root(), state::tools_dir()] {
        std::fs::create_dir_all(&d).with_context(|| format!("create {}", d.display()))?;
    }
    acl::replace_protected(
        &state::machine_root(),
        &[
            Entry { sid: sid::SYSTEM, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree },
            Entry { sid: sid::ADMINISTRATORS, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree },
            Entry { sid: &me, mode: Mode::Grant, mask: MODIFY, inherit: Inherit::Tree },
            Entry { sid: sbx, mode: Mode::Grant, mask: READ_EXECUTE, inherit: Inherit::Tree },
        ],
    )?;
    for d in [state::home_dir(), state::tmp_root()] {
        acl::apply(&d, &[Entry { sid: sbx, mode: Mode::Grant, mask: MODIFY, inherit: Inherit::Tree }])?;
    }
    Ok(())
}

fn close_places(st: &mut State, drives: &[Drive], say: &Progress) -> Result<()> {
    for d in drives.iter().filter(|d| !d.lockable) {
        say.note(format!("drive {} has no access lists and cannot be closed: nothing runs in the sandbox while it is plugged in", d.root.display()));
    }
    let want = plan(drives, &drives::system_root(), &st.readable);
    for mut p in want {
        let known = st.places.iter().find(|k| k.path == p.path);
        // Finished before and still in place: a repair or a resumed install goes past it.
        let same = known.is_some_and(|k| k.done && k.entries == p.entries && k.skip == p.skip);
        if same && drives::problems(std::slice::from_ref(&p), &[], Path::new("?"), &st.user_sid).is_empty() {
            continue;
        }
        p.before = known.map(|k| k.before.clone()).filter(|b| !b.is_empty()).unwrap_or_else(|| before(&p.path, &st.user_sid));
        st.places.retain(|k| k.path != p.path);
        st.places.push(p.clone()); // begun: uninstall must look here even if we stop now
        st.save()?;
        if close(&p, &st.user_sid, say)? {
            st.places.last_mut().context("place")?.done = true;
        } else {
            st.places.pop();
        }
        st.save()?;
    }
    Ok(())
}

/// A bin that Windows made anew, on a drive that is closed otherwise: `close_places` goes past it.
/// What the sandbox user made in there while it was open is taken from it, not deleted.
fn close_bins(st: &State, say: &Progress) -> Result<()> {
    let roots = bins::roots(st);
    // A link stays as it is: closing it would close what it points to, and nobody would open that again.
    for bin in bins::bins(&roots).into_iter().filter(|b| bins::plain(b)) {
        for p in tree::take_from(&bin, &st.user_sid)? {
            say.note(format!("made by the sandbox, now closed to it: {}", p.display()));
        }
        close(&Place { path: bin, entries: vec![tree::tree(tree::CLOSED)], deep: true, skip: vec![], before: String::new(), done: false }, &st.user_sid, say)?;
    }
    bins::tidy(&roots, &st.user_sid, &bins::notes_dir());
    Ok(())
}

/// The list as it was without us (the trial left entries of its own on some folders).
fn before(path: &Path, sbx: &str) -> String {
    tree::sddl(path).map(|s| strip(&s, sbx)).unwrap_or_default()
}
fn strip(sddl: &str, sbx: &str) -> String {
    let (head, list) = sddl.split_at(sddl.find('(').unwrap_or(sddl.len()));
    head.to_string() + &list.split_inclusive(')').filter(|e| !e.contains(sbx)).collect::<String>()
}

/// `false`: Windows keeps it for itself, there is nothing to close.
fn close(p: &Place, sbx: &str, say: &Progress) -> Result<bool> {
    if !p.deep {
        return match tree::put(&p.path, sbx, &p.entries) {
            // pagefile.sys and the like: open for nobody while Windows runs.
            Err(e) if in_use(&e) => {
                say.note(format!("{} is held by Windows, left as it is", p.path.display()));
                Ok(false)
            }
            r => r.map(|_| true),
        };
    }
    let r = walked(p, sbx, &Work::Close { mask: p.entries[0].mask, memory: None }, say)?;
    if !r.failed.is_empty() {
        bail!("could not close {} place(s), first: {}", r.failed.len(), r.failed[0].display());
    }
    Ok(true)
}

fn in_use(e: &anyhow::Error) -> bool {
    e.chain().filter_map(|c| c.downcast_ref::<windows::core::Error>()).any(tree::held)
}

fn walked(p: &Place, sbx: &str, work: &Work, say: &Progress) -> Result<tree::Report> {
    let count = Counters::default();
    let t = Instant::now();
    let r = say.during(&p.path, &count, || walk(&p.path, &p.skip, sbx, work, &count, THREADS))?;
    let what = if matches!(work, Work::Close { .. }) { "closed" } else { "opened" };
    say.note(format!("{what} {}: {} items, {} changed, {} s", p.path.display(), r.seen, r.changed, t.elapsed().as_secs()));
    for f in &r.held {
        say.note(format!("{} is held by Windows, left as it is", f.display()));
    }
    for f in r.failed.iter().take(20) {
        say.note(format!("not changed: {}", f.display()));
    }
    Ok(r)
}

fn rehearse(st: &mut State, drives: &[Drive], say: &Progress) -> Result<()> {
    let system = drives::system_root();
    let places: Vec<Place> = plan(drives, &system, &st.readable).into_iter().filter(|p| !p.path.starts_with(&system) && p.path.parent().is_none()).collect();
    for mut p in places {
        p.before = before(&p.path, &st.user_sid);
        st.places.retain(|k| k.path != p.path);
        st.places.push(p.clone());
        st.save()?;
        let all = Place { skip: vec![], ..p };
        let memory = Memory::default();
        let r = walked(&all, &st.user_sid, &Work::Close { mask: all.entries[0].mask, memory: Some(&memory) }, say)?;
        let back = walked(&all, &st.user_sid, &Work::Open { memory: Some(&memory) }, say)?;
        let root = tree::sddl(&all.path)? == all.before;
        say.note(format!(
            "rehearsal {}: closed {}, opened {}, access lists that differ from before: {}, root as before: {root}",
            all.path.display(), r.changed, back.changed, back.different.len()
        ));
        for d in back.different.iter().take(20) {
            say.note(format!("differs: {}", d.display()));
        }
        if !root {
            bail!("the rehearsal did not give {} back as it was", all.path.display());
        }
    }
    Ok(())
}

/// The CLIs run without a Windows profile; one left from a trial would be a place to hide things.
fn drop_profile(sbx: &str, say: &Progress) {
    let w = wide(sbx);
    if unsafe { DeleteProfileW(PCWSTR(w.as_ptr()), PCWSTR::null(), PCWSTR::null()) }.is_err() && Path::new(r"C:\Users").join(USER).exists() {
        say.note("the Windows profile of the sandbox account is still there");
    }
}

// ---- uninstall ----

fn uninstall(say: &Progress) -> Result<()> {
    let _door = gate::close_door()?;
    let st = State::load()?;
    let Some(sbx) = st.as_ref().map(|s| s.user_sid.clone()).or_else(|| sid::account_sid(USER).ok()) else {
        say.note("nothing is installed");
        return Ok(());
    };
    let mut st = st.unwrap_or_else(|| State::new(&sbx));
    st.steps.clear(); // from here on it is not installed
    st.save()?;
    let mut wrong: Vec<String> = vec![];
    fn check(say: &Progress, wrong: &mut Vec<String>, what: &str, r: Result<()>) {
        if let Err(e) = r {
            say.note(format!("{what}: {e:#}"));
            wrong.push(what.into());
        }
    }

    // First nobody can start anything as this account any more, then what runs ends, then doors open.
    say.say(&Event::Step { step: "account off".into() });
    if account::exists(USER) {
        check(say, &mut wrong, "switch the account off", account::set_enabled(USER, false));
        check(say, &mut wrong, "end its processes", admin::end_all(&sbx).and_then(|s| if s.left.is_empty() { Ok(()) } else { bail!("still there: {}", s.left.join(", ")) }));
    }
    if !wrong.is_empty() {
        bail!("not opening the drives while the account can still run something: {}", wrong.join("; "));
    }

    say.say(&Event::Step { step: "drives".into() });
    let mut places = st.places.clone();
    for p in plan(&drives::drives(), &drives::system_root(), &[]) {
        if !places.iter().any(|k| k.path == p.path) {
            places.push(p); // e.g. a top folder of C:\ made since: it inherited the entry
        }
    }
    take_back_grants(&mut st, say)?;
    for mut p in places {
        if std::fs::symlink_metadata(&p.path).is_err() {
            continue;
        }
        p.skip.retain(|s| !st.readable.contains(s)); // the tools too
        let r = if p.deep {
            walked(&p, &sbx, &Work::Open { memory: None }, say).and_then(|r| if r.failed.is_empty() { Ok(()) } else { bail!("{} item(s) not changed", r.failed.len()) })
        } else {
            tree::put(&p.path, &sbx, &[]).or_else(|e| if in_use(&e) { Ok(()) } else { Err(e) })
        };
        check(say, &mut wrong, &format!("open {}", p.path.display()), r);
        // Ours is out. Another difference is somebody else's change since, and stays.
        let after = tree::sddl(&p.path).unwrap_or_default();
        if !p.before.is_empty() && after != p.before {
            say.note(format!("{}: its access list was changed by something else while the sandbox was installed: now {after}, was {}", p.path.display(), p.before));
        }
    }

    say.say(&Event::Step { step: "network".into() });
    check(say, &mut wrong, "firewall rules", super::firewall::remove());
    check(say, &mut wrong, "port filter", super::loopback::remove());
    check(say, &mut wrong, "network right", super::rights::deny_network_logon(&sbx, false));
    let _ = super::names::forget(&sbx);

    say.say(&Event::Step { step: "account".into() });
    drop_profile(&sbx, say);
    check(say, &mut wrong, "delete the account", account::delete(USER));
    account::unhide(USER);

    say.say(&Event::Step { step: "folders".into() });
    let root = state::machine_root();
    if root.exists() {
        check(say, &mut wrong, "delete its folder", std::fs::remove_dir_all(&root).with_context(|| root.display().to_string()));
    }
    if !wrong.is_empty() {
        bail!("not finished, run uninstall again: {}", wrong.join("; "));
    }
    let _ = std::fs::remove_file(state::cred_path());
    bins::forget(&bins::notes_dir());
    std::fs::remove_file(state::state_path()).context("delete state.json")
}

// ---- status ----

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Status {
    NotInstalled,
    /// Begun but not finished; `step` is where to go on.
    Incomplete { step: String },
    /// Installed, but something is missing or was changed: nothing runs.
    Broken { problems: Vec<String> },
    Ready {
        installed_at: u64,
        /// AI programs that are not in `tools\` yet. The wall stands without them.
        tools_missing: Vec<String>,
        /// Snapshots of the system drive from before the installation still have the old access lists.
        old_snapshots: Vec<String>,
    },
}

const TOOLS: [(&str, &str); 3] = [
    ("claude", r"claude\claude.exe"),
    ("codex", r"npm\codex\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe"),
    ("agy", r"agy\agy.exe"),
];

pub fn status() -> Result<Status> {
    let _ = bins::settle_now(); // what it could not do is told below
    let Some(st) = State::load()? else { return Ok(Status::NotInstalled) };
    if let Some(step) = st.missing_step() {
        return Ok(Status::Incomplete { step: step.into() });
    }
    let problems = problems(&st);
    if !problems.is_empty() {
        return Ok(Status::Broken { problems });
    }
    Ok(Status::Ready {
        installed_at: st.installed_at,
        tools_missing: TOOLS.iter().filter(|t| !state::tools_dir().join(t.1).is_file()).map(|t| t.0.into()).collect(),
        old_snapshots: old_snapshots(st.installed_at),
    })
}

/// The part of the self-test that looks from outside.
pub fn problems(st: &State) -> Vec<String> {
    let mut out = vec![];
    if !account::exists(USER) {
        out.push(format!("the account {USER} is missing: run install again"));
    }
    for d in [state::bin_dir(), state::home_dir(), state::tmp_root()] {
        if !d.is_dir() {
            out.push(format!("{} is missing: run install again", d.display()));
        }
    }
    if let Err(e) = super::firewall::check(&st.user_sid) {
        out.push(e);
    }
    // The bins are asked for on their own: of every closed drive, also one that was not there before.
    let places: Vec<Place> = st.places.iter().filter(|p| !bins::is_bin(&p.path)).cloned().collect();
    out.extend(drives::problems(&places, &drives::drives(), &drives::system_root(), &st.user_sid));
    out.extend(bins::problems(&bins::roots(st), &st.user_sid, &bins::notes_dir()));
    out
}

fn old_snapshots(installed_at: u64) -> Vec<String> {
    (1..=64)
        .map(|n| format!(r"\\?\GLOBALROOT\Device\HarddiskVolumeShadowCopy{n}\"))
        .filter(|p| {
            let taken = std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok());
            taken.is_some_and(|t| t.as_secs() < installed_at)
        })
        .collect()
}

pub fn canonical(p: &Path) -> Result<PathBuf> {
    let c = std::fs::canonicalize(p).with_context(|| format!("no folder {}", p.display()))?;
    let s = c.to_string_lossy();
    Ok(PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s)))
}

/// The folder Git lives in, from the PATH: `<Git>\cmd\git.exe`.
pub fn find_git() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .find(|d| d.join("git.exe").is_file())
        .and_then(|d| if d.file_name()?.eq_ignore_ascii_case("cmd") { Some(d.parent()?.to_path_buf()) } else { d.parent()?.parent().map(Path::to_path_buf) })
        .filter(|g| g.join("cmd").join("git.exe").is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_without_our_entries() {
        let sbx = "S-1-5-21-1-2-3-4";
        assert_eq!(strip(&format!("D:PAI(D;;DCLC;;;{sbx})(A;OICI;FA;;;SY)"), sbx), "D:PAI(A;OICI;FA;;;SY)");
        assert_eq!(strip("D:(A;OICI;FA;;;SY)", sbx), "D:(A;OICI;FA;;;SY)");
    }

    #[test]
    fn needs_the_administrator_and_the_same_user() {
        let quiet = Progress::to_file(&tempfile::tempdir().unwrap().keep().join("p")).unwrap();
        assert_eq!(work("install", "S-1-5-21-9-9-9-9", &Options::default(), &quiet), 1);
    }
}
