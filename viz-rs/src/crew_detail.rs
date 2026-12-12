//! The structure detail of the crew-built Grid — a port of
//! `dashboard/src/components/worldmap/crew-detail.ts` (itself the crew viewer's scene.js
//! "structure detail"): every part built in its own surface frame from shared primitives.
//! The layout is one definition: `tests/parity.rs` (mod crew) replays the TypeScript's answers.
//! A plant module's parts (area `plant:<n>`) are placed like a wing face's on a straight box ([`plant_frame`]).
//! Pure (no Bevy). Property P-CREWDETAIL-01 (verification/PROPERTIES.md) is about the TS parse;
//! P-CREWDETAIL-02: all 28 kinds the crew publishes are drawn; P-DETAIL-BAY-01: the service bay and its gallery
//! stay inside their part's box.

use crate::crew_layout::{plant_point, radial, CrewLayout, PlantLayout, PlantModuleLayout, WingLayout, DEG, V3};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::PI;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct DetailPart {
    pub kind: String,
    pub size: [f64; 3],
    pub lit: f64,
    pub u: f64,
    pub across: f64,
    pub face: Option<String>,
    pub sign: f64,
    pub x: f64,
    pub angle: f64,
    /// What an address plate's marks are made from (the TS parse: the viewer's String(label || parcel || '')).
    #[serde(default)]
    pub mark: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct DetailFile {
    pub area: String,
    pub parts: Vec<DetailPart>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Prim {
    Box,
    Cyl,
    Tube,
    Cone,
    Sphere,
    Dish,
    Disc,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Finish {
    Plate,
    Dark,
    Frame,
    White,
    Foil,
    Nozzle,
    Glow,
    Blink,
}
pub const PRIMS: [Prim; 7] = [Prim::Box, Prim::Cyl, Prim::Tube, Prim::Cone, Prim::Sphere, Prim::Dish, Prim::Disc];
pub const FINS: [Finish; 8] = [Finish::Plate, Finish::Dark, Finish::Frame, Finish::White, Finish::Foil, Finish::Nozzle, Finish::Glow, Finish::Blink];

pub fn finish_color(f: Finish) -> u32 {
    match f {
        Finish::Plate => 0xb0aa9d,
        Finish::Dark => 0x54534c,
        Finish::Frame => 0x7a776d,
        Finish::White => 0xc9c3b6,
        Finish::Foil => 0xffffff,
        Finish::Nozzle => 0x3a3f46,
        Finish::Glow => 0xffd9a0,
        Finish::Blink => 0xff4040,
    }
}

pub type M4 = [f64; 16];
type Q = [f64; 4];
const QI: Q = [0.0, 0.0, 0.0, 1.0];

#[derive(Debug, Clone)]
pub struct DetailInstance {
    pub prim: Prim,
    pub fin: Finish,
    /// Column-major: unit primitive → station.
    pub m: M4,
    /// Linear RGB.
    pub color: V3,
}

#[derive(Debug, Clone, Default)]
pub struct DetailLayout {
    pub instances: Vec<DetailInstance>,
    pub built: usize,
    pub skipped: usize,
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn norm(v: V3) -> V3 {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if l > 0.0 {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        [0.0; 3]
    }
}
pub fn quat_axis_angle(ax: V3, ang: f64) -> Q {
    let s = (ang / 2.0).sin();
    [ax[0] * s, ax[1] * s, ax[2] * s, (ang / 2.0).cos()]
}
/// three's setFromUnitVectors(from = +Y, to).
pub fn quat_from_up(to: V3) -> Q {
    let r = to[1] + 1.0;
    let q = if r < f64::EPSILON { [0.0, 0.0, 1.0, 0.0] } else { [to[2], 0.0, -to[0], r] };
    let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}
/// three's Matrix4.compose.
pub fn compose(p: V3, q: Q, s: V3) -> M4 {
    let [x, y, z, w] = q;
    let (x2, y2, z2) = (x + x, y + y, z + z);
    let (xx, xy, xz, yy, yz, zz, wx, wy, wz) = (x * x2, x * y2, x * z2, y * y2, y * z2, z * z2, w * x2, w * y2, w * z2);
    [
        (1.0 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0.0,
        (xy - wz) * s[1], (1.0 - (xx + zz)) * s[1], (yz + wx) * s[1], 0.0,
        (xz + wy) * s[2], (yz - wx) * s[2], (1.0 - (xx + yy)) * s[2], 0.0,
        p[0], p[1], p[2], 1.0,
    ]
}
pub fn mul(a: &M4, b: &M4) -> M4 {
    let mut o = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut v = 0.0;
            for k in 0..4 {
                v += a[k * 4 + r] * b[c * 4 + k];
            }
            o[c * 4 + r] = v;
        }
    }
    o
}
pub fn basis(e1: V3, e3: V3, at: V3) -> M4 {
    let e2 = norm(cross(e3, e1));
    let e1o = norm(cross(e2, e3));
    [e1o[0], e1o[1], e1o[2], 0.0, e2[0], e2[1], e2[2], 0.0, e3[0], e3[1], e3[2], 0.0, at[0], at[1], at[2], 1.0]
}
pub fn srgb_to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}
pub fn hex_linear(hex: u32, k: f64) -> V3 {
    let ch = |s: u32| srgb_to_linear(((hex >> s) & 255) as f64 / 255.0) * k;
    [ch(16), ch(8), ch(0)]
}

const XAX: V3 = [1.0, 0.0, 0.0];
fn ax_out() -> Q {
    quat_axis_angle([1.0, 0.0, 0.0], PI / 2.0)
}
fn ax_along() -> Q {
    quat_axis_angle([0.0, 0.0, 1.0], -PI / 2.0)
}
#[derive(Clone, Copy)]
enum Axis {
    Out,
    Along,
    Across,
}

struct Out<'a>(&'a mut Vec<DetailInstance>);
impl Out<'_> {
    fn emit(&mut self, f: &M4, prim: Prim, fin: Finish, at: V3, q: Option<Q>, s: V3, color: Option<V3>) {
        self.0.push(DetailInstance { prim, fin, m: mul(f, &compose(at, q.unwrap_or(QI), s)), color: color.unwrap_or_else(|| hex_linear(finish_color(fin), 1.0)) });
    }
    fn bx(&mut self, f: &M4, fin: Finish, at: V3, s: V3, color: Option<V3>) {
        self.emit(f, Prim::Box, fin, at, None, s, color);
    }
    /// A box spanning [x0,x1]×[y0,y1]×[z0,z1] (crew-detail.ts `span`).
    fn span(&mut self, f: &M4, fin: Finish, x: [f64; 2], y: [f64; 2], z: [f64; 2], color: Option<V3>) {
        self.bx(f, fin, [(x[0] + x[1]) / 2.0, (y[0] + y[1]) / 2.0, (z[0] + z[1]) / 2.0], [x[1] - x[0], y[1] - y[0], z[1] - z[0]], color);
    }
    #[allow(clippy::too_many_arguments)]
    fn cyl(&mut self, f: &M4, prim: Prim, fin: Finish, at: V3, axis: Axis, r: f64, len: f64, color: Option<V3>) {
        let q = match axis {
            Axis::Out => ax_out(),
            Axis::Along => ax_along(),
            Axis::Across => QI,
        };
        self.emit(f, prim, fin, at, Some(q), [2.0 * r, len, 2.0 * r], color);
    }
}

fn glow(lit: f64, base: u32) -> V3 {
    hex_linear(base, 0.25 + 0.75 * lit)
}

/// One builder per kind (scene.js `B`); [a, b, c] = size along, across, out.
fn build_kind(o: &mut Out, f: &M4, p: &DetailPart, s: V3, lit: f64, seg: usize) {
    let [a, b, c] = s;
    match p.kind.as_str() {
        "hull_rib" => {
            o.bx(f, Finish::Frame, [0.0, 0.0, c / 2.0], [a, b, c], None);
            let raw = if p.size[1] != 0.0 { p.size[1] } else { a };
            o.bx(f, Finish::Dark, [0.0, 0.0, c + 0.08], [a.max(raw.min(3.0)), b, 0.16], None);
        }
        "plating_band" => {
            let n = (a / 4.0).round().max(1.0) as usize;
            let w = a / n as f64;
            for i in 0..n {
                let fin = if (i + seg) % 2 == 1 { Finish::Plate } else { Finish::Dark };
                o.bx(f, fin, [-a / 2.0 + (i as f64 + 0.5) * w, 0.0, c / 2.0], [w * 0.96, b, c], None);
            }
        }
        "window_row" => {
            // drawn as a thermal louvre (D-V3-50: no windows): a dark frame and slats whose cool glow is the heat behind them
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.3], [a, b * 1.3, c * 0.6], None);
            let (rows, col) = (4, glow(lit, 0x5fd4e6));
            for r in 0..rows {
                o.bx(f, Finish::Glow, [0.0, -b / 2.0 + (r as f64 + 0.5) * b / rows as f64, c * 0.65], [a * 0.96, b / rows as f64 * 0.35, c * 0.1], Some(col));
            }
        }
        "antenna" => {
            let r = (a.min(b) / 6.0).max(0.08);
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, c * 0.04], Axis::Out, a.min(b) / 2.0, c * 0.08, None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, c / 2.0], Axis::Out, r, c, None);
            for h in [0.55, 0.72, 0.88] {
                o.bx(f, Finish::Frame, [0.0, 0.0, c * h], [a.max(b) * (1.2 - h), r, r], None);
            }
            o.cyl(f, Prim::Sphere, Finish::Blink, [0.0, 0.0, c], Axis::Out, r * 1.6, r * 3.2, Some(hex_linear(0xff5040, 1.0)));
        }
        "sensor_dish" => {
            let (d, m) = (a.max(b), c * 0.45);
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, m / 2.0], Axis::Out, d * 0.08, m, None);
            o.bx(f, Finish::Frame, [0.0, 0.0, m], [d * 0.5, d * 0.08, d * 0.08], None);
            o.emit(f, Prim::Dish, Finish::White, [0.0, 0.0, m + 0.05], Some(ax_out()), [d, c, d], None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, m + c * 0.3], Axis::Out, d * 0.015, c * 0.5, None);
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, m + c * 0.55], Axis::Out, d * 0.05, d * 0.08, None);
        }
        "radiator_fin" => {
            // Unfolded thermal radiator wing(s) on a manifold, spaced >= 1.5x blade height (>= 6 m) apart so faces see deep space.
            let mh = 0.5f64.min(c * 0.2);
            let h = (c - mh).max(0.1);
            let pitch = (h * 1.5).max(6.0);
            let n = (b / pitch).floor().max(1.0) as usize;
            let g = b / n as f64;
            let mw = g.min(0.9);
            let pt = 0.14f64.min(g * 0.2);
            let ft = 0.28f64.min(g * 0.35);
            let rail_h = 0.24f64.min(h * 0.12);
            let ribs = (a / 5.0).round().max(1.0) as usize;
            let rw = 0.2f64.min(a / (ribs as f64 * 4.0));
            let rib_h = h - rail_h;
            for i in 0..n {
                let y = -b / 2.0 + (i as f64 + 0.5) * g;
                o.bx(f, Finish::Dark, [0.0, y, mh / 2.0], [a, mw, mh], None);
                o.bx(f, Finish::White, [0.0, y, mh + h / 2.0], [a, pt, h], None);
                o.bx(f, Finish::Frame, [0.0, y, mh + h - rail_h / 2.0], [a, ft, rail_h], None);
                for r in 0..ribs {
                    o.bx(f, Finish::Frame, [-a / 2.0 + (r as f64 + 0.5) * a / ribs as f64, y, mh + rib_h / 2.0], [rw, ft, rib_h], None);
                }
            }
        }
        "docking_port" => {
            let r = a.min(b) / 2.0;
            o.cyl(f, Prim::Tube, Finish::Foil, [0.0, 0.0, c / 2.0], Axis::Out, r, c, None);
            o.cyl(f, Prim::Tube, Finish::Dark, [0.0, 0.0, c], Axis::Out, r * 1.08, (c * 0.12).max(0.3), None);
            o.emit(f, Prim::Disc, Finish::Dark, [0.0, 0.0, c * 0.85], None, [r * 1.8, r * 1.8, 1.0], None);
            for s in [-1.0, 1.0] {
                o.cyl(f, Prim::Sphere, Finish::Glow, [s * r * 1.15, 0.0, c], Axis::Out, 0.3, 0.6, Some(glow(lit, 0x6fd8ff)));
            }
        }
        "thruster" => {
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.3], [a * 0.4, b * 0.4, c * 0.6], None);
            let n = a.min(b) * 0.2;
            for (dx, dy) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
                o.emit(f, Prim::Cone, Finish::Nozzle, [dx * a * 0.35, dy * b * 0.35, c * 0.45], Some(quat_from_up(norm([-dx, -dy, 0.0]))), [n, a.max(b) * 0.3, n], None);
            }
        }
        "truss" => {
            let r = (b.min(c) / 14.0).max(0.08);
            let n = (a / c.max(1.5)).round().max(1.0) as usize;
            let bay = a / n as f64;
            for (y, z) in [(-b / 2.0, 0.2), (b / 2.0, 0.2), (0.0, c)] {
                o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, y, z], Axis::Along, r, a, None);
            }
            let h = (c - 0.2).max(0.1);
            let lace = (b / 2.0).hypot(h);
            for i in 0..=n {
                let x = -a / 2.0 + i as f64 * bay;
                o.bx(f, Finish::Frame, [x, 0.0, 0.2], [r * 2.0, b, r * 2.0], None);
                for s in [-1.0, 1.0] {
                    o.emit(f, Prim::Cyl, Finish::Frame, [x, s * b / 4.0, 0.2 + h / 2.0], Some(quat_from_up(norm([0.0, -s * b / 2.0, h]))), [r * 2.0, lace, r * 2.0], None);
                }
            }
        }
        "beacon" => {
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, c * 0.2], Axis::Out, a.min(b) * 0.35, c * 0.4, None);
            o.cyl(f, Prim::Sphere, Finish::Blink, [0.0, 0.0, c * 0.7], Axis::Out, a.min(b) * 0.35, c * 0.6, Some(hex_linear(0xff4040, 0.3 + 0.7 * lit)));
        }
        "conduit" => {
            let r = b.min(c) / 2.0;
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, r], Axis::Along, r * 0.8, a, None);
            let n = (a / 3.0).round().max(1.0) as usize;
            for i in 0..=n {
                o.bx(f, Finish::Dark, [-a / 2.0 + i as f64 * a / n as f64, 0.0, r], [0.2f64.min(a / 4.0), b, c], None);
            }
        }
        "hatch" => {
            for s in [-1.0, 1.0] {
                o.bx(f, Finish::Dark, [s * (a / 2.0 - 0.08), 0.0, c / 2.0], [0.16, b, c], None);
                o.bx(f, Finish::Dark, [0.0, s * (b / 2.0 - 0.08), c / 2.0], [a, 0.16, c], None);
            }
            o.bx(f, Finish::Plate, [0.0, 0.0, c * 0.2], [a - 0.32, b - 0.32, c * 0.4], None);
            o.bx(f, Finish::Frame, [0.0, 0.0, c * 0.45], [a * 0.4, 0.08, 0.1], None);
        }
        "vent_grille" => {
            for s in [-1.0, 1.0] {
                o.bx(f, Finish::Frame, [s * (a / 2.0 - 0.05), 0.0, c / 2.0], [0.1, b, c], None);
                o.bx(f, Finish::Frame, [0.0, s * (b / 2.0 - 0.05), c / 2.0], [a, 0.1, c], None);
            }
            o.bx(f, Finish::Nozzle, [0.0, 0.0, c * 0.15], [a - 0.2, b - 0.2, c * 0.3], None);
            let cell = 0.2f64.max(a.min(b) / 3.0).max(a.max(b) / 8.0);
            let nx = ((a - 0.2) / cell).floor().max(1.0) as usize;
            let ny = ((b - 0.2) / cell).floor().max(1.0) as usize;
            for j in 0..ny {
                let odd = j % 2 == 1 && nx > 1;
                for i in 0..nx - usize::from(odd) {
                    let x = -((nx - 1) as f64) * cell / 2.0 + (i as f64 + if odd { 0.5 } else { 0.0 }) * cell;
                    o.cyl(f, Prim::Tube, Finish::Dark, [x, -((ny - 1) as f64) * cell / 2.0 + j as f64 * cell, c * 0.55], Axis::Out, cell * 0.42, c * 0.5, None);
                }
            }
        }
        "edge_light" => {
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.25], [a, b, c * 0.5], None);
            o.bx(f, Finish::Glow, [0.0, 0.0, c * 0.6], [a * 0.98, b * 0.5, c * 0.2], Some(glow(lit, 0xbfe9f2)));
        }
        "status_light" => {
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, c * 0.2], Axis::Out, a.min(b) * 0.45, c * 0.4, None);
            o.cyl(f, Prim::Sphere, Finish::Glow, [0.0, 0.0, c * 0.6], Axis::Out, a.min(b) * 0.3, c * 0.6, Some(hex_linear(0x5fd4e6, (0.25 + 0.75 * lit) * 0.7)));
        }
        "gyro_housing" => {
            let r = a.min(b) * 0.4;
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.1], [a, b, c * 0.2], None);
            o.cyl(f, Prim::Cyl, Finish::Plate, [0.0, 0.0, c * 0.6], Axis::Out, r, c * 0.8, None);
            o.cyl(f, Prim::Tube, Finish::Frame, [0.0, 0.0, c * 0.6], Axis::Out, r * 1.06, c * 0.14, None);
            for sx in [-1.0, 1.0] {
                for sy in [-1.0, 1.0] {
                    o.bx(f, Finish::Frame, [sx * (a / 2.0 - a * 0.08), sy * (b / 2.0 - b * 0.08), c * 0.3], [a * 0.12, b * 0.12, c * 0.2], None);
                }
            }
        }
        "address_plate" => {
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.3], [a, b, c * 0.6], None);
            o.bx(f, Finish::Plate, [0.0, 0.0, c * 0.65], [a - 0.16, b - 0.16, c * 0.7], None);
            let n = ((a - 0.4) / 0.3).round().clamp(4.0, 16.0) as usize;
            let (w, h) = ((a - 0.4) / n as f64, address_hash(&p.mark));
            for i in 0..n {
                let end = i == 0 || i == n - 1;
                if (h >> (i % 32)) & 1 == 1 || end {
                    o.bx(f, Finish::Nozzle, [-(a - 0.4) / 2.0 + (i as f64 + 0.5) * w, 0.0, c * 1.01], [w * 0.6, (b - 0.4) * if end { 1.0 } else { 0.6 }, c * 0.06], None);
                }
            }
        }
        "hull_camera" => {
            let lr = (0.15 * a.min(b)).min(0.2 * c);
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.075], [a, b, c * 0.15], None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, c * 0.3], Axis::Out, 0.12 * a.min(b), c * 0.3, None);
            o.bx(f, Finish::Plate, [-a * 0.1, 0.0, c * 0.7], [a * 0.7, b * 0.6, c * 0.4], None);
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [a * 0.375, 0.0, c * 0.7], Axis::Along, lr, a * 0.25, None);
        }
        "grapple_fixture" => {
            let s = a.min(b);
            o.bx(f, Finish::Frame, [0.0, 0.0, c * 0.1], [a, b, c * 0.2], None);
            for e in [-1.0, 1.0] {
                o.bx(f, Finish::Plate, [e * a * 0.3, 0.0, c * 0.3], [a * 0.12, b * 0.5, c * 0.2], None);
                o.bx(f, Finish::Plate, [0.0, e * b * 0.3, c * 0.3], [a * 0.5, b * 0.12, c * 0.2], None);
            }
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, c * 0.55], Axis::Out, s * 0.08, c * 0.7, None);
            o.cyl(f, Prim::Cyl, Finish::Dark, [0.0, 0.0, c * 0.95], Axis::Out, s * 0.14, c * 0.1, None);
        }
        "robot_rail" => {
            let (n, m) = ((a / 2.0).round().max(1.0) as usize, (a / 3.0).round().max(1.0) as usize);
            for i in 0..n {
                o.bx(f, Finish::Dark, [-a / 2.0 + (i as f64 + 0.5) * a / n as f64, 0.0, c * 0.125], [0.2f64.min(a / 4.0), b, c * 0.25], None);
            }
            o.bx(f, Finish::Frame, [0.0, 0.0, c * 0.5], [a, b * 0.3, c * 0.5], None);
            o.bx(f, Finish::Frame, [0.0, 0.0, c * 0.86], [a, b, c * 0.22], None);
            for i in 0..m {
                o.bx(f, Finish::Nozzle, [-a / 2.0 + (i as f64 + 0.5) * a / m as f64, 0.0, c * 0.97], [0.15f64.min(a / 4.0), b * 0.5, c * 0.06], None);
            }
        }
        "star_tracker" => {
            let s = a.min(b);
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.075], [a, b, c * 0.15], None);
            o.bx(f, Finish::Frame, [0.0, 0.0, c * 0.25], [a * 0.6, b * 0.6, c * 0.2], None);
            o.cyl(f, Prim::Tube, Finish::Plate, [0.0, 0.0, c * 0.675], Axis::Out, s * 0.3, c * 0.65, None);
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [0.0, 0.0, c * 0.38], Axis::Out, s * 0.22, c * 0.06, None);
        }
        "laser_link" => {
            let (s, r) = (a.min(b), (b * 0.28).min(c * 0.3));
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.05], [a, b, c * 0.1], None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, c * 0.2], Axis::Out, s * 0.2, c * 0.2, None);
            for e in [-1.0, 1.0] {
                o.bx(f, Finish::Frame, [0.0, e * b * 0.35, c * 0.5], [a * 0.2, b * 0.1, c * 0.4], None);
            }
            o.cyl(f, Prim::Cyl, Finish::Plate, [-a * 0.02, 0.0, c * 0.7], Axis::Along, r, a * 0.96, None);
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [a * 0.48, 0.0, c * 0.7], Axis::Along, r * 0.8, a * 0.04, None);
        }
        "power_coupling" => {
            let s = a.min(b);
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.1], [a, b, c * 0.2], None);
            o.bx(f, Finish::Plate, [0.0, 0.0, c * 0.45], [a * 0.8, b * 0.8, c * 0.5], None);
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [0.0, 0.0, c * 0.8], Axis::Out, s * 0.28, c * 0.2, None);
            for e in [-1.0, 1.0] {
                o.cyl(f, Prim::Cyl, Finish::Frame, [e * a * 0.3, 0.0, c * 0.85], Axis::Out, s * 0.05, c * 0.3, None);
            }
        }
        "manipulator_arm" => {
            let s = a.min(b);
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.03], [a, b, c * 0.06], None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, c * 0.1], Axis::Out, s * 0.3, c * 0.08, None);
            o.bx(f, Finish::Plate, [0.0, 0.0, c * 0.32], [s * 0.25, s * 0.25, c * 0.36], None);
            o.cyl(f, Prim::Cyl, Finish::Frame, [0.0, 0.0, c * 0.52], Axis::Across, s * 0.18, b * 0.4, None);
            o.bx(f, Finish::Plate, [a * 0.1, 0.0, c * 0.72], [s * 0.2, s * 0.2, c * 0.36], None);
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [a * 0.1, 0.0, c * 0.95], Axis::Out, s * 0.15, c * 0.1, None);
        }
        "propellant_tank" => {
            let r = (b * 0.45).min(c * 0.4);
            let oz = c * 0.95 - r;
            for e in [-1.0, 1.0] {
                o.bx(f, Finish::Dark, [e * a * 0.3, 0.0, oz / 2.0], [a * 0.12, b, oz], None);
            }
            o.cyl(f, Prim::Cyl, Finish::Plate, [0.0, 0.0, oz], Axis::Along, r, a * 0.7, None);
            for e in [-1.0, 1.0] {
                o.cyl(f, Prim::Sphere, Finish::Plate, [e * a * 0.35, 0.0, oz], Axis::Along, r, a * 0.3, None);
            }
            for e in [-1.0, 1.0] {
                o.cyl(f, Prim::Tube, Finish::Frame, [e * a * 0.3, 0.0, oz], Axis::Along, r * 1.04, a * 0.04, None);
            }
            o.cyl(f, Prim::Cyl, Finish::Nozzle, [0.0, 0.0, oz + r + c * 0.025], Axis::Out, (a * 0.05).min(b * 0.08), c * 0.05, None);
        }
        "coolant_pump" => {
            let r = (b * 0.35).min(c * 0.3);
            let (oz, top, pr) = (c * 0.15 + r, c * 0.15 + 2.0 * r, (a * 0.05).min(b * 0.08));
            o.bx(f, Finish::Dark, [0.0, 0.0, c * 0.075], [a, b, c * 0.15], None);
            o.cyl(f, Prim::Cyl, Finish::Plate, [-a * 0.15, 0.0, oz], Axis::Along, r, a * 0.6, None);
            o.bx(f, Finish::Frame, [a * 0.32, 0.0, oz], [a * 0.3, b * 0.8, 2.0 * r], None);
            for e in [-1.0, 1.0] {
                o.cyl(f, Prim::Cyl, Finish::Frame, [a * 0.32, e * b * 0.25, (top + c * 0.9) / 2.0], Axis::Out, pr, c * 0.9 - top, None);
                o.cyl(f, Prim::Cyl, Finish::Nozzle, [a * 0.32, e * b * 0.25, c * 0.95], Axis::Out, pr * 1.5, c * 0.1, None);
            }
        }
        "service_bay" => {
            // a raised wall block with one recessed doorway; jambs and head eased in three steps on a quarter-cosine
            // (D-V3-57: all boxes), a lamp over the door (P-DETAIL-BAY-01)
            let dw = 4.0f64.min(a * 0.4);
            let dh = 6.0f64.min(b * 0.6);
            let y0 = -b / 2.0 + 1.0f64.min(b * 0.12);
            let y1 = y0 + dh;
            let j = 0.9f64.min(dw * 0.25).min((a - dw) / 4.0).min(b * 0.1);
            let dep = c * 0.6;
            let (xl, xr) = (-dw / 2.0 - j, dw / 2.0 + j);
            o.span(f, Finish::Plate, [-a / 2.0, xl], [-b / 2.0, b / 2.0], [0.0, c], None);
            o.span(f, Finish::Plate, [xr, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c], None);
            o.span(f, Finish::Plate, [xl, xr], [y1 + j, b / 2.0], [0.0, c], None);
            o.span(f, Finish::Plate, [xl, xr], [-b / 2.0, y0], [0.0, c], None);
            for k in 0..3 {
                let kf = k as f64;
                let th = (kf + 0.5) * PI / 6.0;
                let top = c - dep * (1.0 - th.cos());
                o.span(f, Finish::Plate, [xl + kf * j / 3.0, xl + (kf + 1.0) * j / 3.0], [y0, y1 + j], [0.0, top], None);
                o.span(f, Finish::Plate, [xr - (kf + 1.0) * j / 3.0, xr - kf * j / 3.0], [y0, y1 + j], [0.0, top], None);
                o.span(f, Finish::Plate, [-dw / 2.0, dw / 2.0], [y1 + j - (kf + 1.0) * j / 3.0, y1 + j - kf * j / 3.0], [0.0, top], None);
            }
            o.span(f, Finish::Dark, [-dw / 2.0, dw / 2.0], [y0, y1], [0.0, c - dep], None);
            o.span(f, Finish::Frame, [-0.04, 0.04], [y0, y1], [c - dep, c - dep + 0.04], None);
            o.span(f, Finish::Glow, [-dw * 0.4, dw * 0.4], [y1 - 0.25, y1 - 0.1], [c - dep, c - dep + 0.08], Some(glow(lit, 0xffb45a)));
        }
        "bay_gallery" => {
            // a deck on brackets with a guard rail on the `sign` edge, linking a run of service bays (P-DETAIL-BAY-01)
            let s = if p.sign < 0.0 { -1.0 } else { 1.0 };
            let ry = s * (b / 2.0 - 0.06);
            o.span(f, Finish::Plate, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [c * 0.62, c * 0.72], None);
            let (n, w) = ((a / 3.0).round().max(1.0) as usize, 0.3f64.min(a / 4.0));
            for i in 0..n {
                let x = -a / 2.0 + (i as f64 + 0.5) * a / n as f64;
                o.span(f, Finish::Dark, [x - w / 2.0, x + w / 2.0], [-b * 0.45, b * 0.45], [0.0, c * 0.62], None);
            }
            let m = (a / 2.0).round().max(1.0) as usize;
            for i in 0..m {
                let x = -a / 2.0 + (i as f64 + 0.5) * a / m as f64;
                o.span(f, Finish::Frame, [x - 0.04, x + 0.04], [ry - 0.04, ry + 0.04], [c * 0.72, c - 0.1], None);
            }
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [ry - 0.05, ry + 0.05], [c - 0.1, c], None);
        }
        "habitat_block" => {
            o.span(f, Finish::Dark, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c * 0.16], None);
            o.span(f, Finish::Plate, [-a * 0.46, a * 0.46], [-b * 0.44, b * 0.44], [c * 0.16, c * 0.58], None);
            o.span(f, Finish::Plate, [-a * 0.36, a * 0.36], [-b * 0.40, b * 0.20], [c * 0.58, c * 0.92], None);
            o.span(f, Finish::Frame, [-a * 0.30, a * 0.30], [-b * 0.34, b * 0.14], [c * 0.92, c], None);
            o.span(f, Finish::Glow, [-a * 0.42, a * 0.42], [b * 0.44, b * 0.48], [c * 0.32, c * 0.44], Some(glow(lit, 0xe8a85c)));
            o.span(f, Finish::Glow, [-a * 0.32, a * 0.32], [b * 0.20, b * 0.24], [c * 0.70, c * 0.82], Some(glow(lit, 0xe8a85c)));
        }
        "exchange_block" => {
            o.span(f, Finish::Dark, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c * 0.15], None);
            o.span(f, Finish::Plate, [-a * 0.48, -a * 0.28], [-b * 0.45, b * 0.42], [c * 0.15, c * 0.78], None);
            o.span(f, Finish::Plate, [a * 0.28, a * 0.48], [-b * 0.45, b * 0.42], [c * 0.15, c * 0.78], None);
            o.span(f, Finish::Dark, [-a * 0.28, a * 0.28], [-b * 0.45, b * 0.24], [c * 0.15, c * 0.78], None);
            o.span(f, Finish::Frame, [-a * 0.48, a * 0.48], [-b * 0.45, b * 0.45], [c * 0.78, c * 0.92], None);
            o.span(f, Finish::Plate, [-a * 0.40, a * 0.40], [-b * 0.38, b * 0.30], [c * 0.92, c], None);
            o.span(f, Finish::Glow, [-a * 0.42, a * 0.42], [b * 0.45, b * 0.49], [c * 0.80, c * 0.90], Some(glow(lit, 0xd8b46a)));
        }
        "city_walk" => {
            o.span(f, Finish::Dark, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c * 0.45], None);
            o.span(f, Finish::Plate, [-a / 2.0, a / 2.0], [-b * 0.42, b * 0.42], [c * 0.45, c * 0.72], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [-b / 2.0, -b * 0.42], [c * 0.45, c], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [b * 0.42, b / 2.0], [c * 0.45, c], None);
            o.span(f, Finish::Glow, [-a * 0.48, a * 0.48], [-b * 0.05, b * 0.05], [c * 0.72, c * 0.82], Some(glow(lit, 0xcba267)));
        }
        "garden_court" => {
            o.span(f, Finish::Dark, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c * 0.30], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [-b / 2.0, -b * 0.42], [c * 0.30, c * 0.58], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [b * 0.42, b / 2.0], [c * 0.30, c * 0.58], None);
            o.span(f, Finish::Frame, [-a / 2.0, -a * 0.42], [-b * 0.42, b * 0.42], [c * 0.30, c * 0.58], None);
            o.span(f, Finish::Frame, [a * 0.42, a / 2.0], [-b * 0.42, b * 0.42], [c * 0.30, c * 0.58], None);
            o.span(f, Finish::Plate, [-a * 0.42, a * 0.42], [-b * 0.42, b * 0.42], [c * 0.30, c * 0.52], Some(hex_linear(0x4d5d44, 1.0)));
            o.span(f, Finish::Plate, [-a * 0.24, a * 0.24], [-b * 0.24, b * 0.24], [c * 0.52, c], Some(hex_linear(0x5b6c4f, 1.0)));
        }
        "water_channel" => {
            o.span(f, Finish::Dark, [-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c * 0.35], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [-b / 2.0, -b * 0.38], [c * 0.35, c], None);
            o.span(f, Finish::Frame, [-a / 2.0, a / 2.0], [b * 0.38, b / 2.0], [c * 0.35, c], None);
            o.span(f, Finish::Plate, [-a / 2.0, a / 2.0], [-b * 0.38, b * 0.38], [c * 0.35, c * 0.78], Some(hex_linear(0x385264, 1.0)));
        }
        _ => {}
    }
}

/// An address plate's marks: FNV-1a (32 bit) over the mark's UTF-16 units (crew-detail.ts `addressHash`).
pub fn address_hash(text: &str) -> u32 {
    text.encode_utf16().fold(2166136261u32, |h, c| (h ^ c as u32).wrapping_mul(16777619))
}

fn w_ang(a: &WingLayout, u: f64) -> f64 {
    a.th + u * a.span / 2.0
}
fn w_x(a: &WingLayout, u: f64) -> f64 {
    a.x + u * a.tw
}
fn w_tan(a: &WingLayout, u: f64, r: f64) -> V3 {
    let g = w_ang(a, u);
    norm([a.tw, -r * g.sin() * a.span / 2.0, r * g.cos() * a.span / 2.0])
}

pub fn wing_frame(a: &WingLayout, u: f64, face: &str, across: f64, sign: f64) -> M4 {
    let ang = w_ang(a, u);
    let t = w_tan(a, u, a.r);
    if face == "side" {
        let n = norm([sign - sign * t[0] * t[0], -sign * t[0] * t[1], -sign * t[0] * t[2]]);
        return basis(t, n, radial((a.r_in + a.r_out) / 2.0 + across, ang, w_x(a, u) + sign * a.w / 2.0));
    }
    let f = if face == "inner" { -1.0 } else { 1.0 };
    basis(t, [0.0, f * ang.cos(), f * ang.sin()], radial(if f < 0.0 { a.r_in } else { a.r_out }, ang, w_x(a, u) + across))
}
/// A plant module's surface frame (crew-detail.ts `plantFrame`): e1 along the spine, e3 out of the face.
pub fn plant_frame(p: &PlantLayout, m: &PlantModuleLayout, u: f64, face: &str, across: f64, sign: f64) -> M4 {
    let (a, x) = (m.angle, p.xc + u * (p.x1 - p.x0) / 2.0);
    if face == "side" {
        return basis(XAX, [0.0, -sign * a.sin(), sign * a.cos()], plant_point(a, x, (p.r_in + p.r_out) / 2.0 + across, sign * p.half_width));
    }
    let f = if face == "inner" { -1.0 } else { 1.0 };
    basis(XAX, [0.0, f * a.cos(), f * a.sin()], plant_point(a, x, if f < 0.0 { p.r_in } else { p.r_out }, across))
}

/// The face a wing or plant part stands on.
enum Surface<'a> {
    Wing(&'a WingLayout),
    Plant(&'a PlantLayout, &'a PlantModuleLayout),
}
impl Surface<'_> {
    fn frame(&self, u: f64, face: &str, across: f64, sign: f64) -> M4 {
        match self {
            Surface::Wing(a) => wing_frame(a, u, face, across, sign),
            Surface::Plant(p, m) => plant_frame(p, m, u, face, across, sign),
        }
    }
    /// (width, r_in, r_out)
    fn box_(&self) -> (f64, f64, f64) {
        match self {
            Surface::Wing(a) => (a.w, a.r_in, a.r_out),
            Surface::Plant(p, _) => (2.0 * p.half_width, p.r_in, p.r_out),
        }
    }
}

pub fn axis_frame(r: f64, ang_deg: f64, x: f64) -> M4 {
    let ang = ang_deg * DEG;
    basis(XAX, [0.0, ang.cos(), ang.sin()], radial(r, ang, x))
}

/// The 33 kinds the crew publishes (builder model/src/detail.ts), all drawn (P-CREWDETAIL-02).
pub const KINDS: [&str; 33] = [
    "hull_rib", "plating_band", "window_row", "antenna", "sensor_dish", "radiator_fin", "docking_port", "thruster", "truss", "beacon", "conduit", "hatch",
    "vent_grille", "edge_light", "status_light", "gyro_housing", "address_plate", "hull_camera", "grapple_fixture", "robot_rail",
    "star_tracker", "laser_link", "power_coupling", "manipulator_arm", "propellant_tank", "coolant_pump",
    "service_bay", "bay_gallery",
    "habitat_block", "exchange_block", "city_walk", "garden_court", "water_channel",
];

/// Every part of every file, placed and built (crew-detail.ts `layoutDetails`). Pure.
pub fn layout_details(l: &CrewLayout, details: &[DetailFile], lengths: &HashMap<String, f64>) -> DetailLayout {
    let mut inst = Vec::new();
    let (mut built, mut skipped) = (0, 0);
    let wings: HashMap<&str, &WingLayout> = l.wings.iter().map(|w| (w.id.as_str(), w)).collect();
    let (spine_r, hub_r, hub_xc) = (l.spine.2, l.hub.r, (l.hub.x0 + l.hub.x1) / 2.0);
    let segmented = |k: &str| matches!(k, "plating_band" | "window_row" | "conduit" | "truss" | "radiator_fin" | "edge_light" | "robot_rail" | "bay_gallery" | "city_walk" | "water_channel");
    let wrapped = |k: &str| matches!(k, "plating_band");
    for d in details {
        let wing_id = d.area.strip_prefix("wing:").filter(|s| !s.is_empty());
        let a = wing_id.and_then(|id| wings.get(id).copied());
        if wing_id.is_some() && a.is_none() {
            continue;
        }
        // plant:<n>, n 1..6 digits (the TypeScript's /^plant:(\d{1,6})$/): module section n
        let plant_n = d.area.strip_prefix("plant:").filter(|s| (1..=6).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())).map(|s| s.parse::<u32>().unwrap());
        let module = plant_n.and_then(|n| l.plant.as_ref().and_then(|p| p.modules.iter().find(|m| m.section == n).map(|m| (p, m))));
        if plant_n.is_some() && module.is_none() {
            continue;
        }
        let surf = match (a, module) {
            (Some(a), _) => Some((Surface::Wing(a), lengths.get(&a.id).copied().unwrap_or(a.r * a.span) / 2.0)),
            (None, Some((p, m))) => Some((Surface::Plant(p, m), (p.x1 - p.x0) / 2.0)),
            _ => None,
        };
        for p in &d.parts {
            if !KINDS.contains(&p.kind.as_str()) {
                continue; // the TS parse never passes one
            }
            let size = [0, 1, 2].map(|i| (if p.size[i].is_finite() { p.size[i] } else { 0.0 }).clamp(0.05, 200.0));
            let mut o = Out(&mut inst);
            if let Some((sf, half)) = &surf {
                let (half, (w, r_in, r_out)) = (*half, sf.box_());
                let u = p.u.clamp(-1.0, 1.0);
                if p.kind == "hull_rib" {
                    let (t, so, depth) = (size[0], size[2], r_out - r_in);
                    build_kind(&mut o, &sf.frame(u, "inner", 0.0, 1.0), p, [t, w + 2.0 * so, so], p.lit, 0);
                    build_kind(&mut o, &sf.frame(u, "outer", 0.0, 1.0), p, [t, w + 2.0 * so, so], p.lit, 0);
                    for s in [-1.0, 1.0] {
                        build_kind(&mut o, &sf.frame(u, "side", 0.0, s), p, [t, depth, so], p.lit, 0);
                    }
                    built += 1;
                    continue;
                }
                let face = match p.face.as_deref() {
                    Some("inner") => "inner",
                    Some("side") => "side",
                    _ => "outer",
                };
                let n = if segmented(&p.kind) { (size[0] / 6.0).ceil().max(1.0) as usize } else { 1 };
                let seg = size[0] / n as f64;
                for k in 0..n {
                    let uk = (u * half - size[0] / 2.0 + (k as f64 + 0.5) * seg) / half;
                    build_kind(&mut o, &sf.frame(uk, face, p.across, p.sign), p, [seg, size[1], size[2]], p.lit, k);
                }
                built += 1;
            } else if d.area == "spine" || d.area == "hub" {
                let r = if d.area == "hub" { hub_r } else { spine_r };
                let x = p.x + if d.area == "hub" { hub_xc } else { 0.0 };
                if p.kind == "hull_rib" {
                    let (nb, so) = (24, size[2]);
                    let len = 2.0 * PI * (r + so / 2.0) / nb as f64 * 1.04;
                    for k in 0..nb {
                        build_kind(&mut o, &axis_frame(r, k as f64 * 360.0 / nb as f64, x), p, [size[0], len, so], p.lit, 0);
                    }
                    built += 1;
                    continue;
                }
                let n = if wrapped(&p.kind) { (size[1] / 4.0).ceil().max(1.0) as usize } else { 1 };
                let w = size[1] / n as f64;
                for k in 0..n {
                    build_kind(&mut o, &axis_frame(r, p.angle + ((k as f64 + 0.5) * w - size[1] / 2.0) / r / DEG, x), p, [size[0], w, size[2]], p.lit, k);
                }
                built += 1;
            } else {
                skipped += 1;
            }
        }
    }
    DetailLayout { instances: inst, built, skipped }
}

/// P-CREWDETAIL-02 on generated parts (proptest): every kind the crew publishes is drawn with at least the
/// fewest pieces its builder makes (`MIN_PIECES`, the same table as `minPieces` in
/// verification/lean/Verification/CrewDetail.lean), every piece finite. PROPTEST_CASES sets the case count
/// (default 1000); CREWDETAIL_SEED the seed (printed). In the crate's unit tests (see crew_labels.rs).
#[cfg(test)]
mod props {
    use super::{address_hash, build_kind, DetailPart, Out, KINDS, M4};
    use proptest::prelude::*;
    use proptest::test_runner::RngSeed;

    const MIN_PIECES: [(&str, usize); 33] = [
        ("hull_rib", 2), ("plating_band", 1), ("window_row", 2), ("antenna", 6), ("sensor_dish", 5), ("radiator_fin", 4), ("docking_port", 5), ("thruster", 5), ("truss", 9), ("beacon", 2), ("conduit", 3), ("hatch", 6),
        ("vent_grille", 6), ("edge_light", 2), ("status_light", 2), ("gyro_housing", 7), ("address_plate", 4), ("hull_camera", 4), ("grapple_fixture", 7), ("robot_rail", 4),
        ("star_tracker", 4), ("laser_link", 6), ("power_coupling", 5),
        ("manipulator_arm", 6), ("propellant_tank", 8), ("coolant_pump", 7),
        ("service_bay", 16), ("bay_gallery", 4),
        ("habitat_block", 6), ("exchange_block", 7), ("city_walk", 5), ("garden_court", 7), ("water_channel", 4),
    ];
    const ID: M4 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

    fn seed() -> u64 {
        let s = std::env::var("CREWDETAIL_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(20261207);
        eprintln!("[crew_detail::props] seed = {s}");
        s
    }
    fn cases() -> u32 {
        std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(1000)
    }

    #[test]
    fn every_kind_has_a_minimum() {
        assert_eq!(MIN_PIECES.len(), KINDS.len());
        for k in KINDS {
            assert!(MIN_PIECES.iter().any(|(m, n)| *m == k && *n > 0), "{k} has no minimum");
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: cases(), rng_seed: RngSeed::Fixed(seed()), ..ProptestConfig::default() })]

        /// P-CREWDETAIL-02: a part of any of the 28 kinds, any size the layout passes (0.05..200 m), any
        /// light, any label, is drawn with at least its fewest pieces, all finite.
        #[test]
        fn every_kind_is_drawn(k in 0usize..KINDS.len(), a in 0.05f64..200.0, b in 0.05f64..200.0, c in 0.05f64..200.0, lit in 0.0f64..1.0, seg in 0usize..40, mark in ".{0,40}") {
            let (kind, min) = MIN_PIECES[k];
            let p = DetailPart { kind: kind.into(), size: [a, b, c], lit, u: 0.0, across: 0.0, face: None, sign: 1.0, x: 0.0, angle: 0.0, mark };
            let mut v = Vec::new();
            build_kind(&mut Out(&mut v), &ID, &p, [a, b, c], lit, seg);
            prop_assert!(v.len() >= min, "{kind}: {} pieces, want at least {min}", v.len());
            for i in &v {
                prop_assert!(i.m.iter().chain(i.color.iter()).all(|x| x.is_finite()), "{kind}: a non-finite piece");
            }
        }

        /// P-DETAIL-BAY-01: a service bay of any size in its domain (a 0.2..24, b 0.35..16, c 0.14..6) is exactly 16 boxes,
        /// each finite, positive and inside the part's box; the 14 wall pieces do not overlap.
        #[test]
        fn service_bay_in_its_box(a in 0.2f64..=24.0, b in 0.35f64..=16.0, c in 0.14f64..=6.0) {
            if let Err(e) = bay_envelope("service_bay", a, b, c, 1.0) { prop_assert!(false, "{}", e); }
        }

        /// P-DETAIL-BAY-01: a bay gallery (one segment) of any size in its domain (a 0.08..120, b 0.11..3, c 0.36..6),
        /// either rail edge, is at least 4 boxes, each finite, positive and inside the part's box.
        #[test]
        fn bay_gallery_in_its_box(a in 0.08f64..=120.0, b in 0.11f64..=3.0, c in 0.36f64..=6.0, s in prop_oneof![Just(-1.0f64), Just(1.0f64)]) {
            if let Err(e) = bay_envelope("bay_gallery", a, b, c, s) { prop_assert!(false, "{}", e); }
        }

        /// P-DETAIL-CITY-01: every one of the 5 ring-interior AI city kinds is an exact count of disjoint axis-aligned boxes
        /// inside [-a/2,a/2]x[-b/2,b/2]x[0,c] for any positive size.
        #[test]
        fn city_kinds_in_their_box(idx in 0usize..5, a in 0.05f64..=140.0, b in 0.05f64..=18.0, c in 0.05f64..=16.0, lit in 0.0f64..=1.0) {
            const CITY: [(&str, usize); 5] = [
                ("habitat_block", 6), ("exchange_block", 7), ("city_walk", 5), ("garden_court", 7), ("water_channel", 4),
            ];
            let (kind, want) = CITY[idx];
            if let Err(e) = city_envelope(kind, want, a, b, c, lit) { prop_assert!(false, "{}", e); }
        }

        /// The marks of a plate depend on its label alone.
        #[test]
        fn marks_from_the_label(mark in ".{0,40}") {
            prop_assert_eq!(address_hash(&mark), address_hash(&mark.clone()));
        }

        /// P-CREWDETAIL-03: space thermal radiator wings are spaced at least max(1.5*h, 6) apart,
        /// with a single unfolded blade whenever width b < max(1.5*h, 6).
        #[test]
        fn radiator_wings_clear_spacing(a in 0.05f64..60.0, b in 0.05f64..80.0, c in 0.05f64..30.0) {
            let p = DetailPart { kind: "radiator_fin".into(), size: [a, b, c], lit: 1.0, u: 0.0, across: 0.0, face: None, sign: 1.0, x: 0.0, angle: 0.0, mark: String::new() };
            let mut v = Vec::new();
            build_kind(&mut Out(&mut v), &ID, &p, [a, b, c], 1.0, 0);
            let mut ys: Vec<f64> = v.iter().filter(|i| matches!(i.fin, super::Finish::White)).map(|i| i.m[13]).collect();
            let mh = 0.5f64.min(c * 0.2);
            let h = (c - mh).max(0.1);
            let pitch = (h * 1.5).max(6.0);
            let want = (b / pitch).floor().max(1.0) as usize;
            prop_assert_eq!(ys.len(), want);
            if b < pitch {
                prop_assert_eq!(ys.len(), 1);
            }
            ys.sort_by(|u, w| u.partial_cmp(w).unwrap());
            for w in ys.windows(2) {
                prop_assert!(w[1] - w[0] >= pitch - 1e-6, "blade gap {} < pitch {}", w[1] - w[0], pitch);
            }
        }
    }

    /// A piece as an axis-aligned box in the part's frame: Some([lo, hi]) per axis, if it is a box (identity rotation).
    fn aabb(i: &super::DetailInstance) -> Option<[[f64; 2]; 3]> {
        let m = i.m;
        if !matches!(i.prim, super::Prim::Box) || [m[1], m[2], m[4], m[6], m[8], m[9]].iter().any(|v| *v != 0.0) {
            return None;
        }
        let (s, c) = ([m[0], m[5], m[10]], [m[12], m[13], m[14]]);
        Some([0, 1, 2].map(|k| [c[k] - s[k] / 2.0, c[k] + s[k] / 2.0]))
    }
    /// P-DETAIL-BAY-01 on one built part: the piece count, every piece a finite box, positive in each axis and inside
    /// [-a/2,a/2]x[-b/2,b/2]x[0,c] (1e-9); for a service bay the pieces other than the seam and the lamp (the last two)
    /// do not overlap. Err names the first failure.
    pub(super) fn bay_envelope(kind: &str, a: f64, b: f64, c: f64, sign: f64) -> Result<(), String> {
        const TOL: f64 = 1e-9;
        let p = DetailPart { kind: kind.into(), size: [a, b, c], lit: 1.0, u: 0.0, across: 0.0, face: Some("inner".into()), sign, x: 0.0, angle: 0.0, mark: String::new() };
        let mut v = Vec::new();
        build_kind(&mut Out(&mut v), &ID, &p, [a, b, c], 1.0, 0);
        let bay = kind == "service_bay";
        if (bay && v.len() != 16) || v.len() < 4 {
            return Err(format!("{kind} [{a},{b},{c}]: {} pieces", v.len()));
        }
        let env = [[-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c]];
        let mut boxes = Vec::new();
        for (n, i) in v.iter().enumerate() {
            if !i.m.iter().chain(i.color.iter()).all(|x| x.is_finite()) {
                return Err(format!("{kind} [{a},{b},{c}] piece {n}: not finite"));
            }
            let bb = aabb(i).ok_or_else(|| format!("{kind} [{a},{b},{c}] piece {n}: not a box"))?;
            for k in 0..3 {
                if bb[k][1] - bb[k][0] <= 0.0 {
                    return Err(format!("{kind} [{a},{b},{c}] piece {n}: axis {k} not positive {:?}", bb[k]));
                }
                if bb[k][0] < env[k][0] - TOL || bb[k][1] > env[k][1] + TOL {
                    return Err(format!("{kind} [{a},{b},{c}] piece {n}: axis {k} {:?} outside {:?}", bb[k], env[k]));
                }
            }
            boxes.push(bb);
        }
        if bay {
            for x in 0..14 {
                for y in x + 1..14 {
                    let apart = (0..3).any(|k| boxes[x][k][1].min(boxes[y][k][1]) - boxes[x][k][0].max(boxes[y][k][0]) <= TOL);
                    if !apart {
                        return Err(format!("service_bay [{a},{b},{c}]: pieces {x} and {y} overlap"));
                    }
                }
            }
        }
        Ok(())
    }

    pub(super) fn city_envelope(kind: &str, want: usize, a: f64, b: f64, c: f64, lit: f64) -> Result<(), String> {
        const TOL: f64 = 1e-9;
        let p = DetailPart { kind: kind.into(), size: [a, b, c], lit, u: 0.0, across: 0.0, face: Some("inner".into()), sign: 1.0, x: 0.0, angle: 0.0, mark: String::new() };
        let mut v = Vec::new();
        build_kind(&mut Out(&mut v), &ID, &p, [a, b, c], lit, 0);
        if v.len() != want {
            return Err(format!("{kind} [{a},{b},{c}]: {} pieces, want {want}", v.len()));
        }
        let env = [[-a / 2.0, a / 2.0], [-b / 2.0, b / 2.0], [0.0, c]];
        let mut boxes = Vec::new();
        for (n, i) in v.iter().enumerate() {
            if !i.m.iter().chain(i.color.iter()).all(|x| x.is_finite()) {
                return Err(format!("{kind} [{a},{b},{c}] piece {n}: not finite"));
            }
            let bb = aabb(i).ok_or_else(|| format!("{kind} [{a},{b},{c}] piece {n}: not a box"))?;
            for k in 0..3 {
                if bb[k][1] - bb[k][0] <= 0.0 {
                    return Err(format!("{kind} [{a},{b},{c}] piece {n}: axis {k} not positive {:?}", bb[k]));
                }
                if bb[k][0] < env[k][0] - TOL || bb[k][1] > env[k][1] + TOL {
                    return Err(format!("{kind} [{a},{b},{c}] piece {n}: axis {k} {:?} outside {:?}", bb[k], env[k]));
                }
            }
            boxes.push(bb);
        }
        for x in 0..boxes.len() {
            for y in x + 1..boxes.len() {
                let apart = (0..3).any(|k| boxes[x][k][1].min(boxes[y][k][1]) - boxes[x][k][0].max(boxes[y][k][0]) <= TOL);
                if !apart {
                    return Err(format!("{kind} [{a},{b},{c}]: pieces {x} and {y} overlap"));
                }
            }
        }
        Ok(())
    }

    #[test]
    fn fnv1a_vectors() {
        assert_eq!(address_hash(""), 2166136261);
        assert_eq!(address_hash("a"), 0xe40c292c);
    }
}
