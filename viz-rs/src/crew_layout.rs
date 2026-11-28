//! The outside of the Grid as the Grid Builder Crew built it (D-V3-46) — a port of
//! `dashboard/src/components/worldmap/crew-layout.ts`. The layout is one definition: the
//! TypeScript records `fixtures/crew-parity.json`, `tests/parity.rs (mod crew)` replays it here
//! within 1e-6. Pure (no Bevy), so `cargo test --no-default-features` checks it.
//!
//! A wing point at u ∈ [-1, 1] is at angle θ + u·arc/2 around the spine and at x = xc + u·twist
//! along it; `radial(r, a, x) = (x, r cos a, r sin a)` (three.js / Bevy axes, y up).
//!
//! Properties P-CREWLAYOUT-01…03 (verification/PROPERTIES.md).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::PI;

pub type V3 = [f64; 3];

pub const DEG: f64 = PI / 180.0;
/// Segments along a wing's shell (the crew viewer's NSEG).
pub const SHELL_SEG: usize = 140;
/// Segments along one parcel cell.
pub const CELL_SEG: usize = 6;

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
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpokeEnd {
    pub x: f64,
    pub radius: f64,
    pub angle_deg: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct CrewSpoke {
    pub id: String,
    pub wing: String,
    pub from: SpokeEnd,
    pub to: SpokeEnd,
    pub width: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct CrewParcel {
    pub id: String,
    pub wing: String,
    pub section: u32,
    pub deck: u32,
    pub zone: String,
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
pub struct CrewModel {
    pub grid: String,
    pub rotation_minutes: f64,
    pub sections: Vec<Section>,
    pub hub: Option<Hub>,
    pub wings: Vec<CrewWing>,
    pub spokes: Vec<CrewSpoke>,
    pub parcels: Vec<CrewParcel>,
    pub exteriors: Vec<Exterior>,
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

#[derive(Debug, Clone)]
pub struct ParcelCell {
    pub id: String,
    pub wing: usize,
    pub section: u32,
    pub deck: u32,
    pub zone: String,
    pub color: u32,
    pub built: bool,
    pub u0: f64,
    pub u1: f64,
    pub r_lo: f64,
    pub r_hi: f64,
    pub center: V3,
    /// (u0|u1) × (rLo|rHi) × (−W/2|+W/2), in that bit order.
    pub corners: [V3; 8],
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

/// Section s (1-based) of n spans u ∈ [−1 + 2(s−1)/n, −1 + 2s/n]; deck d spans r ∈ [R − d·h, R − (d−1)·h].
/// Returns (u0, u1, rLo, rHi).
pub fn cell_bounds(r: f64, deck_h: f64, n: u32, section: u32, deck: u32) -> (f64, f64, f64, f64) {
    let n = n as f64;
    (-1.0 + 2.0 * (section as f64 - 1.0) / n, -1.0 + 2.0 * section as f64 / n, r - deck as f64 * deck_h, r - (deck as f64 - 1.0) * deck_h)
}

/// P-CREWLAYOUT-01…03: the outside of the station, from the crew's model. Pure.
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

    let mut parcels = Vec::new();
    let mut taken = std::collections::HashSet::new();
    for p in &m.parcels {
        let Some(&wi) = by_id.get(p.wing.as_str()) else { continue };
        let a = &wings[wi];
        if p.section < 1 || p.section > a.n || p.deck < 1 || p.deck > a.decks {
            continue; // no place in its wing: not drawn
        }
        if !taken.insert((wi, p.section, p.deck)) {
            continue; // a second parcel at one address: only the first is drawn
        }
        let (u0, u1, r_lo, r_hi) = cell_bounds(a.r, a.deck, a.n, p.section, p.deck);
        let mut corners = [[0.0; 3]; 8];
        for (k, c) in corners.iter_mut().enumerate() {
            *c = wing_point(a, if k & 1 != 0 { u1 } else { u0 }, if k & 2 != 0 { r_hi } else { r_lo }, if k & 4 != 0 { a.w / 2.0 } else { -a.w / 2.0 });
        }
        parcels.push(ParcelCell {
            id: p.id.clone(),
            wing: wi,
            section: p.section,
            deck: p.deck,
            zone: p.zone.clone(),
            color: zone_color(&p.zone),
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
    for s in &m.spokes {
        let p0 = radial(s.from.radius, s.from.angle_deg * DEG, s.from.x);
        let p1 = radial(s.to.radius, s.to.angle_deg * DEG, s.to.x);
        let d = sub(p1, p0);
        if dot(d, d).sqrt() < 1.0 {
            continue;
        }
        spokes.push(SpokeLayout { id: s.id.clone(), wing: s.wing.clone(), p0, p1, width: s.width });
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

    CrewLayout {
        grid: m.grid.clone(),
        rotation_minutes: m.rotation_minutes,
        rs: hub_r / 19.0,
        x0,
        x1,
        xm: (x0 + x1) / 2.0,
        ext: rmax.max((x1 - x0) / 2.0).max(40.0),
        spine: (x0, x1, (hub_r * 0.34).max(1.5)),
        sections: m.sections.clone(),
        hub: HubLayout { x0: h.x0, x1: h.x1, r: hub_r, gen_x: h.gravity_generator_x, gen_r: hub_r * 1.42 },
        wings,
        spokes,
        parcels,
        blocks,
    }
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

/// The parcel a ray (in station coordinates) hits first, by its index in `layout.parcels`.
pub fn pick_parcel(layout: &CrewLayout, o: V3, d: V3) -> Option<usize> {
    let mut best: Option<(f64, usize)> = None;
    for (k, c) in layout.parcels.iter().enumerate() {
        let a = &layout.wings[c.wing];
        for t in cell_triangles(a, c) {
            if let Some(dist) = ray_triangle(o, d, &t) {
                if best.is_none_or(|(b, _)| dist < b) {
                    best = Some((dist, k));
                }
            }
        }
    }
    best.map(|(_, k)| k)
}
