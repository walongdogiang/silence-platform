//! Windows backend.

pub mod account;
pub mod acl;
pub mod cli;
pub mod firewall;
pub mod job;
pub mod launch;
pub mod lock;
pub mod loopback;
pub mod names;
pub mod probe;
pub mod proc;
pub mod rights;
pub mod runner;
pub mod session;
pub mod setup;
pub mod sid;
pub mod state;
pub mod station;
pub mod token;

#[cfg(test)]
mod tests;
