//! The outside of the Grid as the Grid Builder Crew built it (D-V3-46) — a port of
//! `dashboard/src/components/worldmap/crew-layout.ts`. The layout is one definition: the
//! TypeScript records `fixtures/crew-parity.json`, `tests/parity.rs (mod crew)` replays it here
//! within 1e-6. Pure (no Bevy), so `cargo test --no-default-features` checks it.
//!
//! A wing point at u ∈ [-1, 1] is at angle θ + u·arc/2 around the spine and at x = xc + u·twist
//! along it; `radial(r, a, x) = (x, r cos a, r sin a)` (three.js / Bevy axes, y up).
//!
//! The plant modules (`model.plant`, crew plan C) are straight boxes beside the spine, one per module,
//! turned by its angle about the spine axis; their rooms are parcels of wing `P` (section = module,
//! deck 1..decks), at [`plant_point`].
//!
//! Properties P-CREWLAYOUT-01, 02, 04, 05 (verification/PROPERTIES.md); TypeScript = Rust is the parity fixture.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::PI;

pub type V3 = [f64; 3];

pub const DEG: f64 = PI / 180.0;
/// Segments along a wing's shell (the crew viewer's NSEG).
pub const SHELL_SEG: usize = 140;
/// Segments along one parcel cell.
pub const CELL_SEG: usize = 6;
/// The `address.wing` of a plant module's rooms (builder plant.ts PLANT_WING).
pub const PLANT_WING: &str = "P";
/// The plant hull outside the decks, each side (builder plant.ts PLANT_HULL).
pub const PLANT_HULL: f64 = 2.0;

/// The crew's zone colours (scene.js ZONE_COLOR); anything else is the commons grey.
pub fn zone_color(zone: &str) -> u32 {
    match zone {
        "residential" => 0x5a84c4,
        "business" => 0xc2a878,
        "shopping" => 0x3fa6bd,
        "manufacture" => 0x9a5a44,
        _ => 0x8a98ac,
    }
}

// ── the model, as `parseCrewModel` normalises it ────────────────────────────────

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Section {
    pub name: String,
    pub x0: f64,
    pub x1: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hub {
    pub radius: f64,
    pub x0: f64,
    pub x1: f64,
    pub gravity_generator_x: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrewWing {
    pub id: String,
    pub zone: String,
    pub theta: f64,
    pub xc: f64,
    pub floor_radius: f64,
    pub arc_deg: f64,
    pub twist: f64,
    pub width: f64,
    pub decks: u32,
    pub deck_height: f64,
    pub sections: u32,
    /// Length along the wing (m): the detail's u is a fraction of half of it.
    pub length: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpokeEnd {
    pub x: f64,
    pub radius: f64,
    pub angle_deg: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrewSpoke {
    pub id: String,
    pub wing: String,
    pub from: SpokeEnd,
    pub to: SpokeEnd,
    pub width: f64,
    /// Length of the docking collar at each end (0: none).
    pub collar_length: f64,
    /// An elevator car runs in it.
    pub elevator: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct CrewParcel {
    pub id: String,
    pub wing: String,
    pub section: u32,
    pub deck: u32,
    /// None: a room the Polis has not zoned (crew plan C).
    pub zone: Option<String>,
    pub built: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[allow(non_snake_case)]
pub struct CrewBlock {
    pub u: f64,
    pub across: f64,
    pub face: String,
    pub L: f64,
    pub W: f64,
    pub H: f64,
    pub lit: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Exterior {
    pub wing: String,
    pub blocks: Vec<CrewBlock>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlantModule {
    pub section: u32,
    pub angle_deg: f64,
}

/// The plant modules, as crew-layout.ts `parsePlant` keeps them.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrewPlant {
    pub xc: f64,
    pub floor_radius: f64,
    pub length: f64,
    pub width: f64,
    pub decks: u32,
    pub deck_height: f64,
    pub modules: Vec<PlantModule>,
    /// Each link's x offset from xc: a strut from the spine to the module's inner face.
    pub links: Vec<f64>,
    pub link_width: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CrewModel {
    pub grid: String,
    pub rotation_minutes: f64,
    pub sections: Vec<Section>,
    pub hub: Option<Hub>,
    pub wings: Vec<CrewWing>,
    pub spokes: Vec<CrewSpoke>,
    pub parcels: Vec<CrewParcel>,
    pub exteriors: Vec<Exterior>,
    /// The plant modules, or None (none published, or malformed). Missing in models from before it.
    #[serde(default)]
    pub plant: Option<CrewPlant>,
    /// The structure detail, as crew-detail.ts `parseDetails` reads it.
    pub details: Vec<crate::crew_detail::DetailFile>,
}

// ── the layout ──────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct WingLayout {
    pub id: String,
    pub zone: String,
    pub color: u32,
    pub th: f64,
    pub span: f64,
    pub x: f64,
    pub r: f64,
    pub w: f64,
    pub tw: f64,
    pub deck: f64,
    pub decks: u32,
    pub n: u32,
    pub r_in: f64,
    pub r_out: f64,
    /// SHELL_SEG + 1 rings of 4 corners: inner −x, inner +x, outer +x, outer −x.
    pub shell: Vec<[V3; 4]>,
}

/// Where a parcel cell stands: in `wings[i]`, or in `plant.modules[i]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CellIn {
    Wing(usize),
    Plant(usize),
}

#[derive(Debug, Clone)]
pub struct ParcelCell {
    pub id: String,
    pub on: CellIn,
    pub section: u32,
    pub deck: u32,
    pub zone: Option<String>,
    pub color: u32,
    pub built: bool,
    /// A wing room: u along the wing. A plant room: x along the spine. r: from the spine axis (a plant
    /// room: along the module's normal).
    pub u0: f64,
    pub u1: f64,
    pub r_lo: f64,
    pub r_hi: f64,
    pub center: V3,
    /// (u0|u1) × (rLo|rHi) × (−W/2|+W/2), in that bit order.
    pub corners: [V3; 8],
}

/// One plant module: a box beside the spine, turned by `angle` (rad) about it.
#[derive(Debug, Clone)]
pub struct PlantModuleLayout {
    pub section: u32,
    pub angle: f64,
    pub center: V3,
    /// Columns: along the spine (+x), out from the axis, across (the module's width).
    pub basis: [V3; 3],
    /// Length, thickness (rOut − rIn), width.
    pub size: V3,
}

#[derive(Debug, Clone)]
pub struct PlantLinkLayout {
    pub section: u32,
    pub p0: V3,
    pub p1: V3,
    pub width: f64,
}

#[derive(Debug, Clone)]
pub struct PlantLayout {
    pub xc: f64,
    pub x0: f64,
    pub x1: f64,
    pub r_in: f64,
    pub r_out: f64,
    pub half_width: f64,
    pub floor_radius: f64,
    pub deck_height: f64,
    pub decks: u32,
    pub modules: Vec<PlantModuleLayout>,
    /// The x of each stiffening band around every module.
    pub bands: Vec<f64>,
    pub links: Vec<PlantLinkLayout>,
}

#[derive(Debug, Clone)]
pub struct BlockLayout {
    pub wing: usize,
    pub pos: V3,
    /// Columns of the rotation: along the wing, out of the face, across.
    pub basis: [V3; 3],
    /// Length, height, width.
    pub size: V3,
    pub shade: V3,
    pub lit: f64,
}

#[derive(Debug, Clone)]
pub struct SpokeLayout {
    pub id: String,
    pub wing: String,
    pub p0: V3,
    pub p1: V3,
    pub width: f64,
    pub collar: f64,
    pub elevator: bool,
    /// Its place in the model's list (the viewer's car phase).
    pub index: usize,
}

#[derive(Debug, Clone)]
pub struct HubLayout {
    pub x0: f64,
    pub x1: f64,
    pub r: f64,
    pub gen_x: f64,
    pub gen_r: f64,
}

#[derive(Debug, Clone)]
pub struct CrewLayout {
    pub grid: String,
    pub rotation_minutes: f64,
    /// Ornament scale: the Genesis hub is 19 m.
    pub rs: f64,
    pub x0: f64,
    pub x1: f64,
    pub xm: f64,
    pub ext: f64,
    /// The core tube: (x0, x1, r).
    pub spine: (f64, f64, f64),
    pub sections: Vec<Section>,
    pub hub: HubLayout,
    pub wings: Vec<WingLayout>,
    pub spokes: Vec<SpokeLayout>,
    pub parcels: Vec<ParcelCell>,
    pub blocks: Vec<BlockLayout>,
    pub plant: Option<PlantLayout>,
    pub details: crate::crew_detail::DetailLayout,
}

impl CrewLayout {
    /// The wing a cell stands in (None: a plant room).
    pub fn cell_wing(&self, c: &ParcelCell) -> Option<&WingLayout> {
        match c.on {
            CellIn::Wing(i) => self.wings.get(i),
            CellIn::Plant(_) => None,
        }
    }
    /// The `address.wing` of a cell: its wing's id, or `P` for a plant room.
    pub fn cell_wing_id(&self, c: &ParcelCell) -> &str {
        self.cell_wing(c).map(|w| w.id.as_str()).unwrap_or(PLANT_WING)
    }
}

pub fn radial(r: f64, a: f64, x: f64) -> V3 {
    [x, r * a.cos(), r * a.sin()]
}
fn norm(v: V3) -> V3 {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if l > 0.0 {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        [0.0; 3]
    }
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// The crew viewer's hash (scene.js): Math.imul is the low 32 bits of the product.
pub fn hash(x: i64, y: i64, z: i64, s: i64) -> f64 {
    let m = |a: i64, b: u32| (a as u32).wrapping_mul(b);
    let mut n = m(x, 374761393) ^ m(y, 668265263) ^ m(z, 1274126177) ^ m(s, 1442695041);
    n = (n ^ (n >> 13)).wrapping_mul(1274126177);
    (n ^ (n >> 16)) as f64 / 4294967296.0
}

pub fn w_ang(a: &WingLayout, u: f64) -> f64 {
    a.th + u * a.span / 2.0
}
pub fn w_x(a: &WingLayout, u: f64) -> f64 {
    a.x + u * a.tw
}
/// A point of wing `a`: u along it, radius r from the spine axis, `across` metres off its middle line.
pub fn wing_point(a: &WingLayout, u: f64, r: f64, across: f64) -> V3 {
    radial(r, w_ang(a, u), w_x(a, u) + across)
}
fn w_tan(a: &WingLayout, u: f64, r: f64) -> V3 {
    let ang = w_ang(a, u);
    norm([a.tw, -r * ang.sin() * a.span / 2.0, r * ang.cos() * a.span / 2.0])
}

fn wing_of(w: &CrewWing) -> WingLayout {
    let decks = w.decks.clamp(1, 10);
    let mut a = WingLayout {
        id: w.id.clone(),
        zone: w.zone.clone(),
        color: zone_color(&w.zone),
        th: w.theta * DEG,
        span: w.arc_deg * DEG,
        x: w.xc,
        r: w.floor_radius,
        w: w.width,
        tw: w.twist,
        deck: w.deck_height,
        decks,
        n: w.sections.clamp(1, 200),
        r_in: w.floor_radius - w.deck_height * decks as f64 - 2.0,
        r_out: w.floor_radius + 2.0,
        shell: Vec::with_capacity(SHELL_SEG + 1),
    };
    for i in 0..=SHELL_SEG {
        let u = -1.0 + 2.0 * i as f64 / SHELL_SEG as f64;
        let ring = [wing_point(&a, u, a.r_in, -a.w / 2.0), wing_point(&a, u, a.r_in, a.w / 2.0), wing_point(&a, u, a.r_out, a.w / 2.0), wing_point(&a, u, a.r_out, -a.w / 2.0)];
        a.shell.push(ring);
    }
    a
}

/// A point of plant module angle `a`: x along the spine, r out from the axis along the module's normal,
/// `across` along its width.
pub fn plant_point(a: f64, x: f64, r: f64, across: f64) -> V3 {
    [x, r * a.cos() - across * a.sin(), r * a.sin() + across * a.cos()]
}

/// P-CREWLAYOUT-05: the plant modules' boxes, bands and links. `spine_r`: the spine's radius (the links' foot).
pub fn plant_layout(p: &CrewPlant, spine_r: f64) -> PlantLayout {
    let (x0, x1) = (p.xc - p.length / 2.0, p.xc + p.length / 2.0);
    let r_in = p.floor_radius - p.decks as f64 * p.deck_height - PLANT_HULL;
    let r_out = p.floor_radius + PLANT_HULL;
    let nb = ((p.length / 18.0).round() as i64).max(2);
    let bands = (0..=nb).map(|i| x0 + 0.6 + (p.length - 1.2) * i as f64 / nb as f64).collect();
    let mut modules = Vec::new();
    let mut links = Vec::new();
    for m in &p.modules {
        let a = m.angle_deg * DEG;
        modules.push(PlantModuleLayout {
            section: m.section,
            angle: a,
            center: plant_point(a, p.xc, (r_in + r_out) / 2.0, 0.0),
            basis: [[1.0, 0.0, 0.0], [0.0, a.cos(), a.sin()], [0.0, -a.sin(), a.cos()]],
            size: [p.length, r_out - r_in, p.width],
        });
        for l in &p.links {
            links.push(PlantLinkLayout { section: m.section, p0: radial(spine_r, a, p.xc + l), p1: radial(r_in, a, p.xc + l), width: p.link_width });
        }
    }
    PlantLayout { xc: p.xc, x0, x1, r_in, r_out, half_width: p.width / 2.0, floor_radius: p.floor_radius, deck_height: p.deck_height, decks: p.decks, modules, bands, links }
}

/// Section s (1-based) of n spans u ∈ [−1 + 2(s−1)/n, −1 + 2s/n]; deck d spans r ∈ [R − d·h, R − (d−1)·h].
/// Returns (u0, u1, rLo, rHi).
pub fn cell_bounds(r: f64, deck_h: f64, n: u32, section: u32, deck: u32) -> (f64, f64, f64, f64) {
    let n = n as f64;
    (-1.0 + 2.0 * (section as f64 - 1.0) / n, -1.0 + 2.0 * section as f64 / n, r - deck as f64 * deck_h, r - (deck as f64 - 1.0) * deck_h)
}

/// P-CREWLAYOUT-01/02: the outside of the station, from the crew's model. Pure.
pub fn layout_crew(m: &CrewModel) -> CrewLayout {
    let wings: Vec<WingLayout> = m.wings.iter().map(wing_of).collect();
    let by_id: HashMap<&str, usize> = wings.iter().enumerate().map(|(i, a)| (a.id.as_str(), i)).collect();
    let min_of = |xs: Vec<f64>, d: f64| if xs.is_empty() { d } else { xs.into_iter().fold(f64::INFINITY, f64::min) };
    let max_of = |xs: Vec<f64>, d: f64| if xs.is_empty() { d } else { xs.into_iter().fold(f64::NEG_INFINITY, f64::max) };
    let rmax = max_of(wings.iter().map(|a| a.r_out).collect(), 60.0);
    let h = m.hub.clone().unwrap_or_else(|| Hub {
        radius: min_of(m.spokes.iter().map(|s| s.from.radius).collect(), (rmax * 0.085).max(4.0)),
        x0: min_of(wings.iter().map(|a| a.x - a.w / 2.0).collect(), -10.0),
        x1: max_of(wings.iter().map(|a| a.x + a.w / 2.0).collect(), 10.0),
        gravity_generator_x: 0.0,
    });
    let hub_r = h.radius.max(0.5);
    let mut xs = vec![h.x0, h.x1];
    for s in &m.sections {
        xs.push(s.x0);
        xs.push(s.x1);
    }
    for a in &wings {
        xs.push(a.x - a.tw.abs() - a.w / 2.0);
        xs.push(a.x + a.tw.abs() + a.w / 2.0);
    }
    let x0 = xs.iter().copied().fold(f64::INFINITY, f64::min);
    let x1 = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let spine_r = (hub_r * 0.34).max(1.5);
    let plant = m.plant.as_ref().map(|p| plant_layout(p, spine_r));

    let mut parcels = Vec::new();
    let mut taken = std::collections::HashSet::new();
    for p in &m.parcels {
        let Some(&wi) = by_id.get(p.wing.as_str()) else {
            let Some(pl) = plant.as_ref().filter(|_| p.wing == PLANT_WING) else { continue };
            let Some(k) = pl.modules.iter().position(|q| q.section == p.section) else { continue };
            if p.deck < 1 || p.deck > pl.decks || !taken.insert((CellIn::Plant(k), p.section, p.deck)) {
                continue; // no such deck, or a second parcel in one room: not drawn
            }
            let ang = pl.modules[k].angle;
            let r_lo = pl.floor_radius - p.deck as f64 * pl.deck_height;
            let r_hi = pl.floor_radius - (p.deck as f64 - 1.0) * pl.deck_height;
            let hw = pl.half_width;
            let mut corners = [[0.0; 3]; 8];
            for (q, c) in corners.iter_mut().enumerate() {
                *c = plant_point(ang, if q & 1 != 0 { pl.x1 } else { pl.x0 }, if q & 2 != 0 { r_hi } else { r_lo }, if q & 4 != 0 { hw } else { -hw });
            }
            parcels.push(ParcelCell {
                id: p.id.clone(),
                on: CellIn::Plant(k),
                section: p.section,
                deck: p.deck,
                zone: p.zone.clone(),
                color: zone_color(p.zone.as_deref().unwrap_or("")),
                built: p.built,
                u0: pl.x0,
                u1: pl.x1,
                r_lo,
                r_hi,
                center: plant_point(ang, pl.xc, (r_lo + r_hi) / 2.0, 0.0),
                corners,
            });
            continue;
        };
        let a = &wings[wi];
        if p.section < 1 || p.section > a.n || p.deck < 1 || p.deck > a.decks {
            continue; // no place in its wing: not drawn
        }
        if !taken.insert((CellIn::Wing(wi), p.section, p.deck)) {
            continue; // a second parcel at one address: only the first is drawn
        }
        let (u0, u1, r_lo, r_hi) = cell_bounds(a.r, a.deck, a.n, p.section, p.deck);
        let mut corners = [[0.0; 3]; 8];
        for (k, c) in corners.iter_mut().enumerate() {
            *c = wing_point(a, if k & 1 != 0 { u1 } else { u0 }, if k & 2 != 0 { r_hi } else { r_lo }, if k & 4 != 0 { a.w / 2.0 } else { -a.w / 2.0 });
        }
        parcels.push(ParcelCell {
            id: p.id.clone(),
            on: CellIn::Wing(wi),
            section: p.section,
            deck: p.deck,
            zone: p.zone.clone(),
            color: zone_color(p.zone.as_deref().unwrap_or("")),
            built: p.built,
            u0,
            u1,
            r_lo,
            r_hi,
            center: wing_point(a, (u0 + u1) / 2.0, (r_lo + r_hi) / 2.0, 0.0),
            corners,
        });
    }

    let mut spokes = Vec::new();
    for (index, s) in m.spokes.iter().enumerate() {
        let p0 = radial(s.from.radius, s.from.angle_deg * DEG, s.from.x);
        let p1 = radial(s.to.radius, s.to.angle_deg * DEG, s.to.x);
        let d = sub(p1, p0);
        if dot(d, d).sqrt() < 1.0 {
            continue;
        }
        spokes.push(SpokeLayout { id: s.id.clone(), wing: s.wing.clone(), p0, p1, width: s.width, collar: s.collar_length, elevator: s.elevator, index });
    }

    let mut blocks = Vec::new();
    let mut i: i64 = 0;
    for e in &m.exteriors {
        let Some(&wi) = by_id.get(e.wing.as_str()) else { continue };
        let a = &wings[wi];
        let code = a.id.encode_utf16().next().unwrap_or(0) as i64;
        for b in &e.blocks {
            let face = if b.face == "inner" { -1.0 } else { 1.0 };
            let u = b.u.clamp(-1.0, 1.0);
            let ang = w_ang(a, u);
            let t = w_tan(a, u, a.r);
            let n = [0.0, face * ang.cos(), face * ang.sin()];
            let c = norm(cross(t, n));
            let base = if face < 0.0 { a.r_in } else { a.r_out };
            let hh = |k: i64| hash(i, code, 5, k);
            let g = 0.2 + 0.32 * hh(36);
            let bronze = hh(37) < 0.3;
            blocks.push(BlockLayout {
                wing: wi,
                pos: radial(base + face * b.H / 2.0, ang, w_x(a, u) + b.across),
                basis: [t, n, c],
                size: [b.L, b.H, b.W],
                shade: if bronze { [g * 1.3, g * 1.05, g * 0.62] } else { [g, g, g * 1.06] },
                lit: b.lit.clamp(0.0, 1.0),
            });
            i += 1;
        }
    }

    let mut out = CrewLayout {
        grid: m.grid.clone(),
        rotation_minutes: m.rotation_minutes,
        rs: hub_r / 19.0,
        x0,
        x1,
        xm: (x0 + x1) / 2.0,
        ext: rmax.max((x1 - x0) / 2.0).max(40.0),
        spine: (x0, x1, spine_r),
        sections: m.sections.clone(),
        hub: HubLayout { x0: h.x0, x1: h.x1, r: hub_r, gen_x: h.gravity_generator_x, gen_r: hub_r * 1.42 },
        wings,
        spokes,
        parcels,
        blocks,
        plant,
        details: Default::default(),
    };
    let lengths: HashMap<String, f64> = m.wings.iter().map(|w| (w.id.clone(), w.length)).collect();
    out.details = crate::crew_detail::layout_details(&out, &m.details, &lengths);
    out
}

/// The wing coordinates (u, r, across) of a point; inverts [`wing_point`] within the wing's span.
pub fn wing_coords(a: &WingLayout, p: V3) -> (f64, f64, f64) {
    let r = (p[1] * p[1] + p[2] * p[2]).sqrt();
    let mut d = p[2].atan2(p[1]) - a.th;
    d = d.sin().atan2(d.cos());
    let u = 2.0 * d / a.span;
    (u, r, p[0] - w_x(a, u))
}

// ── the cell's surface, for drawing and picking ─────────────────────────────────

/// The triangles of a parcel cell's surface (CELL_SEG steps along u): outer and inner faces,
/// both sides, both ends. Counter-clockwise seen from outside the cell.
pub fn cell_triangles(a: &WingLayout, c: &ParcelCell) -> Vec<[V3; 3]> {
    let half = a.w / 2.0;
    let p = |i: usize, r: f64, s: f64| wing_point(a, c.u0 + (c.u1 - c.u0) * i as f64 / CELL_SEG as f64, r, s * half);
    let mut out = Vec::with_capacity(CELL_SEG * 8 + 4);
    let mut quad = |q: [V3; 4]| {
        out.push([q[0], q[1], q[2]]);
        out.push([q[0], q[2], q[3]]);
    };
    for i in 0..CELL_SEG {
        quad([p(i, c.r_hi, -1.0), p(i, c.r_hi, 1.0), p(i + 1, c.r_hi, 1.0), p(i + 1, c.r_hi, -1.0)]); // outer (floor side)
        quad([p(i, c.r_lo, -1.0), p(i + 1, c.r_lo, -1.0), p(i + 1, c.r_lo, 1.0), p(i, c.r_lo, 1.0)]); // inner (toward the spine)
        quad([p(i, c.r_lo, 1.0), p(i + 1, c.r_lo, 1.0), p(i + 1, c.r_hi, 1.0), p(i, c.r_hi, 1.0)]); // side +x
        quad([p(i, c.r_lo, -1.0), p(i, c.r_hi, -1.0), p(i + 1, c.r_hi, -1.0), p(i + 1, c.r_lo, -1.0)]); // side −x
    }
    quad([p(0, c.r_lo, -1.0), p(0, c.r_lo, 1.0), p(0, c.r_hi, 1.0), p(0, c.r_hi, -1.0)]);
    quad([p(CELL_SEG, c.r_lo, -1.0), p(CELL_SEG, c.r_hi, -1.0), p(CELL_SEG, c.r_hi, 1.0), p(CELL_SEG, c.r_lo, 1.0)]);
    out
}

/// The 12 triangles of a box given by its 8 corners, in the cells' bit order (1: u, 2: r, 4: across).
pub fn corner_box(c: &[V3; 8]) -> Vec<[V3; 3]> {
    let mut out = Vec::with_capacity(12);
    for f in [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]] {
        out.push([c[f[0]], c[f[1]], c[f[2]]]);
        out.push([c[f[0]], c[f[2]], c[f[3]]]);
    }
    out
}

/// The surface a cell is drawn with: a wing room's curved cell, a plant room's box.
pub fn cell_surface(l: &CrewLayout, c: &ParcelCell) -> Vec<[V3; 3]> {
    match c.on {
        CellIn::Wing(i) => cell_triangles(&l.wings[i], c),
        CellIn::Plant(_) => corner_box(&c.corners),
    }
}

/// What a click on a cell is tested against. A wing room: its surface. A plant room: its box, the top
/// deck's reaching in to the module's inner face and deck 1's out to its outer face, so the whole module
/// picks a room by the deck the click lands on (scene.js `parcelOnPlant` clamps the same way).
pub fn cell_pick_surface(l: &CrewLayout, c: &ParcelCell) -> Vec<[V3; 3]> {
    match (c.on, l.plant.as_ref()) {
        (CellIn::Plant(k), Some(pl)) => {
            let a = pl.modules[k].angle;
            let r_lo = if c.deck >= pl.decks { pl.r_in } else { c.r_lo };
            let r_hi = if c.deck <= 1 { pl.r_out } else { c.r_hi };
            let hw = pl.half_width;
            let mut q = [[0.0; 3]; 8];
            for (i, p) in q.iter_mut().enumerate() {
                *p = plant_point(a, if i & 1 != 0 { pl.x1 } else { pl.x0 }, if i & 2 != 0 { r_hi } else { r_lo }, if i & 4 != 0 { hw } else { -hw });
            }
            corner_box(&q)
        }
        _ => cell_surface(l, c),
    }
}

/// How far inside each plant module's box its occluder sits, so a room's own box is always hit first.
pub const PLANT_PICK_INSET: f64 = 1e-3;

/// Möller–Trumbore: the distance along the ray to the triangle, both faces.
pub fn ray_triangle(o: V3, d: V3, t: &[V3; 3]) -> Option<f64> {
    let e1 = sub(t[1], t[0]);
    let e2 = sub(t[2], t[0]);
    let pv = cross(d, e2);
    let det = dot(e1, pv);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let tv = sub(o, t[0]);
    let u = dot(tv, pv) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let qv = cross(tv, e1);
    let v = dot(d, qv) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let dist = dot(e2, qv) * inv;
    (dist > 1e-9).then_some(dist)
}

/// How far inside the wing's sides its own side panels sit, so each parcel's side shows.
pub const SIDE_INSET: f64 = 0.3;

/// Something a click can hit that is not a parcel: it hides what is behind it.
#[derive(Debug, Clone)]
pub enum Occluder {
    Tri([V3; 3]),
    /// Segment and radius (tubes: spine, hub, spokes, ring segments).
    Capsule(V3, V3, f64),
    Sphere(V3, f64),
    /// Oriented box: centre, axes (columns), half extents (exterior blocks).
    Box(V3, [V3; 3], V3),
}

/// What a click is tested against, built once per model: each parcel cell's surface, and every
/// other drawn part (hull faces, side panels, end caps, spine and sections, hub and its rings,
/// spokes, exterior blocks) as occluders.
#[derive(Debug, Clone)]
pub struct PickScene {
    pub cells: Vec<Vec<[V3; 3]>>,
    pub occluders: Vec<Occluder>,
}

fn quad(out: &mut Vec<Occluder>, q: [V3; 4]) {
    out.push(Occluder::Tri([q[0], q[1], q[2]]));
    out.push(Occluder::Tri([q[0], q[2], q[3]]));
}

/// A ring around the spine axis at x (radius r, tube t) as 24 capsules.
fn ring(out: &mut Vec<Occluder>, x: f64, r: f64, t: f64) {
    let n = 24;
    for i in 0..n {
        let (a0, a1) = (i as f64 * 2.0 * PI / n as f64, (i + 1) as f64 * 2.0 * PI / n as f64);
        out.push(Occluder::Capsule(radial(r, a0, x), radial(r, a1, x), t));
    }
}

pub fn pick_scene(l: &CrewLayout) -> PickScene {
    let cells = l.parcels.iter().map(|c| cell_pick_surface(l, c)).collect();
    let mut o = Vec::new();
    let rs = l.rs;
    let axis = |x: f64| [x, 0.0, 0.0];
    o.push(Occluder::Capsule(axis(l.spine.0), axis(l.spine.1), l.spine.2));
    for s in &l.sections {
        let (x0, x1) = (s.x0, s.x1);
        let (xm, len) = ((x0 + x1) / 2.0, x1 - x0);
        match s.name.as_str() {
            "hub" => {}
            "radiators" => {
                for q in 0..4 {
                    let a = q as f64 * PI / 2.0 + PI / 4.0;
                    // the panel's plane: along x, and out from the axis at angle a + 90° (its 46·RS side)
                    let (hx, hz) = (len * 0.3, 23.0 * rs);
                    let c = radial(34.0 * rs, a + PI / 2.0, xm);
                    let w = [0.0, (a + PI / 2.0).cos(), (a + PI / 2.0).sin()];
                    let p = |sx: f64, sz: f64| [c[0] + sx * hx, c[1] + sz * hz * w[1], c[2] + sz * hz * w[2]];
                    quad(&mut o, [p(-1.0, -1.0), p(1.0, -1.0), p(1.0, 1.0), p(-1.0, 1.0)]);
                }
            }
            "power_plant" => {
                o.push(Occluder::Sphere(axis(x0), 26.0 * rs));
                ring(&mut o, x0, 32.0 * rs, 2.2 * rs);
            }
            "operations_ring" => ring(&mut o, xm, 48.0 * rs, 9.0 * rs),
            "government_core" => {
                o.push(Occluder::Capsule(axis(x0 + len * 0.35), axis(x0 + len * 0.55), 15.0 * rs));
                o.push(Occluder::Sphere(axis(x0 + len * 0.65), 23.0 * rs));
                ring(&mut o, x0 + len * 0.81, 36.0 * rs, 6.0 * rs);
            }
            _ => o.push(Occluder::Capsule(axis(x0), axis(x1), 12.0 * rs)),
        }
    }
    o.push(Occluder::Capsule(axis(l.hub.x0), axis(l.hub.x1), l.hub.r));
    ring(&mut o, l.hub.gen_x, l.hub.gen_r, 2.4 * rs);
    for a in &l.wings {
        let n = a.shell.len();
        for i in 0..n.saturating_sub(1) {
            let (p, q) = (a.shell[i], a.shell[i + 1]);
            quad(&mut o, [p[0], p[1], q[1], q[0]]); // inner hull
            quad(&mut o, [p[3], p[2], q[2], q[3]]); // outer hull
            let u0 = -1.0 + 2.0 * i as f64 / SHELL_SEG as f64;
            let u1 = -1.0 + 2.0 * (i + 1) as f64 / SHELL_SEG as f64;
            for sg in [-1.0, 1.0] {
                let s = sg * (a.w / 2.0 - SIDE_INSET);
                quad(&mut o, [wing_point(a, u0, a.r_in, s), wing_point(a, u1, a.r_in, s), wing_point(a, u1, a.r_out, s), wing_point(a, u0, a.r_out, s)]);
            }
        }
        for i in [0, n - 1] {
            quad(&mut o, a.shell[i]);
        }
    }
    for s in &l.spokes {
        o.push(Occluder::Capsule(s.p0, s.p1, s.width / 2.0));
    }
    for b in &l.blocks {
        o.push(Occluder::Box(b.pos, b.basis, [b.size[0] / 2.0, b.size[1] / 2.0, b.size[2] / 2.0]));
    }
    // the plant modules: a module with a room missing still hides what is behind it; the links
    if let Some(pl) = &l.plant {
        for m in &pl.modules {
            let half = [m.size[0] / 2.0 - PLANT_PICK_INSET, m.size[1] / 2.0 - PLANT_PICK_INSET, m.size[2] / 2.0 - PLANT_PICK_INSET];
            o.push(Occluder::Box(m.center, m.basis, half));
        }
        for k in &pl.links {
            o.push(Occluder::Capsule(k.p0, k.p1, k.width / 2.0));
        }
    }
    PickScene { cells, occluders: o }
}

/// Slab test against an oriented box.
pub fn ray_box(o: V3, d: V3, c: V3, axes: [V3; 3], half: V3) -> Option<f64> {
    let rel = sub(o, c);
    let (mut t0, mut t1) = (f64::NEG_INFINITY, f64::INFINITY);
    for k in 0..3 {
        let (e, f) = (dot(axes[k], rel), dot(axes[k], d));
        if f.abs() < 1e-12 {
            if e.abs() > half[k] {
                return None;
            }
            continue;
        }
        let (a, b) = ((-half[k] - e) / f, (half[k] - e) / f);
        t0 = t0.max(a.min(b));
        t1 = t1.min(a.max(b));
        if t0 > t1 {
            return None;
        }
    }
    if t1 < 0.0 {
        None
    } else {
        Some(t0.max(0.0))
    }
}

fn occluder_hit(o: V3, d: V3, oc: &Occluder) -> Option<f64> {
    match oc {
        Occluder::Tri(t) => ray_triangle(o, d, t),
        Occluder::Capsule(a, b, r) => crate::layout::ray_capsule(o, d, *a, *b, *r),
        Occluder::Sphere(c, r) => crate::layout::ray_sphere(o, d, *c, *r),
        Occluder::Box(c, axes, half) => ray_box(o, d, *c, *axes, *half),
    }
}

/// The parcel a click picks: the nearest thing the ray (station coordinates, unit direction)
/// hits, if that is a parcel cell; a hull, the spine, the hub, a spoke or a block in front picks nothing.
pub fn pick(scene: &PickScene, o: V3, d: V3) -> Option<usize> {
    let mut best: Option<(f64, Option<usize>)> = None;
    let mut take = |dist: f64, what: Option<usize>| {
        if best.is_none_or(|(b, _)| dist < b) {
            best = Some((dist, what));
        }
    };
    for (k, tris) in scene.cells.iter().enumerate() {
        for t in tris {
            if let Some(dist) = ray_triangle(o, d, t) {
                take(dist, Some(k));
            }
        }
    }
    for oc in &scene.occluders {
        if let Some(dist) = occluder_hit(o, d, oc) {
            take(dist, None);
        }
    }
    best.and_then(|(_, w)| w)
}

/// A click's ray from world space into the station's own frame: through the inverse of the
/// turning root (a 4×4, column-major, as glam's `to_cols_array`), then +xm along the spine (the
/// station sits −xm in its root). Returns (origin, unit direction).
pub fn station_ray(root_inv: [f64; 16], xm: f64, o: V3, d: V3) -> (V3, V3) {
    let m = |r: usize, c: usize| root_inv[c * 4 + r];
    let p = |v: V3, w: f64| -> V3 { [m(0, 0) * v[0] + m(0, 1) * v[1] + m(0, 2) * v[2] + m(0, 3) * w, m(1, 0) * v[0] + m(1, 1) * v[1] + m(1, 2) * v[2] + m(1, 3) * w, m(2, 0) * v[0] + m(2, 1) * v[1] + m(2, 2) * v[2] + m(2, 3) * w] };
    let mut oo = p(o, 1.0);
    oo[0] += xm;
    (oo, norm(p(d, 0.0)))
}
