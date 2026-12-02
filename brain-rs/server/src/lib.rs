//! The Noēsis Brain as a program — piece P1 of the Rust port (D-V3-42,
//! `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md`).
//!
//! Step 1: the Mac app's read routes over the Brain's data folder, answering exactly as
//! the Python Brain does (`brain/parity/fixtures/local_http.json`, `sqlite.json`).
//! Chat, the local-AI routes and joining a Grid are later steps; until then a Nous that
//! needs them runs on the Python Brain.

pub mod brain;
pub mod env;
pub mod http;
pub mod schema;
pub mod store;
