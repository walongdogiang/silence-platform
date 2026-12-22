//! Runs an AI CLI as the hidden Windows user `silence-sbx`, walled off from the real user (T-280).
//!
//! Trial version (T-280.1): enough to learn whether Claude, Codex and agy work behind the wall.
//! The account, token, firewall and proxy code comes from the Rust engine removed in T-035
//! (`git show c8cba37^:crates/sandbox`); the long-lived session, the private window station and
//! the locked runner are new.

pub mod env;
pub mod owner_only;
pub mod spec;
#[cfg(windows)]
pub mod win;

pub use spec::{Limits, RunOutput, RunSpec, SandboxStatus, RUNNER_FAILED, RUNNER_PREFIX};

/// The whole command line; returns the exit code.
pub fn cli(args: &[String]) -> i32 {
    #[cfg(windows)]
    {
        win::cli::main(args)
    }
    #[cfg(not(windows))]
    {
        let _ = args;
        eprintln!("silence-sandbox: Windows only for now");
        1
    }
}
