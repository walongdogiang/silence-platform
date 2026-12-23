//! Runs an AI CLI as the hidden Windows user `silence-sbx`, walled off from the real user (T-280).
//!
//! `win/install.rs` puts the wall up and takes it down, `win/selfcheck.rs` tests it before every
//! run, `win/session.rs` runs things behind it. Decision: docs/adr/0008-own-windows-sandbox.md.

pub mod env;
pub mod owner_only;
pub mod spec;
#[cfg(windows)]
pub mod win;

pub use spec::{Limits, RunOutput, RunSpec, RUNNER_FAILED, RUNNER_PREFIX, WALL_FAILED};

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
