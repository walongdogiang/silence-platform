//! Progress as JSON lines, for a person's terminal and later for Studio. The administrator
//! process writes them to a file, the one that asked for it reads them from there.

use super::tree::Counters;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    /// A step begins.
    Step { step: String },
    /// Inside a long step.
    Walk { place: String, seen: u64, seconds: u64 },
    /// Something the user should know; the work goes on.
    Note { text: String },
    Done { seconds: u64 },
    Failed { text: String },
}

pub struct Progress {
    file: Option<Mutex<std::fs::File>>,
}

impl Progress {
    pub fn to_file(path: &Path) -> Result<Self> {
        Ok(Self { file: Some(Mutex::new(std::fs::OpenOptions::new().append(true).create(true).open(path)?)) })
    }
    pub fn to_terminal() -> Self {
        Self { file: None }
    }
    pub fn say(&self, e: &Event) {
        let line = format!("{}\n", serde_json::to_string(e).unwrap_or_default());
        super::install::log(line.trim_end());
        match &self.file {
            Some(f) => {
                let _ = f.lock().unwrap().write_all(line.as_bytes());
            }
            None => {
                print!("{line}");
                let _ = std::io::stdout().flush();
            }
        }
    }
    pub fn note(&self, text: impl Into<String>) {
        self.say(&Event::Note { text: text.into() });
    }

    /// Run `work`, saying every few seconds how far `count` is.
    pub fn during<T: Send>(&self, place: &Path, count: &Counters, work: impl FnOnce() -> T + Send) -> T {
        let start = Instant::now();
        std::thread::scope(|s| {
            let job = s.spawn(work);
            let mut last = Instant::now();
            while !job.is_finished() {
                std::thread::sleep(Duration::from_millis(20));
                if last.elapsed() > Duration::from_secs(3) {
                    last = Instant::now();
                    self.say(&Event::Walk { place: place.display().to_string(), seen: count.seen.load(Relaxed), seconds: start.elapsed().as_secs() });
                }
            }
            job.join().unwrap_or_else(|p| std::panic::resume_unwind(p))
        })
    }
}

/// The complete lines of `path` after `from`; moves `from` on.
pub fn new_lines(path: &Path, from: &mut usize) -> Vec<String> {
    let Ok(text) = std::fs::read(path) else { return vec![] };
    let fresh = text.get(*from..).unwrap_or_default();
    let Some(end) = fresh.iter().rposition(|b| *b == b'\n') else { return vec![] };
    *from += end + 1;
    String::from_utf8_lossy(&fresh[..end]).lines().map(String::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_complete_new_lines() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("p.jsonl");
        let mut at = 0;
        assert!(new_lines(&p, &mut at).is_empty());
        std::fs::write(&p, "one\ntw").unwrap();
        assert_eq!(new_lines(&p, &mut at), ["one"]);
        std::fs::write(&p, "one\ntwo\n").unwrap();
        assert_eq!(new_lines(&p, &mut at), ["two"]);
        assert!(new_lines(&p, &mut at).is_empty());
    }
}
