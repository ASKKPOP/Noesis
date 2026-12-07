//! Noēsis world view in Bevy (option C) — see README.md.
pub mod layout;
pub mod geo;
pub mod camera_input;
pub mod crew_detail;
pub mod crew_forms;
pub mod crew_grids;
pub mod crew_labels;
pub mod crew_layout;
#[cfg(feature = "render")]
pub mod crew;
#[cfg(feature = "render")]
pub mod district;
#[cfg(feature = "render")]
pub mod scene;
#[cfg(all(feature = "render", target_arch = "wasm32"))]
mod web;
