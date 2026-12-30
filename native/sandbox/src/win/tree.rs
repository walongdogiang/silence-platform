//! Closes a folder tree to one account, file by file, and opens it again.
//!
//! Not `SetNamedSecurityInfoW`: it says nothing while it works, starts over after an interruption,
//! follows its own rules at junctions, leaves folders with their own access list alone, and
//! recomputes the inherited entries of every file it meets, which nobody can undo. Here each
//! object gets exactly one entry more, and loses exactly that one again.
//!
//! The entry looks inherited where the rest of the list is inherited, so Windows treats it like the
//! real thing. An object with entries of its own gets it in front of them: there an inherited
//! deny would lose. One kind of folder stays as it is: see `private_bin`.

use super::sid::OwnedSid;
use anyhow::{bail, Context, Result};
use std::collections::HashMap;
use std::ffi::c_void;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::{Condvar, Mutex};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{BOOL, HANDLE};
use windows::Win32::Security::{
    GetKernelObjectSecurity, GetLengthSid, GetSecurityDescriptorControl, GetSecurityDescriptorDacl, GetSecurityDescriptorOwner,
    InitializeSecurityDescriptor, SetKernelObjectSecurity, SetSecurityDescriptorControl, SetSecurityDescriptorDacl, ACL, DACL_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_DESCRIPTOR, SECURITY_DESCRIPTOR_CONTROL, SE_DACL_AUTO_INHERITED,
    SE_DACL_AUTO_INHERIT_REQ, SE_DACL_PROTECTED,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_DELETE_ON_CLOSE, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};

/// No reading, no writing, no running. Attributes and `SYNCHRONIZE` stay: programs ask for the
/// attributes of parent folders, and no file opens at all without `SYNCHRONIZE`.
pub const CLOSED: u32 = 0x001F_01FF & !(0x80 | 0x0010_0000);
/// Create, write, delete, change the access list or the owner. Reading needs none of these.
pub const NO_WRITE: u32 = 0x000D_0156;

const OI_CI: u8 = 0x3;
const INHERIT_ONLY: u8 = 0x8;
const INHERITED: u8 = 0x10;
const DELETE: u32 = 0x0001_0000;
const REPARSE: u32 = 0x400;
const DIRECTORY: u32 = 0x10;

/// How an entry sits on one object.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, serde::Deserialize)]
pub struct Entry {
    pub mask: u32,
    pub flags: u8,
}
/// For a folder: it and everything made in it later.
pub const fn tree(mask: u32) -> Entry {
    Entry { mask, flags: OI_CI }
}
/// Only what is made in the folder later, not the folder.
pub const fn below(mask: u32) -> Entry {
    Entry { mask, flags: OI_CI | INHERIT_ONLY }
}
/// Only the object itself.
pub const fn here(mask: u32) -> Entry {
    Entry { mask, flags: 0 }
}

// ---- access lists as bytes ----

pub(crate) fn sid_bytes(sid: &str) -> Result<Vec<u8>> {
    let owned = OwnedSid::parse(sid)?;
    unsafe {
        let len = GetLengthSid(owned.psid()) as usize;
        Ok(std::slice::from_raw_parts(owned.psid().0 as *const u8, len).to_vec())
    }
}

/// The entries of an ACL: header bytes left out.
fn entries(acl: &[u8]) -> Vec<&[u8]> {
    let count = u16::from_le_bytes([acl[4], acl[5]]) as usize;
    let mut out = Vec::with_capacity(count);
    let mut at = 8;
    for _ in 0..count {
        if at + 4 > acl.len() {
            break;
        }
        let size = u16::from_le_bytes([acl[at + 2], acl[at + 3]]) as usize;
        if size < 4 || at + size > acl.len() {
            break;
        }
        out.push(&acl[at..at + size]);
        at += size;
    }
    out
}

fn build(revision: u8, list: &[&[u8]]) -> Vec<u8> {
    let size = 8 + list.iter().map(|e| e.len()).sum::<usize>();
    let mut out = vec![revision, 0];
    out.extend((size as u16).to_le_bytes());
    out.extend((list.len() as u16).to_le_bytes());
    out.extend([0, 0]);
    for e in list {
        out.extend(*e);
    }
    out
}

/// A plain allow or deny entry for `sid`.
fn is_for(e: &[u8], sid: &[u8]) -> bool {
    e[0] <= 1 && e.len() >= 8 + sid.len() && &e[8..8 + sid.len()] == sid
}

fn deny(sid: &[u8], mask: u32, flags: u8) -> Vec<u8> {
    let mut e = vec![1, flags];
    e.extend(((8 + sid.len()) as u16).to_le_bytes());
    e.extend(mask.to_le_bytes());
    e.extend(sid);
    e
}

/// `acl` without any entry for `sid`.
fn without(acl: &[u8], sid: &[u8]) -> Vec<u8> {
    build(acl[0], &entries(acl).into_iter().filter(|e| !is_for(e, sid)).collect::<Vec<_>>())
}

/// `acl` with exactly `want` for `sid`, in front of what it has to win against.
fn with(acl: &[u8], sid: &[u8], want: &[Entry], own: bool) -> Vec<u8> {
    let base = without(acl, sid);
    let mut list = entries(&base);
    let at = if own { 0 } else { list.iter().position(|e| e[1] & INHERITED != 0).unwrap_or(list.len()) };
    let new: Vec<Vec<u8>> = want.iter().map(|w| deny(sid, w.mask, if own { w.flags } else { w.flags | INHERITED })).collect();
    list.splice(at..at, new.iter().map(|e| e.as_slice()));
    build(acl[0], &list)
}

fn has_own_allow(acl: &[u8]) -> bool {
    entries(acl).iter().any(|e| e[0] != 1 && e[1] & INHERITED == 0)
}

/// A user's own part of the Recycle Bin (`$RECYCLE.BIN\<SID>`) that lets in only that user, SYSTEM
/// and administrators. With any other entry on it Windows calls the bin of the whole drive
/// corrupted and offers to empty it. The sandbox user stays out without our entry. What is inside
/// does get it: a deleted file keeps its own list, which may let everybody in.
fn private_bin(path: &Path, now: &Access, acl: &[u8], sid: &[u8]) -> bool {
    let in_bin = path.parent().and_then(Path::file_name).is_some_and(|n| n.eq_ignore_ascii_case("$RECYCLE.BIN"));
    if !in_bin || now.control & SE_DACL_PROTECTED.0 == 0 {
        return false;
    }
    let Some(Ok(user)) = path.file_name().and_then(|n| n.to_str()).map(sid_bytes) else { return false };
    let (Ok(system), Ok(admins)) = (sid_bytes(super::sid::SYSTEM), sid_bytes(super::sid::ADMINISTRATORS)) else { return false };
    let trusted = |who: &[u8]| who != sid && [&user, &system, &admins].iter().any(|t| t.as_slice() == who);
    let list = entries(acl);
    // The owner can change the list, whatever it says.
    trusted(&now.owner) && !list.is_empty() && list.iter().all(|e| e[0] == 0 && e.len() > 8 && trusted(&e[8..]))
}

// ---- one object ----

struct Object(super::proc::Handle);

/// Self-relative descriptor with the DACL, or `None` when the object has no DACL at all.
struct Access {
    acl: Option<Vec<u8>>,
    control: u16,
    /// SID bytes; empty when there is none.
    owner: Vec<u8>,
}

fn verbatim(path: &Path) -> Vec<u16> {
    let raw: Vec<u16> = path.as_os_str().encode_wide().map(|c| if c == 47 { 92 } else { c }).collect(); // verbatim paths know only `\\`
    let prefix: &[u16] = &[92, 92]; // `\\`: verbatim, device or share
    let mut out: Vec<u16> = if raw.starts_with(prefix) { vec![] } else { r"\\?\".encode_utf16().collect() };
    out.extend(raw);
    out.push(0);
    out
}

impl Object {
    /// Opens a link itself, never what it points to.
    fn open(path: &Path, change: bool) -> windows::core::Result<Self> {
        Self::open_as(path, 0x0002_0000 | if change { 0x0004_0000 } else { 0 }, FILE_FLAGS_AND_ATTRIBUTES(0))
    }

    fn open_as(path: &Path, rights: u32, more: FILE_FLAGS_AND_ATTRIBUTES) -> windows::core::Result<Self> {
        let w = verbatim(path);
        let h = unsafe {
            CreateFileW(
                PCWSTR(w.as_ptr()),
                rights,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT | more,
                HANDLE::default(),
            )?
        };
        Ok(Self(super::proc::Handle(h)))
    }

    fn read(&self) -> windows::core::Result<Access> {
        unsafe {
            let mut buf = vec![0u64; 128];
            let mut need = 0u32;
            let what = (OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION).0;
            let bytes = (buf.len() * 8) as u32;
            let mut rc = GetKernelObjectSecurity(self.0 .0, what, PSECURITY_DESCRIPTOR(buf.as_mut_ptr() as *mut c_void), bytes, &mut need);
            if rc.is_err() && need > bytes {
                buf = vec![0u64; (need as usize).div_ceil(8)];
                rc = GetKernelObjectSecurity(self.0 .0, what, PSECURITY_DESCRIPTOR(buf.as_mut_ptr() as *mut c_void), need, &mut need);
            }
            rc?;
            let sd = PSECURITY_DESCRIPTOR(buf.as_mut_ptr() as *mut c_void);
            let (mut control, mut rev) = (0u16, 0u32);
            GetSecurityDescriptorControl(sd, &mut control, &mut rev)?;
            let (mut present, mut defaulted) = (BOOL(0), BOOL(0));
            let mut acl: *mut ACL = std::ptr::null_mut();
            GetSecurityDescriptorDacl(sd, &mut present, &mut acl, &mut defaulted)?;
            let acl = (present.as_bool() && !acl.is_null()).then(|| std::slice::from_raw_parts(acl as *const u8, (*acl).AclSize as usize).to_vec());
            let mut who = PSID::default();
            GetSecurityDescriptorOwner(sd, &mut who, &mut defaulted)?;
            let owner = if who.is_invalid() { vec![] } else { std::slice::from_raw_parts(who.0 as *const u8, GetLengthSid(who) as usize).to_vec() };
            Ok(Access { acl, control, owner })
        }
    }

    /// Writes the list as given; Windows neither merges nor passes it on.
    fn write(&self, acl: &[u8], control: u16) -> windows::core::Result<()> {
        let mut aligned = vec![0u32; acl.len().div_ceil(4)];
        unsafe {
            std::ptr::copy_nonoverlapping(acl.as_ptr(), aligned.as_mut_ptr() as *mut u8, acl.len());
            let mut sd = SECURITY_DESCRIPTOR::default();
            let p = PSECURITY_DESCRIPTOR(&mut sd as *mut _ as *mut c_void);
            InitializeSecurityDescriptor(p, 1)?;
            SetSecurityDescriptorDacl(p, true, Some(aligned.as_ptr() as *const ACL), false)?;
            let keep = SE_DACL_AUTO_INHERITED | SE_DACL_PROTECTED;
            let mut bits = SECURITY_DESCRIPTOR_CONTROL(control & keep.0);
            if bits.contains(SE_DACL_AUTO_INHERITED) {
                bits |= SE_DACL_AUTO_INHERIT_REQ; // without it Windows drops the "inherited" mark of the list
            }
            SetSecurityDescriptorControl(p, keep | SE_DACL_AUTO_INHERIT_REQ, bits)?;
            SetKernelObjectSecurity(self.0 .0, DACL_SECURITY_INFORMATION, p)
        }
    }
}

/// An empty list lets nobody in, no list lets everybody in: spelled out so an entry can go in front.
fn everybody() -> Vec<u8> {
    let sid = [1u8, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]; // S-1-1-0
    let mut e = vec![0u8, 0];
    e.extend((8 + sid.len() as u16).to_le_bytes());
    e.extend(0x001F_01FFu32.to_le_bytes());
    e.extend(sid);
    build(2, &[&e])
}

/// Exactly these entries of its own for `sid` on one object; an empty list takes them off.
pub fn put(path: &Path, sid: &str, want: &[Entry]) -> Result<()> {
    let sid = sid_bytes(sid)?;
    let o = Object::open(path, true).with_context(|| format!("open {}", path.display()))?;
    let now = o.read().with_context(|| format!("read access of {}", path.display()))?;
    let acl = now.acl.unwrap_or_else(everybody);
    let new = if want.is_empty() { without(&acl, &sid) } else { with(&acl, &sid, want, true) };
    if new != acl {
        o.write(&new, now.control).with_context(|| format!("change access of {}", path.display()))?;
    }
    Ok(())
}

/// Full rights for this account on something it owns, whatever the list said. Not for links.
/// Through the named call: it needs no more than the owner's own right to change the list, while
/// opening a file asks for `SYNCHRONIZE` too, which the list may refuse.
pub fn own(path: &Path) -> Result<()> {
    use super::acl::{replace_protected, Entry, Inherit, Mode, FULL};
    let me = crate::owner_only::current_user_sid()?;
    replace_protected(path, &[Entry { sid: &me, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree }])
}

/// Delete what is directly in `folder` and belongs to `sid`, with all it holds. An owner can always let
/// itself in again, so a deny entry would not do. Needs the backup and restore privileges against a
/// list that keeps everybody out. A folder that still holds something cannot be deleted, so whatever
/// is overlooked makes this fail and is never passed over in silence. With something of anybody else
/// in it nothing is deleted: that may be the user's.
pub fn erase_of(folder: &Path, sid: &str) -> Result<Vec<PathBuf>> {
    let sid = sid_bytes(sid)?;
    let mut made = vec![];
    for item in std::fs::read_dir(plain(folder)).with_context(|| format!("look into {}", folder.display()))? {
        let path = folder.join(item.with_context(|| format!("look into {}", folder.display()))?.file_name());
        if owner(&path)?.is_some_and(|o| o == sid) {
            all_of(&path, &sid)?;
            made.push(path);
        }
    }
    for path in &made {
        erase(path).with_context(|| format!("delete {}, which the sandbox made", path.display()))?;
    }
    Ok(made)
}

/// `None`: deleted since.
fn owner(path: &Path) -> Result<Option<Vec<u8>>> {
    match Object::open(path, false).and_then(|o| o.read()) {
        Err(e) if gone(&e) => Ok(None),
        now => Ok(Some(now.with_context(|| format!("whose is {}", path.display()))?.owner)),
    }
}

/// A folder, not a link to one.
fn real_folder(name: &Path) -> std::io::Result<bool> {
    Ok(name.symlink_metadata()?.file_attributes() & (DIRECTORY | REPARSE) == DIRECTORY)
}

fn all_of(path: &Path, sid: &[u8]) -> Result<()> {
    let mut todo = vec![path.to_path_buf()];
    while let Some(path) = todo.pop() {
        if owner(&path)?.is_some_and(|o| o != sid) {
            bail!("{} is in a folder that the sandbox made, but is not the sandbox's: move it away, then install again", path.display());
        }
        if real_folder(&plain(&path)).with_context(|| format!("look at {}", path.display()))? {
            for item in std::fs::read_dir(plain(&path)).with_context(|| format!("look into {}", path.display()))? {
                todo.push(path.join(item?.file_name()));
            }
        }
    }
    Ok(())
}

/// Links are deleted themselves, never what they point to. Down and up again with one path and no
/// recursion: whoever made the tree chose how deep it is.
fn erase(path: &Path) -> Result<()> {
    let mut at = path.to_path_buf();
    loop {
        let mut below = None;
        if real_folder(&plain(&at))? {
            for item in std::fs::read_dir(plain(&at))? {
                let child = at.join(item?.file_name());
                if real_folder(&plain(&child))? {
                    below = Some(child);
                    break;
                }
                erase_one(&child)?;
            }
        }
        if let Some(child) = below {
            at = child;
            continue;
        }
        erase_one(&at)?;
        if at == path {
            return Ok(());
        }
        at.pop();
    }
}

fn erase_one(path: &Path) -> Result<()> {
    let name = plain(path);
    let mut may = name.symlink_metadata()?.permissions();
    if may.readonly() {
        #[allow(clippy::permissions_set_readonly_false)] // Windows: only takes the mark off
        may.set_readonly(false);
        let _ = std::fs::set_permissions(&name, may);
    }
    drop(Object::open_as(path, DELETE, FILE_FLAG_DELETE_ON_CLOSE)?);
    match name.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => bail!("{} is still there", path.display()),
    }
}

/// Every deny entry for `sid` on one object, whatever put it there.
pub fn denied(path: &Path, sid: &str) -> Result<Vec<Entry>> {
    let sid = sid_bytes(sid)?;
    let now = Object::open(path, false).and_then(|o| o.read()).with_context(|| format!("read access of {}", path.display()))?;
    let acl = now.acl.unwrap_or_default();
    if acl.is_empty() {
        return Ok(vec![]);
    }
    Ok(entries(&acl)
        .into_iter()
        .filter(|e| e[0] == 1 && is_for(e, &sid))
        .map(|e| Entry { mask: u32::from_le_bytes([e[4], e[5], e[6], e[7]]), flags: e[1] & !INHERITED })
        .collect())
}

// ---- the walk ----

#[derive(Default)]
pub struct Counters {
    pub seen: AtomicU64,
    pub changed: AtomicU64,
    pub failed: AtomicU64,
    pub stop: AtomicBool,
}

/// What every object's list was, without our entry: to prove that opening gives it back.
#[derive(Default)]
pub struct Memory(Mutex<HashMap<u64, u64>>);

impl Memory {
    fn key(path: &Path) -> u64 {
        let mut h = DefaultHasher::new();
        path.hash(&mut h);
        h.finish()
    }
    fn value(acl: Option<&[u8]>, control: u16) -> u64 {
        let mut h = DefaultHasher::new();
        (acl, control & (SE_DACL_AUTO_INHERITED | SE_DACL_PROTECTED).0).hash(&mut h);
        h.finish()
    }
    fn remember(&self, path: &Path, acl: Option<&[u8]>, control: u16) {
        self.0.lock().unwrap().insert(Self::key(path), Self::value(acl, control));
    }
    fn same(&self, path: &Path, acl: Option<&[u8]>, control: u16) -> bool {
        self.0.lock().unwrap().get(&Self::key(path)).is_none_or(|v| *v == Self::value(acl, control))
    }
}

pub enum Work<'a> {
    Close { mask: u32, memory: Option<&'a Memory> },
    Open { memory: Option<&'a Memory> },
}

#[derive(Debug, Default)]
pub struct Report {
    pub seen: u64,
    pub changed: u64,
    /// Could not be read or changed.
    pub failed: Vec<PathBuf>,
    /// pagefile.sys and the like: Windows lets nobody open them while it runs, so nobody reads them.
    pub held: Vec<PathBuf>,
    /// Opened again, but not as it was before (only with a `Memory`).
    pub different: Vec<PathBuf>,
    pub stopped: bool,
}

struct Queue {
    folders: Vec<PathBuf>,
    busy: usize,
}

const SAMPLES: usize = 200;

/// Do `work` on `root` and everything below. `skip`: folders left out, with all they hold.
/// Links get the entry themselves; where they point to is never touched.
pub fn walk(root: &Path, skip: &[PathBuf], sid: &str, work: &Work, count: &Counters, threads: usize) -> Result<Report> {
    let sid = sid_bytes(sid)?;
    let skip: Vec<String> = skip.iter().map(|p| p.to_string_lossy().to_lowercase()).collect();
    let skipped = |p: &Path| !skip.is_empty() && skip.contains(&p.to_string_lossy().to_lowercase());
    let queue = Mutex::new(Queue { folders: vec![root.to_path_buf()], busy: 0 });
    let more = Condvar::new();
    let lists = Mutex::new(Report::default());
    let bad = |path: &Path, different: bool| {
        let mut l = lists.lock().unwrap();
        let list = if different { &mut l.different } else { &mut l.failed };
        if list.len() < SAMPLES {
            list.push(path.to_path_buf());
        }
    };
    let one = |path: &Path, dir: bool| {
        count.seen.fetch_add(1, Relaxed);
        match object(path, dir, path == root, &sid, work) {
            Ok(Did::Nothing) => {}
            Ok(Did::Changed) => {
                count.changed.fetch_add(1, Relaxed);
            }
            Ok(Did::Different) => bad(path, true),
            Err(e) if gone(&e) => {}
            Err(e) if held(&e) => lists.lock().unwrap().held.push(path.to_path_buf()),
            Err(_) => {
                count.failed.fetch_add(1, Relaxed);
                bad(path, false);
            }
        }
    };
    std::fs::symlink_metadata(root).with_context(|| format!("no folder {}", root.display()))?;
    std::thread::scope(|s| {
        for _ in 0..threads.max(1) {
            s.spawn(|| loop {
                let dir = {
                    let mut q = queue.lock().unwrap();
                    loop {
                        if count.stop.load(Relaxed) {
                            more.notify_all();
                            return;
                        }
                        if let Some(d) = q.folders.pop() {
                            q.busy += 1;
                            break d;
                        }
                        if q.busy == 0 {
                            more.notify_all();
                            return;
                        }
                        q = more.wait(q).unwrap();
                    }
                };
                one(&dir, true); // before looking inside: what is made there from now on inherits it
                let mut found = vec![];
                match std::fs::read_dir(plain(&dir)) {
                    Ok(list) => {
                        for item in list {
                            if count.stop.load(Relaxed) {
                                break;
                            }
                            let Ok(item) = item else { continue };
                            let path = dir.join(item.file_name());
                            let attributes = item.metadata().map(|m| m.file_attributes()).unwrap_or(0);
                            let folder = attributes & DIRECTORY != 0;
                            if folder && skipped(&path) {
                                continue;
                            }
                            if folder && attributes & REPARSE == 0 {
                                found.push(path);
                            } else {
                                one(&path, folder);
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => {
                        count.failed.fetch_add(1, Relaxed);
                        bad(&dir, false);
                    }
                }
                let mut q = queue.lock().unwrap();
                q.folders.extend(found);
                q.busy -= 1;
                drop(q);
                more.notify_all();
            });
        }
    });
    let mut report = lists.into_inner().unwrap();
    report.seen = count.seen.load(Relaxed);
    report.changed = count.changed.load(Relaxed);
    report.stopped = count.stop.load(Relaxed);
    Ok(report)
}

/// Long paths need the verbatim form, and odd names (`a.`, half a surrogate pair) mean something else
/// or nothing without it.
fn plain(p: &Path) -> PathBuf {
    let w = verbatim(p);
    std::ffi::OsString::from_wide(&w[..w.len() - 1]).into()
}

/// Changing an access list needs no share of the data, so only a file Windows keeps for itself says this.
pub fn held(e: &windows::core::Error) -> bool {
    e.code() == windows::Win32::Foundation::ERROR_SHARING_VIOLATION.to_hresult()
}

fn gone(e: &windows::core::Error) -> bool {
    [2u32, 3].iter().any(|c| e.code() == windows::Win32::Foundation::WIN32_ERROR(*c).to_hresult())
}

enum Did {
    Nothing,
    Changed,
    Different,
}

/// `top`: where the walk starts. Its parent has no such entry, so it must be the folder's own.
fn object(path: &Path, dir: bool, top: bool, sid: &[u8], work: &Work) -> windows::core::Result<Did> {
    let o = Object::open(path, true)?;
    let now = o.read()?;
    let old = now.acl.clone().unwrap_or_else(everybody);
    match work {
        Work::Close { mask, memory } => {
            if let Some(m) = memory {
                m.remember(path, Some(&without(&old, sid)), now.control);
            }
            let bare = without(&old, sid);
            let new = if dir && private_bin(path, &now, &bare, sid) {
                bare // also takes off what an earlier version put there
            } else {
                let own = top || now.acl.is_none() || now.control & SE_DACL_PROTECTED.0 != 0 || has_own_allow(&old);
                with(&old, sid, &[if dir { tree(*mask) } else { here(*mask) }], own)
            };
            if new == old {
                return Ok(Did::Nothing);
            }
            o.write(&new, now.control)?;
            Ok(Did::Changed)
        }
        Work::Open { memory } => {
            let new = without(&old, sid);
            let changed = new != old;
            if changed {
                o.write(&new, now.control)?;
            }
            if let Some(m) = memory {
                let after = o.read()?;
                if !m.same(path, Some(&after.acl.unwrap_or_else(everybody)), after.control) {
                    return Ok(Did::Different);
                }
            }
            Ok(if changed { Did::Changed } else { Did::Nothing })
        }
    }
}

/// The access list as Windows writes it, for the record and for tests.
pub fn sddl(path: &Path) -> Result<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Authorization::{ConvertSecurityDescriptorToStringSecurityDescriptorW, SDDL_REVISION_1};
    let o = Object::open(path, false).with_context(|| format!("open {}", path.display()))?;
    unsafe {
        let mut need = 0u32;
        let _ = GetKernelObjectSecurity(o.0 .0, DACL_SECURITY_INFORMATION.0, PSECURITY_DESCRIPTOR::default(), 0, &mut need);
        if need == 0 {
            bail!("no access list on {}", path.display());
        }
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let sd = PSECURITY_DESCRIPTOR(buf.as_mut_ptr() as *mut c_void);
        GetKernelObjectSecurity(o.0 .0, DACL_SECURITY_INFORMATION.0, sd, need, &mut need)?;
        let mut text = PWSTR::null();
        ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, DACL_SECURITY_INFORMATION, &mut text, None)?;
        let out = text.to_string()?;
        let _ = LocalFree(HLOCAL(text.0 as *mut c_void));
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win::acl::{self, Entry as Ace, Inherit, Mode, FULL, READ_EXECUTE};
    use std::process::Command;

    /// Nobody's account: the entries stay harmless on the machine running the tests.
    const WHO: &str = "S-1-5-21-1-2-3-4242";

    fn sample() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        std::fs::create_dir_all(r.join("a/b/c")).unwrap();
        std::fs::write(r.join("a/one.txt"), "1").unwrap();
        std::fs::write(r.join("a/b/c/two.txt"), "2").unwrap();
        // A folder with its own list that lets Users in, and a file with an entry of its own.
        std::fs::create_dir_all(r.join("own")).unwrap();
        std::fs::write(r.join("own/three.txt"), "3").unwrap();
        let me = crate::owner_only::current_user_sid().unwrap();
        acl::replace_protected(
            &r.join("own"),
            &[
                Ace { sid: &me, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree },
                Ace { sid: crate::win::sid::USERS, mode: Mode::Grant, mask: READ_EXECUTE, inherit: Inherit::Tree },
            ],
        )
        .unwrap();
        acl::apply(&r.join("a/one.txt"), &[Ace { sid: crate::win::sid::USERS, mode: Mode::Grant, mask: READ_EXECUTE, inherit: Inherit::None }]).unwrap();
        t
    }

    fn all(root: &Path) -> Vec<(PathBuf, String)> {
        let mut out = vec![];
        let mut todo = vec![root.to_path_buf()];
        while let Some(d) = todo.pop() {
            out.push((d.clone(), sddl(&d).unwrap()));
            for i in std::fs::read_dir(&d).unwrap() {
                let i = i.unwrap();
                if i.file_type().unwrap().is_dir() {
                    todo.push(i.path());
                } else {
                    out.push((i.path(), sddl(&i.path()).unwrap()));
                }
            }
        }
        out.sort();
        out
    }

    fn close(root: &Path, skip: &[PathBuf], c: &Counters) -> Report {
        walk(root, skip, WHO, &Work::Close { mask: CLOSED, memory: None }, c, 3).unwrap()
    }

    #[test]
    fn closing_marks_everything_and_opening_gives_every_list_back() {
        let t = sample();
        let before = all(t.path());
        let memory = Memory::default();
        let r = walk(t.path(), &[], WHO, &Work::Close { mask: CLOSED, memory: Some(&memory) }, &Counters::default(), 3).unwrap();
        assert_eq!((r.failed.len(), r.changed as usize), (0, before.len()));
        for (p, text) in all(t.path()) {
            assert!(text.contains(WHO), "{} {text}", p.display());
            let first = text.split('(').nth(1).unwrap();
            // Wins: either the first entry of all, or in front of the inherited ones.
            assert!(first.starts_with("D;") || !text.split(WHO).next().unwrap().contains("ID;FA"), "{} {text}", p.display());
        }
        let again = close(t.path(), &[], &Counters::default());
        assert_eq!(again.changed, 0, "a second run has nothing to do");
        let r = walk(t.path(), &[], WHO, &Work::Open { memory: Some(&memory) }, &Counters::default(), 3).unwrap();
        assert_eq!((r.failed.len(), r.different.len()), (0, 0));
        assert_eq!(all(t.path()), before);
    }

    #[test]
    fn a_new_file_in_a_closed_folder_is_closed_too() {
        let t = sample();
        close(t.path(), &[], &Counters::default());
        for d in ["a/b", "own"] {
            let f = t.path().join(d).join("new.txt");
            std::fs::write(&f, "x").unwrap();
            assert_eq!(denied(&f, WHO).unwrap().first().map(|e| e.mask), Some(CLOSED), "{d}");
        }
    }

    #[test]
    fn an_interrupted_run_is_finished_by_the_next() {
        let t = sample();
        let c = Counters::default();
        c.stop.store(true, Relaxed);
        assert!(close(t.path(), &[], &c).stopped);
        put(t.path(), WHO, &[tree(CLOSED)]).unwrap(); // the root done, nothing below
        let r = close(t.path(), &[], &Counters::default());
        assert!(!r.stopped && r.changed > 0);
        assert!(all(t.path()).iter().all(|(_, s)| s.contains(WHO)));
    }

    #[test]
    fn a_file_another_program_keeps_open_is_closed_all_the_same() {
        use std::os::windows::fs::OpenOptionsExt;
        let t = sample();
        let f = t.path().join("a").join("one.txt");
        let _alone = std::fs::OpenOptions::new().read(true).write(true).share_mode(0).open(&f).unwrap();
        let r = close(t.path(), &[], &Counters::default());
        assert!(r.failed.is_empty() && r.held.is_empty(), "{r:?}");
        assert_eq!(denied(&f, WHO).unwrap().len(), 1);
    }

    #[test]
    fn links_are_not_followed_and_skipped_folders_stay() {
        let (t, outside) = (sample(), sample());
        let link = t.path().join("link");
        assert!(Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(&link).arg(outside.path()).output().unwrap().status.success());
        let before = all(outside.path());
        let skip = t.path().join("a").join("b");
        close(t.path(), std::slice::from_ref(&skip), &Counters::default());
        assert_eq!(all(outside.path()), before);
        assert!(denied(&skip, WHO).unwrap().is_empty());
        assert_eq!(denied(&link, WHO).unwrap().len(), 1);
        std::fs::remove_dir(&link).unwrap();
    }

    /// Names that a program sees as another one, or as none.
    fn odd(at: &Path) -> Vec<PathBuf> {
        let half = std::ffi::OsString::from_wide(&[0xD800]);
        ["a.", "b ", "nul"].into_iter().map(|n| at.join(n)).chain([at.join(half)]).collect()
    }

    #[test]
    fn what_an_account_made_in_a_folder_goes_whatever_it_is_called() {
        let t = tempfile::tempdir().unwrap();
        let (bin, away) = (t.path().join("bin"), t.path().join("away"));
        std::fs::create_dir_all(&away).unwrap();
        std::fs::write(away.join("kept.txt"), "x").unwrap();
        let made = odd(&bin.join("x")).into_iter().chain(odd(&bin)).collect::<Vec<_>>();
        for d in &made {
            std::fs::create_dir_all(plain(&d.join("deep"))).unwrap();
            let f = plain(&d.join("deep").join("f."));
            std::fs::write(&f, "x").unwrap();
            let mut p = f.metadata().unwrap().permissions();
            p.set_readonly(true);
            std::fs::set_permissions(&f, p).unwrap();
        }
        std::fs::write(bin.join("a"), "a file with the name the folder seems to have").unwrap();
        assert!(Command::new("cmd").args(["/d", "/c", "mklink", "/J"]).arg(bin.join("link")).arg(&away).output().unwrap().status.success());
        // CI runs elevated: there the administrators own what the test makes.
        let me = sid_text(&owner(&bin.join("a")).unwrap().unwrap());

        assert!(erase_of(&bin, WHO).unwrap().is_empty(), "nothing of this account");
        assert_eq!(std::fs::read_dir(&bin).unwrap().count(), 7);
        assert_eq!(erase_of(&bin, &me).unwrap().len(), 7);
        assert_eq!(std::fs::read_dir(&bin).unwrap().count(), 0);
        assert!(away.join("kept.txt").exists(), "links are not followed");
    }

    #[test]
    fn a_very_deep_tree_goes_too() {
        let t = tempfile::tempdir().unwrap();
        let mut at = t.path().join("p");
        std::fs::create_dir(&at).unwrap();
        for _ in 0..1500 {
            at.push("a");
            std::fs::create_dir(plain(&at)).unwrap();
        }
        let me = sid_text(&owner(&at).unwrap().unwrap());
        assert_eq!(erase_of(t.path(), &me).unwrap(), [t.path().join("p")]);
        assert_eq!(std::fs::read_dir(t.path()).unwrap().count(), 0);
    }

    #[test]
    fn with_something_of_another_account_in_it_nothing_goes() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join("p").join("deep")).unwrap();
        // Everything here has one owner, so ask as if the folder were WHO's.
        let e = all_of(&t.path().join("p"), &sid_bytes(WHO).unwrap()).unwrap_err().to_string();
        assert!(e.contains("is not the sandbox's: move it away"), "{e}");
        assert!(t.path().join("p").join("deep").exists());
    }

    #[test]
    fn closing_reaches_below_oddly_named_folders() {
        let t = tempfile::tempdir().unwrap();
        for d in odd(t.path()) {
            std::fs::create_dir_all(plain(&d.join("deep"))).unwrap();
        }
        assert!(close(t.path(), &[], &Counters::default()).failed.is_empty());
        for d in odd(t.path()) {
            assert_eq!(denied(&d.join("deep"), WHO).unwrap().len(), 1, "{}", d.display());
            erase(&d).unwrap();
        }
    }

    fn sid_text(sid: &[u8]) -> String {
        let id = sid[2..8].iter().fold(0u64, |n, b| n << 8 | u64::from(*b));
        sid[8..].chunks(4).fold(format!("S-{}-{id}", sid[0]), |s, c| format!("{s}-{}", u32::from_le_bytes(c.try_into().unwrap())))
    }

    #[test]
    fn a_users_own_part_of_the_recycle_bin_keeps_its_list() {
        use crate::win::sid::{ADMINISTRATORS, SYSTEM, USERS};
        let t = tempfile::tempdir().unwrap();
        let bin = t.path().join("$Recycle.Bin");
        let me = crate::owner_only::current_user_sid().unwrap();
        // As Windows makes it: the user, SYSTEM, administrators; nothing inherited.
        let part = |name: &str, more: &[&str]| {
            let d = bin.join(name);
            std::fs::create_dir_all(&d).unwrap();
            let who = [me.as_str(), SYSTEM, ADMINISTRATORS].into_iter().chain(more.iter().copied());
            acl::replace_protected(&d, &who.map(|sid| Ace { sid, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree }).collect::<Vec<_>>()).unwrap();
            d
        };
        let mine = part(&me, &[]);
        std::fs::write(mine.join("$I1.txt"), "x").unwrap();
        // Deleted before the installation, with a list that lets every account in.
        let deleted = part(&format!("{me}\\$R1"), &[USERS]);
        let not_kept = [
            part("S-1-5-21-1-2-3-77", &[]), // lets in somebody (me) it is not named after
            part("S-1-5-21-1-2-3-78", &[USERS]),
            part(WHO, &[]), // the sandbox user's own
            part("other", &[]),
        ];
        let open = t.path().join(&me); // the right name and list, but not in a bin
        std::fs::create_dir_all(&open).unwrap();
        acl::replace_protected(&open, &[Ace { sid: &me, mode: Mode::Grant, mask: FULL, inherit: Inherit::Tree }]).unwrap();
        let before = all(t.path());

        for round in ["first", "after an earlier version"] {
            let r = close(t.path(), &[], &Counters::default());
            assert!(r.failed.is_empty(), "{round}: {r:?}");
            assert!(denied(&mine, WHO).unwrap().is_empty(), "{round}: Windows would call the bin corrupted");
            assert_eq!(sddl(&mine).unwrap(), before.iter().find(|b| b.0 == mine).unwrap().1, "{round}");
            for p in [&bin, &mine.join("$I1.txt"), &deleted, &open].into_iter().chain(&not_kept) {
                assert_eq!(denied(p, WHO).unwrap().first().map(|e| e.mask), Some(CLOSED), "{round}: {}", p.display());
            }
            assert_eq!(close(t.path(), &[], &Counters::default()).changed, 0, "{round}: a second run has nothing to do");
            put(&mine, WHO, &[tree(CLOSED)]).unwrap();
        }
        walk(t.path(), &[], WHO, &Work::Open { memory: None }, &Counters::default(), 3).unwrap();
        assert_eq!(all(t.path()), before);
    }

    #[test]
    fn masks_leave_what_programs_need() {
        assert_eq!(CLOSED & 0x0010_0080, 0);
        assert_eq!(NO_WRITE & 0x0012_00A9, 0, "reading and running stay possible");
        assert_eq!(CLOSED | 0x0010_0080, 0x001F_01FF);
    }
}
