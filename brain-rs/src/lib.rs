//! Noēsis Brain — Rust port (D-V3-42).
//!
//! Ported so far: the deterministic faculties frozen by `brain/parity/fixtures/`.
//! A module is correct when `cargo test` replays its fixture exactly. The Python Brain
//! stays the live one until cut-over (R5).

pub mod activity_weighting;
pub mod agents;
pub mod aisthesis;
pub mod ananke;
pub mod bios;
pub mod board;
pub mod body;
pub mod chronos;
pub mod compact;
pub mod config;
pub mod config_edit;
pub mod economic_logic;
pub mod ffi;
pub mod enroll;
pub mod hashing;
pub mod hooks;
#[cfg(feature = "pq")]
pub mod hybrid;
pub mod identity;
pub mod isotime;
pub mod json;
pub mod level;
pub mod mcp;
pub mod memory;
pub mod parsing;
pub mod peer_inbox;
pub mod prompts;
pub mod property;
pub mod psyche;
pub mod pyint;
pub mod pyyaml;
pub mod pytext;
pub mod skills;
pub mod social_logic;
pub mod state_hash;
pub mod suite;
pub mod system_prompt;
pub mod telos;
pub mod thymos;
pub mod view;
pub mod work_logic;
pub mod praxis;
pub mod reminders;
pub mod synopsis;
pub mod clock;
