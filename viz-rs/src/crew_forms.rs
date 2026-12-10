//! Each wing's module forms (operator 2026-12-04, 2026-12-08 and 2026-12-09; builder EXTERIOR.md; D-V3-50, D-V3-57),
//! a port of the crew viewer's `blockForm` and its armour mounts (scene.js "each wing's module forms"). A landed
//! exterior block keeps its exact volume; what stands in it is drawn as a station module. Operator 2026-12-09: "Do
//! not use cylindrical shape, instead use attached type shape": no form has a cylinder, drum, capsule or disc. Every
//! part is a box and the boxes of a block share walls, so a block reads as one mass of joined modules of different
//! heights. Each wing has three forms and a palette of hull finishes, chosen by the block's hash: A a cluster of hab
//! blocks, terraces, or segments with a ridge; B a finer armour cluster, segments, or terraces; C stacked containers,
//! crate bays, or containers under a gantry; D banded segments, a fine cluster, or terraces; E a foundry hull with
//! furnace housings and fins, a manifold slab with square heat stacks, or a press hull with side tank blocks; F two
//! tank blocks and radiator fins, a tank farm of tank blocks, or a heat exchanger. Every block stands on a dark
//! standoff mount narrower than itself. Nothing is a building and nothing is a window.
//!
//! `hull_cells` is the port of scene.js `hullCells`: the blocks that clad a wing's own shell (its two faces and its
//! two long sides), wall to wall.
//!
//! Pure (no Bevy). The parts are in the block's own frame: x along the wing, y out of the hull from the
//! mount's foot, z across; every one inside [-L/2, L/2] x [0, H] x [-W/2, W/2] (checked by `props` below).
//! `fixtures/forms-parity.json` is recorded from scene.js; `tests/forms_parity.rs` replays it.

use crate::crew_layout::V3;

/// The primitive a form part is drawn with: always a box (operator 2026-12-09).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FormPrim {
    Box,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FormPart {
    pub prim: FormPrim,
    /// Centre, in the block frame.
    pub c: V3,
    /// Full extents along x, y, z of the block frame.
    pub s: V3,
    /// sRGB, 0..1.
    pub col: V3,
    /// A light (unlit), not armour.
    pub glow: bool,
}

/// The standoff mount's height (scene.js SKIRT_H; the forms start at FORM_SKIRT, the same 0.55 m).
pub const SKIRT_H: f64 = 0.55;
const FORM_SKIRT: f64 = 0.55;
const CARGO: [V3; 7] = [[0.3, 0.3, 0.28], [0.43, 0.42, 0.38], [0.76, 0.73, 0.67], [0.22, 0.19, 0.16], [0.21, 0.21, 0.2], [0.18, 0.18, 0.17], [0.56, 0.54, 0.49]];
const BANDS: [V3; 4] = [[0.24, 0.24, 0.22], [0.42, 0.41, 0.37], [0.5, 0.46, 0.39], [0.18, 0.19, 0.17]];
// operator 2026-12-09 (D-V3-58): no white and no light grey on any surface; every base colour is from the reference
// image: sunlit sand, sand, taupe, umber, charcoal and soot, with rust and oxide red as the only accents
const POD: V3 = [0.79, 0.76, 0.7];
const SHELL: V3 = [0.75, 0.72, 0.66];
const DARK: V3 = [0.18, 0.19, 0.17];
const GUN: V3 = [0.26, 0.27, 0.25];
const CYAN: V3 = [0.2, 0.21, 0.2];
const AMBER: V3 = [0.22, 0.22, 0.21];
const TANK: V3 = [0.73, 0.7, 0.64];
const FIN: V3 = [0.6, 0.58, 0.53];
// hull finishes (names kept from D-V3-55; the tones are the image's): sand, warm titanium, umber, soot, rust, dust, oxide red, dark umber, taupe
const IVORY: V3 = [0.7, 0.67, 0.61];
const TITAN: V3 = [0.64, 0.61, 0.55];
const SLATE: V3 = [0.42, 0.41, 0.37];
const CARBON: V3 = [0.12, 0.11, 0.1];
const COPPER: V3 = [0.24, 0.24, 0.22];
const GOLD: V3 = [0.58, 0.53, 0.45];
const OXIDE: V3 = [0.16, 0.16, 0.15];
const TEAL: V3 = [0.33, 0.33, 0.3];
const STEEL: V3 = [0.54, 0.53, 0.48];
/// Armour tones only: light armour, white armour, mid armour, dark machine.
pub const ARMOUR: [V3; 4] = [[0.7, 0.67, 0.61], [0.79, 0.76, 0.7], [0.54, 0.53, 0.48], [0.18, 0.19, 0.17]];
/// The mount's colour (dark machine).
pub const MOUNT: V3 = [0.18, 0.19, 0.17];

/// A wing's hull finishes, its trim finishes (ribs, caps, belts) and its light (scene.js FINISH).
struct Finish {
    hull: &'static [V3],
    trim: &'static [V3],
    glow: V3,
}
fn finish(wing: &str) -> Option<Finish> {
    Some(match wing {
        "A" => Finish { hull: &[POD, IVORY, SLATE, TITAN, POD], trim: &[GUN, COPPER, SLATE, DARK], glow: CYAN },
        "B" => Finish { hull: &[TITAN, SHELL, CARBON, SLATE, GOLD], trim: &[DARK, GOLD, GUN, CARBON], glow: CYAN },
        "C" => Finish { hull: &CARGO, trim: &[GUN, DARK], glow: CYAN },
        "D" => Finish { hull: &[IVORY, OXIDE, POD, SLATE, TITAN], trim: &BANDS, glow: CYAN },
        "E" => Finish { hull: &[GUN, STEEL, OXIDE, GUN, TITAN], trim: &[CARBON, COPPER, DARK], glow: AMBER },
        "F" => Finish { hull: &[TANK, GOLD, TEAL, FIN, COPPER], trim: &[GUN, FIN, DARK], glow: CYAN },
        _ => return None,
    })
}

fn pick(list: &[V3], v: f64) -> V3 {
    list[((v * list.len() as f64).floor() as usize).min(list.len() - 1)]
}

/// The parts being collected for one block (the closures of scene.js `blockForm`).
struct Form<'a> {
    out: Vec<FormPart>,
    l: f64,
    w: f64,
    y0: f64,
    hy: f64,
    hull: V3,
    hull2: V3,
    trim: V3,
    glow: V3,
    hh: &'a dyn Fn(i64) -> f64,
}
impl Form<'_> {
    /// One box of the mass: x0..x1 along, z0..z1 across, from f0 to f1 of the height over the mount line.
    #[allow(clippy::too_many_arguments)]
    fn bx(&mut self, x0: f64, x1: f64, z0: f64, z1: f64, f0: f64, f1: f64, col: V3, _glow: bool) {
        // operator 2026-12-09: no lit strip on a form; every part takes the sun and the shadow
        self.out.push(FormPart { prim: FormPrim::Box, c: [(x0 + x1) / 2.0, self.y0 + self.hy * (f0 + f1) / 2.0, (z0 + z1) / 2.0], s: [x1 - x0, self.hy * (f1 - f0), z1 - z0], col, glow: false });
    }
    /// A cell's finish: mostly the block's hull, some in its second hull finish, a few in its trim.
    fn tone(&self, k: i64) -> V3 {
        let v = (self.hh)(k);
        if v < 0.18 {
            self.trim
        } else if v < 0.45 {
            self.hull2
        } else {
            self.hull
        }
    }
    /// A thin light lying on a top at height f: along x, 0.7 of the span x0..x1, in the middle of z0..z1.
    fn strip(&mut self, x0: f64, x1: f64, z0: f64, z1: f64, f: f64) {
        let (xm, zm, hx, hz) = ((x0 + x1) / 2.0, (z0 + z1) / 2.0, (x1 - x0) * 0.35, 0.06f64.min((z1 - z0) * 0.1));
        self.bx(xm - hx, xm + hx, zm - hz, zm + hz, f, f + 0.03, self.glow, true);
    }
    /// The footprint cut into cells that share their walls: split the longer side, at most `depth` times, no
    /// side under `min`.
    fn cells(&self, depth: u32, min: f64) -> Vec<[f64; 4]> {
        fn split(hh: &dyn Fn(i64) -> f64, k: &mut i64, list: &mut Vec<[f64; 4]>, min: f64, c: [f64; 4], d: u32) {
            let [x0, x1, z0, z1] = c;
            let (sx, sz) = (x1 - x0, z1 - z0);
            if d == 0 || sx.max(sz) < 2.0 * min {
                list.push(c);
                return;
            }
            let f = 0.35 + 0.3 * hh(*k);
            *k += 1;
            if sx >= sz {
                let xm = x0 + sx * f;
                split(hh, k, list, min, [x0, xm, z0, z1], d - 1);
                split(hh, k, list, min, [xm, x1, z0, z1], d - 1);
            } else {
                let zm = z0 + sz * f;
                split(hh, k, list, min, [x0, x1, z0, zm], d - 1);
                split(hh, k, list, min, [x0, x1, zm, z1], d - 1);
            }
        }
        let (mut list, mut k) = (Vec::new(), 0i64);
        split(self.hh, &mut k, &mut list, min, [-self.l / 2.0, self.l / 2.0, -self.w / 2.0, self.w / 2.0], depth);
        list
    }
    /// A cluster: every cell a box of its own height, wall to wall with its neighbours; on some a smaller box
    /// set flush into one corner of its top; one light on the highest top. `cargo`: cells in cargo colours.
    fn cluster(&mut self, depth: u32, min: f64, lo: f64, hi: f64, cargo: bool) {
        let mut best: Option<[f64; 5]> = None;
        for (i, [x0, x1, z0, z1]) in self.cells(depth, min).into_iter().enumerate() {
            let i = i as i64;
            let (f, sx, sz, u) = (lo + (hi - lo) * (self.hh)(16 + i), x1 - x0, z1 - z0, (self.hh)(48 + i));
            let col = if cargo { pick(&CARGO, (self.hh)(32 + i)) } else { self.tone(32 + i) };
            self.bx(x0, x1, z0, z1, 0.0, f, col, false);
            let mut top = [x0, x1, z0, z1, f];
            if u > 0.55 && sx.min(sz) > 1.2 {
                let f2 = 0.97f64.min(f + 0.1 + 0.2 * (self.hh)(64 + i));
                let ax = if u > 0.775 { x0 } else { x1 - sx * 0.6 };
                let az = if (self.hh)(80 + i) < 0.5 { z0 } else { z1 - sz * 0.6 };
                self.bx(ax, ax + sx * 0.6, az, az + sz * 0.6, f, f2, self.trim, false);
                top = [ax, ax + sx * 0.6, az, az + sz * 0.6, f2];
            }
            if best.is_none_or(|b| top[4] > b[4]) {
                best = Some(top);
            }
        }
        if let Some(b) = best {
            self.strip(b[0], b[1], b[2], b[3], b[4]);
        }
    }
    /// Terraces: a slab over the whole footprint, a second deck flush with one end and one side, a third on that.
    fn terrace(&mut self) {
        let (l, w) = (self.l, self.w);
        let e = (self.hh)(64) < 0.5;
        let x2 = if e { [-l / 2.0, -l / 2.0 + l * 0.68] } else { [l / 2.0 - l * 0.68, l / 2.0] };
        let x3 = if e { [-l / 2.0, -l / 2.0 + l * 0.36] } else { [l / 2.0 - l * 0.36, l / 2.0] };
        let x4 = if e { [l / 2.0 - l * 0.3, l / 2.0] } else { [-l / 2.0, -l / 2.0 + l * 0.3] };
        self.bx(-l / 2.0, l / 2.0, -w / 2.0, w / 2.0, 0.0, 0.4, self.hull, false);
        self.bx(x2[0], x2[1], -w / 2.0, w * 0.2, 0.4, 0.7, self.hull2, false);
        self.bx(x3[0], x3[1], -w / 2.0, -w * 0.05, 0.7, 0.95, self.hull, false);
        self.bx(x4[0], x4[1], w * 0.2, w / 2.0, 0.4, 0.55, self.trim, false);
        self.strip(x3[0], x3[1], -w / 2.0, -w * 0.05, 0.95);
    }
    /// Segments: slabs across the whole width, wall to wall along the block, each its own height; a ridge down
    /// the middle ties them; `band` puts a collar in the trim at the head of each segment.
    fn segments(&mut self, band: bool) {
        const STEP: [f64; 4] = [0.55, 0.8, 0.68, 0.92];
        let (l, w) = (self.l, self.w);
        let n = ((l / 2.4).floor().clamp(1.0, 12.0)) as usize;
        let slot = l / n as f64;
        for i in 0..n {
            let x0 = -l / 2.0 + i as f64 * slot;
            let f = STEP[(((self.hh)(16 + i as i64) * 4.0).floor() as usize).min(3)];
            let col = if band { self.hull } else { self.tone(32 + i as i64) };
            self.bx(x0, x0 + slot, -w / 2.0, w / 2.0, 0.0, f, col, false);
            if band {
                self.bx(x0, x0 + 0.5f64.min(slot * 0.12), -w / 2.0, w / 2.0, f, f + 0.03, self.trim, false);
            }
        }
        self.bx(-l * 0.4, l * 0.4, -w * 0.12, w * 0.12, 0.0, 0.97, self.hull2, false);
        self.strip(-l * 0.4, l * 0.4, -w * 0.12, w * 0.12, 0.97);
    }
}

/// The parts of one block of wing `wing` with length L, width W, height H (scene.js `blockForm`). `hh(k)` is
/// the block's hash for key k. Empty for a wing with no form (its block is drawn as the armour body).
pub fn block_form(wing: &str, l: f64, w: f64, h: f64, hh: &dyn Fn(i64) -> f64) -> Vec<FormPart> {
    let (l, w, h) = (l.max(0.2), w.max(0.2), h.max(0.2));
    let Some(fin) = finish(wing) else { return Vec::new() };
    let y0 = FORM_SKIRT.min(h * 0.4);
    let hy = h - y0;
    let (hull, hull2, trim, kind) = (pick(fin.hull, hh(91)), pick(fin.hull, hh(93)), pick(fin.trim, hh(92)), ((hh(90) * 3.0).floor() as usize).min(2));
    let mut f = Form { out: Vec::new(), l, w, y0, hy, hull, hull2, trim, glow: fin.glow, hh };
    match wing {
        // hab blocks
        "A" => match kind {
            0 => f.cluster(3, 1.2, 0.5, 0.9, false),
            1 => f.terrace(),
            _ => f.segments(false),
        },
        // office armour: a finer, lower cluster
        "B" => match kind {
            0 => f.cluster(4, 0.9, 0.45, 0.75, false),
            1 => f.segments(false),
            _ => f.terrace(),
        },
        // cargo: colour by kind of goods
        "C" => {
            if kind == 1 {
                f.cluster(4, 1.0, 0.4, 0.9, true); // crate bays
            } else {
                // containers stacked in rows, under a gantry on some blocks
                let gantry = kind == 2 && hy > 1.6;
                let fc = if gantry { (hy - 0.4) / hy } else { 1.0 };
                let pw = if gantry { 0.3f64.min(l * 0.04) } else { 0.0 };
                let lc = l - 2.0 * pw;
                let nx = ((lc / 3.1).floor().clamp(1.0, 8.0)) as usize;
                let nz = ((w / 4.8).floor().clamp(1.0, 4.0)) as usize;
                let ny = ((hy * fc / 2.7).floor().clamp(1.0, 4.0)) as usize;
                let (cx, cz) = (lc / nx as f64, w / nz as f64);
                for i in 0..nx {
                    for k in 0..nz {
                        let stack = 1 + (hh(40 + i as i64 * 7 + k as i64) * ny as f64).floor() as usize;
                        let (x0, z0) = (-lc / 2.0 + i as f64 * cx, -w / 2.0 + k as f64 * cz);
                        for j in 0..stack {
                            let col = pick(&CARGO, hh(60 + i as i64 * 11 + k as i64 * 3 + j as i64));
                            f.bx(x0, x0 + cx, z0, z0 + cz, fc * j as f64 / ny as f64, fc * (j as f64 + 1.0) / ny as f64, col, false);
                        }
                    }
                }
                if gantry {
                    f.bx(-l / 2.0, -l / 2.0 + pw, -w / 2.0, w / 2.0, 0.0, 1.0, trim, false);
                    f.bx(l / 2.0 - pw, l / 2.0, -w / 2.0, w / 2.0, 0.0, 1.0, trim, false);
                    let bz = 0.25f64.min(w * 0.1);
                    f.bx(-l / 2.0 + pw, l / 2.0 - pw, -bz, bz, 1.0 - 0.3 / hy, 1.0, trim, false);
                }
            }
        }
        // hab blocks, banded
        "D" => match kind {
            0 => f.segments(true),
            1 => f.cluster(4, 0.9, 0.4, 0.8, false),
            _ => f.terrace(),
        },
        "E" => match kind {
            0 => {
                // a foundry: the hull, a furnace housing with a lit mouth at each end, radiator fins on its back
                f.bx(-l * 0.42, l * 0.42, -w / 2.0, w / 2.0, 0.0, 0.7, hull, false);
                for sg in [-1.0, 1.0] {
                    let (a, c, d) = (sg * l * 0.42, sg * l * 0.485, sg * l * 0.5);
                    f.bx(a.min(c), a.max(c), -w * 0.35, w * 0.35, 0.0, 0.5, CARBON, false);
                    f.bx(c.min(d), c.max(d), -w * 0.15, w * 0.15, 0.12, 0.38, AMBER, true);
                }
                let n = ((l * 0.6 / 0.8).floor().clamp(1.0, 14.0)) as usize;
                let slot = l * 0.6 / n as f64;
                let fw = 0.06f64.min(slot * 0.25);
                for i in 0..n {
                    let x = -l * 0.3 + (i as f64 + 0.5) * slot;
                    f.bx(x - fw, x + fw, -w * 0.25, w * 0.25, 0.7, 0.9, FIN, false);
                }
                f.bx(-l * 0.3, l * 0.3, -w * 0.03, w * 0.03, 0.7, 0.73, AMBER, true);
            }
            1 => {
                // a manifold with heat stacks: a slab, square stacks on it, a duct between them
                let n = if l > 2.4 * w { 3 } else if l > 1.4 * w { 2 } else { 1 };
                let slot = l / n as f64;
                let d = slot.min(w) * 0.8;
                f.bx(-l / 2.0, l / 2.0, -w / 2.0, w / 2.0, 0.0, 0.25, hull, false);
                if n > 1 {
                    f.bx(-l / 2.0 + slot / 2.0, l / 2.0 - slot / 2.0, -w * 0.2, w * 0.2, 0.25, 0.45, trim, false);
                }
                for i in 0..n {
                    let x = -l / 2.0 + (i as f64 + 0.5) * slot;
                    let ft = if i % 2 == 1 { 0.75 } else { 0.95 };
                    f.bx(x - d / 2.0, x + d / 2.0, -d / 2.0, d / 2.0, 0.25, ft, hull2, false);
                    f.bx(x - d * 0.25, x + d * 0.25, -d * 0.06, d * 0.06, ft, ft + 0.03, AMBER, true);
                }
            }
            _ => {
                // a press: the hull, a low tank block along each side, a housing at each end
                f.bx(-l * 0.45, l * 0.45, -w * 0.25, w * 0.25, 0.0, 0.9, hull, false);
                for sg in [-1.0, 1.0] {
                    let (za, zb, xa, xb) = (sg * w * 0.25, sg * w / 2.0, sg * l * 0.45, sg * l / 2.0);
                    f.bx(-l * 0.35, l * 0.35, za.min(zb), za.max(zb), 0.0, 0.5, trim, false);
                    f.bx(xa.min(xb), xa.max(xb), -w * 0.17, w * 0.17, 0.0, 0.6, CARBON, false);
                }
                f.bx(-l * 0.2, l * 0.2, -w * 0.025, w * 0.025, 0.9, 0.96, AMBER, true);
            }
        },
        "F" => match kind {
            0 => {
                // two tank blocks side by side, radiator fins across the far end
                f.bx(-l * 0.47, l * 0.08, -w / 2.0, 0.0, 0.0, 0.8, hull, false);
                f.bx(-l * 0.47, l * 0.08, 0.0, w / 2.0, 0.0, 0.62, hull2, false);
                let n = ((l * 0.35 / 0.9).floor().max(1.0)) as usize;
                let slot = l * 0.35 / n as f64;
                let fw = 0.06f64.min(slot * 0.25);
                f.bx(l * 0.08, l / 2.0, -w * 0.45, w * 0.45, 0.0, 0.12, trim, false);
                for i in 0..n {
                    let x = l * 0.15 + (i as f64 + 0.5) * slot;
                    f.bx(x - fw, x + fw, -w * 0.45, w * 0.45, 0.12, 0.9, FIN, false);
                }
            }
            1 => f.cluster(3, 1.3, 0.5, 0.92, false), // a tank farm of tank blocks
            _ => {
                // a heat exchanger: plates across a core block
                let n = ((l / 0.7).floor().clamp(2.0, 24.0)) as usize;
                let slot = l * 0.9 / n as f64;
                let fw = 0.05f64.min(slot * 0.2);
                f.bx(-l * 0.49, l * 0.49, -w * 0.15, w * 0.15, 0.0, 0.8, hull, false);
                for i in 0..n {
                    let x = -l * 0.45 + (i as f64 + 0.5) * slot;
                    f.bx(x - fw, x + fw, -w * 0.48, w * 0.48, 0.0, 0.98, if i % 4 == 0 { trim } else { FIN }, false);
                }
            }
        },
        _ => {}
    }
    f.out
}

/// One block of a wing's hull cladding (scene.js `hullCells`): s0..s1 m along the surface, d0..d1 m across it,
/// `h` m high off it; `tone` 0 the wing's plating, 1 a darker plate, 2 a lighter plate, 3 the wing's second
/// finish, 4 a dark recess (a conduit channel, the lowest).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HullCell {
    pub s0: f64,
    pub s1: f64,
    pub d0: f64,
    pub d1: f64,
    pub h: f64,
    pub tone: u8,
}

const HULL_STEP: [f64; 4] = [0.25, 0.4, 0.62, 1.0];
/// How high the blocks stand off a wing's face, and off its long side (scene.js HULL.FACE_TALL, SIDE_TALL; m).
pub const FACE_TALL: f64 = 0.5;
pub const SIDE_TALL: f64 = 1.6;

/// The surface S m along by D m across cut into bands across and cells along, so every point of it is under
/// exactly one cell (operator 2026-12-09: the wing's own shell is clad in attached blocks, no smooth band and no
/// round rail). No cell stands higher than `tall`.
pub fn hull_cells(s_len: f64, d_len: f64, hh: &dyn Fn(i64) -> f64, tall: f64) -> Vec<HullCell> {
    let (s_len, d_len) = (if s_len.is_finite() { s_len.max(0.2) } else { 0.2 }, if d_len.is_finite() { d_len.max(0.2) } else { 0.2 });
    let nb = ((d_len / 4.5).round().clamp(1.0, 12.0)) as i64;
    let edge = |j: i64| if j <= 0 { 0.0 } else if j >= nb { d_len } else { (j as f64 + (hh(j) - 0.5) * 0.6) * d_len / nb as f64 };
    let (mut out, mut k) = (Vec::new(), 16i64);
    for j in 0..nb {
        let (d0, d1) = (edge(j), edge(j + 1));
        let mut s = 0.0;
        while s < s_len {
            let len = 3.0 + 6.0 * hh(k);
            let s1 = if s_len - (s + len) < 3.0 { s_len } else { s + len };
            let (v, w) = (hh(k + 1), hh(k + 2));
            k += 3;
            let tone: u8 = if v < 0.1 { 4 } else if v < 0.24 { 3 } else if v < 0.42 { 1 } else if v < 0.58 { 2 } else { 0 };
            let h = if tone == 4 { tall * 0.12 } else { tall * HULL_STEP[((w * 4.0).floor() as usize).min(3)] };
            out.push(HullCell { s0: s, s1, d0, d1, h, tone });
            s = s1;
        }
    }
    out
}

/// The tone of a block's armour body (a wing with no form).
pub fn armour_tone(hh: &dyn Fn(i64) -> f64) -> V3 {
    pick(&ARMOUR, hh(36))
}

/// The triangles of a chamfered box (scene.js `rbGeometry(1)` placed by `rbPlace`): centre `pos`, axes `basis`
/// (columns: along, out, across), full extents `size`, 45° cuts of `rad` (at most 0.45 of the smallest side).
pub fn chamfer_box_tris(pos: V3, basis: [V3; 3], size: V3, rad: f64, out: &mut Vec<[V3; 3]>) {
    let r = rad.min(0.45 * size[0].min(size[1]).min(size[2]));
    // one axis of a face's 4 x 4 grid: [sign, offset before normalising]
    let axis = |j: usize| -> (f64, f64) {
        match j {
            0 => (-1.0, -1.0),
            1 => (-1.0, 0.0),
            2 => (1.0, 0.0),
            _ => (1.0, 1.0),
        }
    };
    let place = |sg: V3, o: V3| -> V3 {
        let local = [0, 1, 2].map(|i| sg[i] * (size[i] / 2.0 - r).max(0.0) + o[i] * r);
        [0, 1, 2].map(|k| pos[k] + basis[0][k] * local[0] + basis[1][k] * local[1] + basis[2][k] * local[2])
    };
    for (na, ua, va) in [(0usize, 1usize, 2usize), (1, 2, 0), (2, 0, 1)] {
        for s in [-1.0, 1.0] {
            let mut grid = [[[0.0; 3]; 4]; 4];
            for (i, row) in grid.iter_mut().enumerate() {
                for (j, cell) in row.iter_mut().enumerate() {
                    let ((su, au), (sv, av)) = (axis(i), axis(j));
                    let (mut sg, mut a) = ([0.0; 3], [0.0; 3]);
                    sg[na] = s;
                    a[na] = s;
                    sg[ua] = su;
                    a[ua] = au;
                    sg[va] = sv;
                    a[va] = av;
                    let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
                    *cell = place(sg, [a[0] / l, a[1] / l, a[2] / l]);
                }
            }
            for i in 0..3 {
                for j in 0..3 {
                    let (a, b, c, d) = (grid[i][j], grid[i + 1][j], grid[i][j + 1], grid[i + 1][j + 1]);
                    // (u, v, normal) is right-handed: this winding faces +normal; flip it on the − side
                    if s > 0.0 {
                        out.push([a, b, c]);
                        out.push([b, d, c]);
                    } else {
                        out.push([a, c, b]);
                        out.push([b, c, d]);
                    }
                }
            }
        }
    }
}

// ── the armour facade (scene.js CRUST_FS_COLOR) ──────────────────────────────
// The viewer draws a crust block's face in its shader, in metres. Here the same face is a seam texture tiled in
// metres (`side_seam`, `top_seam`, sampled at `facade_uv`) plus real parts for what glows (`facade_parts`).

/// The side seam tile (m): 3 m across (two 1.5 m panel columns) by 11.25 m high (both seam pitches repeat).
pub const SIDE_TILE: [f64; 2] = [3.0, 11.25];
/// The top seam tile (m): a 1.5 m grid.
pub const TOP_TILE: f64 = 1.5;
/// The recessed grille's dark (linear), the slats' heat glow and the edge strip's cool light (linear, as the
/// shader adds them).
const GRILLE_LIN: V3 = [0.07, 0.08, 0.10];
const SLAT_LIN: V3 = [0.37, 0.83, 0.90];
const STRIP_LIN: V3 = [0.43, 0.85, 1.0];

fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
/// scene.js `cLine`: 1 on a line every `period`, fading to 0 at `w` either side.
pub fn c_line(x: f64, period: f64, w: f64) -> f64 {
    let f = ((x / period + 0.5).rem_euclid(1.0) - 0.5).abs() * period;
    1.0 - smoothstep(0.0, w, f)
}
/// How much a side face darkens at (across, height) in metres, 0 to 0.32: vertical seams every 1.5 m, and
/// horizontal seams at two staggered pitches (2.25 m on every other column, 3.75 m on all) so no band reads as
/// a storey. The block's stagger is added to the height by `facade_uv`.
pub fn side_seam(across: f64, hgt: f64) -> f64 {
    let sv = c_line(across, 1.5, 0.035);
    let odd = ((across / 1.5).floor() * 0.5).rem_euclid(1.0) >= 0.5;
    let sh = if odd { c_line(hgt, 2.25, 0.03) } else { 0.0 }.max(c_line(hgt + 1.1, 3.75, 0.03));
    0.32 * sv.max(sh)
}
/// How much a top face darkens at (x, z) in metres, 0 to 0.22: a 1.5 m grid.
pub fn top_seam(x: f64, z: f64) -> f64 {
    0.22 * c_line(x, 1.5, 0.03).max(c_line(z, 1.5, 0.03))
}
/// Where a point `p` of a crust box of `size` (block frame, centred) on a face with normal `n` samples the seam
/// tiles: (true, side uv) or (false, top uv), in tiles. A face whose normal is mostly out of the hull (or into
/// it) reads the top grid; any other reads the side tile at (across, height + the block's stagger 0.37 m x seed).
pub fn facade_uv(p: V3, n: V3, size: V3, seed: f64) -> (bool, [f64; 2]) {
    if n[1].abs() >= 0.72 {
        return (false, [p[0] / TOP_TILE, p[2] / TOP_TILE]);
    }
    let across = if n[0].abs() > n[2].abs() { p[2] } else { p[0] };
    let hgt = p[1] + 0.5 * size[1];
    (true, [across / SIDE_TILE[0], hgt / SIDE_TILE[1] + (0.37 * seed / SIDE_TILE[1]).rem_euclid(1.0)])
}

fn srgb(c: V3) -> V3 {
    c.map(|x| if x <= 0.0031308 { 12.92 * x } else { 1.055 * x.powf(1.0 / 2.4) - 0.055 })
}

/// What glows on an armour body L x H x W with 45° cuts of `rad` (block frame: x along, y from the body's foot,
/// z across), as the viewer's shader draws it on every side face: a recessed vent grille (when H >= 2 m)
/// whose slats every 0.15 m glow with the block's `lit` (waste heat of the work behind it, not windows), and a
/// thin cool edge strip just under the top cut. Parts stand at most 0.02 m proud of a face.
pub fn facade_parts(l: f64, h: f64, w: f64, rad: f64, lit: f64) -> Vec<FormPart> {
    let mut out = Vec::new();
    let rr = rad.min(0.45 * l.min(h).min(w)).max(0.0);
    let lit = if lit.is_finite() { lit.clamp(0.0, 1.0) } else { 0.0 };
    for (on_z, sg) in [(true, 1.0), (true, -1.0), (false, 1.0), (false, -1.0)] {
        let (face_w, half) = if on_z { (l, w / 2.0) } else { (w, l / 2.0) };
        // (across, height, depth out of the face) -> the block frame, and sizes likewise
        let put = |a: f64, y: f64, d: f64| -> V3 { if on_z { [a, y, sg * (half + d)] } else { [sg * (half + d), y, a] } };
        let size = |sa: f64, sy: f64, sd: f64| -> V3 { if on_z { [sa, sy, sd] } else { [sd, sy, sa] } };
        if h >= 2.0 {
            let gw = 2.4f64.min(0.45 * face_w).min(face_w - 2.0 * rr);
            let (gh, gy) = (1.2f64.min(0.3 * h), 0.55 * h);
            if gw > 0.1 {
                out.push(FormPart { prim: FormPrim::Box, c: put(0.0, gy, -0.01), s: size(gw, gh, 0.04), col: srgb(GRILLE_LIN), glow: false });
                if lit > 0.02 {
                    let (lo, hi) = (gy - gh / 2.0, gy + gh / 2.0);
                    let col = srgb(SLAT_LIN.map(|x| x * 0.9 * lit));
                    let mut k = (lo / 0.15 - 0.5).ceil();
                    while (k + 0.5) * 0.15 <= hi {
                        let y = (k + 0.5) * 0.15;
                        if y - 0.03 >= lo && y + 0.03 <= hi {
                            out.push(FormPart { prim: FormPrim::Box, c: put(0.0, y, 0.0), s: size(gw * 0.98, 0.06, 0.04), col, glow: true });
                        }
                        k += 1.0;
                    }
                }
            }
        }
        // the edge strip: 0.12 to 0.24 m under the top, on the cut where the cut is that deep
        let len = face_w - 2.0 * rr - 0.02;
        if h >= 0.6 && len > 0.1 {
            let outer = (rr - 0.25).max(-0.01);
            let inner = (rr - 0.07).max(0.03);
            out.push(FormPart { prim: FormPrim::Box, c: put(0.0, h - 0.18, -(outer + inner) / 2.0), s: size(len, 0.12, inner - outer), col: srgb(STRIP_LIN.map(|x| x * 0.55)), glow: true });
        }
    }
    out
}

/// Every module part stays inside its block's volume, for any block size and any hash. PROPTEST_CASES sets
/// the case count (default 1000); CREWFORM_SEED the seed (printed). Not a registered property: the forms are
/// drawing (class C); this checks the stated bound of scene.js `blockForm`.
#[cfg(test)]
mod props {
    use super::*;
    use proptest::prelude::*;
    use proptest::test_runner::RngSeed;

    fn seed() -> u64 {
        let s = std::env::var("CREWFORM_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(20261207);
        eprintln!("[crew_forms::props] seed = {s}");
        s
    }
    fn cases() -> u32 {
        std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(1000)
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: cases(), rng_seed: RngSeed::Fixed(seed()), ..ProptestConfig::default() })]

        #[test]
        fn parts_stay_in_the_block(w in prop::sample::select(vec!["A", "B", "C", "D", "E", "F", "P"]), l in 0.2f64..40.0, wd in 0.2f64..20.0, h in 0.2f64..16.0, hs in prop::collection::vec(0.0f64..1.0, 64)) {
            let hh = |k: i64| hs[(k.unsigned_abs() as usize) % hs.len()];
            const EPS: f64 = 1e-9;
            for p in block_form(w, l, wd, h, &hh) {
                for (i, lim) in [(0usize, l / 2.0), (2, wd / 2.0)] {
                    prop_assert!((p.c[i].abs() + p.s[i] / 2.0) <= lim + EPS, "{w}: part {:?} leaves the block along axis {i}", p);
                }
                prop_assert!(p.c[1] - p.s[1] / 2.0 >= -EPS && p.c[1] + p.s[1] / 2.0 <= h + EPS, "{w}: part {:?} leaves the block's height", p);
                prop_assert!(p.s.iter().all(|x| *x >= 0.0 && x.is_finite()), "{w}: part {:?} has a bad size", p);
            }
        }

        /// P-VIEW-04 (operator 2026-12-09, "attached type shape"): every part is a box, and every part stands on
        /// the mount line or on another part it touches.
        #[test]
        fn a_form_is_attached(w in prop::sample::select(vec!["A", "B", "C", "D", "E", "F"]), l in 0.2f64..60.0, wd in 0.2f64..40.0, h in 0.2f64..30.0, hs in prop::collection::vec(0.0f64..1.0, 128)) {
            let hh = |k: i64| hs[(k.unsigned_abs() as usize) % hs.len()];
            const EPS: f64 = 1e-9;
            let parts = block_form(w, l, wd, h, &hh);
            prop_assert!(!parts.is_empty());
            // P-VIEW-06 (operator 2026-12-09): no white and no light grey: a surface is never both light and neutral
            for p in parts.iter().filter(|p| !p.glow) {
                let (mx, mn) = (p.col.iter().cloned().fold(0.0, f64::max), p.col.iter().cloned().fold(1.0, f64::min));
                prop_assert!(mx <= 0.82 && !(mx > 0.6 && mx - mn < 0.08), "{w}: part {:?} is white or light grey", p);
            }
            let y0 = FORM_SKIRT.min(h * 0.4);
            let (lo, hi) = (|p: &FormPart, d: usize| p.c[d] - p.s[d] / 2.0, |p: &FormPart, d: usize| p.c[d] + p.s[d] / 2.0);
            for (i, p) in parts.iter().enumerate() {
                prop_assert_eq!(p.prim, FormPrim::Box);
                let stands = (lo(p, 1) - y0).abs() <= EPS || parts.iter().enumerate().any(|(j, o)| j != i
                    && lo(o, 1) <= lo(p, 1) + EPS && hi(o, 1) >= lo(p, 1) - EPS
                    && [0usize, 2].iter().all(|&d| lo(o, d) <= hi(p, d) + EPS && hi(o, d) >= lo(p, d) - EPS));
                prop_assert!(stands, "{w}: part {i} {:?} floats", p);
            }
        }

        /// P-VIEW-05: a wing's hull blocks cover their surface wall to wall: no gap, no overlap, heights in (0, tall].
        #[test]
        fn hull_blocks_cover_their_surface(s_len in 0.2f64..900.0, d_len in 0.2f64..80.0, tall in 0.05f64..4.0, hs in prop::collection::vec(0.0f64..1.0, 128)) {
            let hh = |k: i64| hs[(k.unsigned_abs() as usize) % hs.len()];
            const EPS: f64 = 1e-9;
            let cells = hull_cells(s_len, d_len, &hh, tall);
            prop_assert!(!cells.is_empty());
            let (mut area, mut d, mut s) = (0.0, 0.0, 0.0);
            for (i, c) in cells.iter().enumerate() {
                prop_assert!(c.s1 > c.s0 && c.d1 > c.d0 && c.h > 0.0 && c.h <= tall + EPS && c.tone <= 4, "cell {i} {:?}", c);
                if c.s0 == 0.0 {
                    // a new band starts where the last ended, after the last ran to S
                    prop_assert!((c.d0 - d).abs() <= EPS && (i == 0 || (s - s_len).abs() <= EPS), "band at cell {i} {:?}", c);
                } else {
                    prop_assert!((c.s0 - s).abs() <= EPS && (c.d1 - d).abs() <= EPS, "cell {i} {:?} leaves a gap", c);
                }
                d = c.d1;
                s = c.s1;
                area += (c.s1 - c.s0) * (c.d1 - c.d0);
            }
            prop_assert!((s - s_len).abs() <= EPS && (d - d_len).abs() <= EPS);
            prop_assert!((area - s_len * d_len).abs() <= 1e-6 * (1.0 + s_len * d_len));
        }

        #[test]
        fn the_facade_stays_on_its_body(l in 0.2f64..40.0, wd in 0.2f64..20.0, h in 0.2f64..16.0, rad in 0.0f64..1.0, lit in -0.5f64..1.5) {
            const PROUD: f64 = 0.02 + 1e-9;
            let parts = facade_parts(l, h, wd, rad, lit);
            for p in &parts {
                for (i, lim) in [(0usize, l / 2.0), (2, wd / 2.0)] {
                    prop_assert!(p.c[i].abs() + p.s[i] / 2.0 <= lim + PROUD, "part {:?} stands off the body along axis {i}", p);
                }
                prop_assert!(p.c[1] - p.s[1] / 2.0 >= -1e-9 && p.c[1] + p.s[1] / 2.0 <= h + 1e-9, "part {:?} leaves the body's height", p);
                prop_assert!(p.s.iter().all(|x| *x > 0.0 && x.is_finite()) && p.col.iter().all(|x| (0.0..=1.0).contains(x)), "part {:?} is bad", p);
            }
            // the slats glow only with heat: none on a cold block, and a grille always has a slat when lit
            let slats = parts.iter().filter(|p| p.glow && p.s[1] < 0.1).count();
            let grilles = parts.iter().filter(|p| !p.glow).count();
            if lit <= 0.02 { prop_assert_eq!(slats, 0); }
            if lit > 0.02 { prop_assert!(slats >= grilles, "{slats} slats for {grilles} grilles"); }
            if h < 2.0 { prop_assert_eq!(grilles, 0); }
        }

        #[test]
        fn the_seam_tiles_repeat_without_a_break(a in -60.0f64..60.0, y in -40.0f64..40.0, k in -4i32..4) {
            let k = k as f64;
            prop_assert!((side_seam(a + k * SIDE_TILE[0], y) - side_seam(a, y)).abs() < 1e-6);
            prop_assert!((side_seam(a, y + k * SIDE_TILE[1]) - side_seam(a, y)).abs() < 1e-6);
            prop_assert!((top_seam(a + k * TOP_TILE, y + k * TOP_TILE) - top_seam(a, y)).abs() < 1e-6);
            prop_assert!((0.0..=0.32).contains(&side_seam(a, y)) && (0.0..=0.22).contains(&top_seam(a, y)));
        }

        #[test]
        fn a_chamfered_box_stays_in_its_size(l in 0.05f64..40.0, h in 0.05f64..16.0, wd in 0.05f64..20.0, rad in 0.0f64..1.0) {
            let mut t = Vec::new();
            chamfer_box_tris([0.0; 3], [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], [l, h, wd], rad, &mut t);
            prop_assert_eq!(t.len(), 6 * 9 * 2);
            for v in t.iter().flatten() {
                prop_assert!(v[0].abs() <= l / 2.0 + 1e-9 && v[1].abs() <= h / 2.0 + 1e-9 && v[2].abs() <= wd / 2.0 + 1e-9);
            }
            // every face that has area faces out (Bevy culls a counter-clockwise back face): its normal points away
            // from the centre
            for [a, b, c] in &t {
                let (u, v) = ([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
                let nm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                let area = (nm[0] * nm[0] + nm[1] * nm[1] + nm[2] * nm[2]).sqrt();
                if area > 1e-9 {
                    let g = [(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0];
                    prop_assert!(nm[0] * g[0] + nm[1] * g[1] + nm[2] * g[2] > 0.0, "a face points inward");
                }
            }
        }
    }
}
