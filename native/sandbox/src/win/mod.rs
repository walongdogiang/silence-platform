//! Windows backend.

pub mod account;
pub mod acl;
pub mod admin;
pub mod bins;
pub mod cli;
pub mod drives;
pub mod firewall;
pub mod gate;
pub mod home;
pub mod install;
pub mod job;
pub mod lock;
pub mod loopback;
pub mod names;
pub mod probe;
pub mod proc;
pub mod progress;
pub mod rights;
pub mod selfcheck;
pub mod session;
pub mod sid;
pub mod state;
pub mod station;
pub mod sweep;
pub mod token;
pub mod tree;

#[cfg(test)]
mod tests;
