//! The Noēsis Brain as a program — piece P1 of the Rust port (D-V3-42,
//! `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md`).
//!
//! Step 1: the Mac app's read routes over the Brain's data folder, answering exactly as
//! the Python Brain does (`brain/parity/fixtures/local_http.json`, `sqlite.json`).
//! Step 2: the model clients, the chat and the local-AI routes (`llm_wire.json`,
//! `local_chat.json`). Later pieces: the mind off the Grid, joining a Grid and chat there, and
//! the body acting on Grid ticks and perceiving its surroundings (`ticks_grid_body.json`), and the
//! planner, decision, reflection and tool cycles on a Grid (`ticks_grid_mind.json`). The cycles that
//! deal with others on a Grid are not ported yet.

pub mod activity;
mod adaptive_lessons;
mod grounded_recall;
mod hypnos;
mod assets;
mod ballot_commit;
mod ip_rights;
pub mod autonomy;
mod autonomy_peer;
mod autonomy_research;
pub mod board;
pub mod brain;
pub mod brain_hooks;
pub mod builtin_tools;
pub mod chat;
pub mod chat_images;
pub mod clock;
pub mod compact;
pub mod connectors;
mod continuity;
pub mod conversation;
pub mod env;
pub mod grid;
mod grid_explorer;
mod room_pilot;
pub mod grid_tools;
pub mod procurement_built;
pub mod goal_sharing_consent;
pub mod community_participation;
pub mod helpers;
pub mod home;
pub mod hooks;
pub mod http;
pub mod inbox;
pub mod journal;
pub mod llm;
pub mod mcp;
pub mod mind;
pub mod own_tools;
pub mod obligations;
mod configured_obligations;
mod configured_bond_refund;
mod configured_curation;
mod configured_procurement;
mod configured_work;
mod configured_polis;
mod configured_police;
mod configured_civic_evidence;
mod configured_appeal;
mod configured_market;
mod configured_type_b_finalize;
pub mod property;
pub mod queue;
pub mod reveal;
pub mod economic;
pub mod schema;
pub mod social;
mod stage0_dispatch;
pub mod stage0_policy;
pub mod stage0_release;
pub mod store;
pub mod tick;
pub mod tls;
pub mod tool_loop;
pub mod transcribe;
pub mod work;

mod durable_telos;
// Dormant until authenticated Grid delivery exists. Never expose this as an owner or tool route.
#[allow(dead_code)]
mod h4_force_telos;
mod h4_delivery;

mod activity_comparison;
mod autonomous_workshop;
pub(crate) mod workshop_policy;
mod activity_execution;
mod activity_grid_candidates;
pub mod publication_drafts;
mod activity_movement_candidates;
