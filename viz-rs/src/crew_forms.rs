//! Each wing's module form (operator 2026-12-04; builder EXTERIOR.md; D-V3-50), a port of the crew viewer's
//! `blockForm` and its armour mounts (scene.js "the wings' hull modules"). A landed exterior block keeps its
//! exact volume; what stands in it is drawn in its wing's form: A a hab pod, B a faceted armour pod, C a stack
//! of cargo containers, D banded cylinders end to end, E an armoured hall with heat vents and a fan radiator,
//! F tanks and radiator fins. Every block stands on a dark standoff mount narrower than itself. Nothing is a
//! building and nothing is a window.
//!
//! Pure (no Bevy). The parts are in the block's own frame: x along the wing, y out of the hull from the
//! mount's foot, z across; every one inside [-L/2, L/2] x [0, H] x [-W/2, W/2] (checked by `props` below).

use crate::crew_layout::V3;

/// The primitive a form part is drawn with: a box, a 24-sided or 8-sided cylinder along x, or a 24-sided
/// disc whose axis is y (out of the hull).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FormPrim {
    Box,
    Cyl,
    Cyl8,
    Disc,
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
const CARGO: [V3; 7] = [[0.85, 0.41, 0.18], [0.18, 0.56, 0.62], [0.9, 0.85, 0.75], [0.29, 0.33, 0.39], [0.54, 0.29, 0.16], [0.75, 0.34, 0.23], [0.24, 0.48, 0.54]];
const BANDS: [V3; 4] = [[0.69, 0.38, 0.23], [0.31, 0.43, 0.54], [0.54, 0.42, 0.29], [0.42, 0.36, 0.48]];
const POD: V3 = [0.93, 0.93, 0.91];
const SHELL: V3 = [0.94, 0.93, 0.91];
const GUN: V3 = [0.29, 0.31, 0.34];
const CYAN: V3 = [0.44, 0.85, 1.0];
const AMBER: V3 = [1.0, 0.54, 0.23];
const TANK: V3 = [0.95, 0.95, 0.94];
const FIN: V3 = [0.79, 0.8, 0.82];
/// Armour tones only: light armour, white armour, mid armour, dark machine.
pub const ARMOUR: [V3; 4] = [[0.79, 0.80, 0.83], [0.92, 0.92, 0.89], [0.54, 0.57, 0.61], [0.23, 0.25, 0.27]];
/// The mount's colour (dark machine).
pub const MOUNT: V3 = [0.23, 0.25, 0.27];

fn pick<const N: usize>(list: &[V3; N], v: f64) -> V3 {
    list[((v * N as f64).floor() as usize).min(N - 1)]
}

/// The parts of one block of wing `wing` with length L, width W, height H (scene.js `blockForm`). `hh(k)` is
/// the block's hash for key k. Empty for a wing with no form (its block is drawn as the armour body).
pub fn block_form(wing: &str, l: f64, w: f64, h: f64, hh: &dyn Fn(i64) -> f64) -> Vec<FormPart> {
    let (l, w, h) = (l.max(0.2), w.max(0.2), h.max(0.2));
    let y0 = FORM_SKIRT.min(h * 0.4);
    let hy = h - y0;
    let rmax = hy.min(w) / 2.0;
    let mut out = Vec::new();
    let mut push = |prim, c: V3, s: V3, col: V3, glow: bool| out.push(FormPart { prim, c, s, col, glow });
    match wing {
        "A" => {
            // a hab pod with a light band at its middle (a gap at each end: one pod per block, not a pipe)
            let (r, cy) = (rmax * 0.92, y0 + rmax);
            push(FormPrim::Cyl, [0.0, cy, 0.0], [l - 1f64.min(l * 0.1), 2.0 * r, 2.0 * r], POD, false);
            push(FormPrim::Cyl, [0.0, cy, 0.0], [0.8f64.min(l * 0.08), 2.0 * rmax, 2.0 * rmax], CYAN, true);
        }
        "B" => {
            // a faceted armour pod, its ends lit
            let (r, cy, e) = (rmax * 0.93, y0 + rmax, 0.4f64.min(l * 0.05));
            push(FormPrim::Cyl8, [0.0, cy, 0.0], [l - 2.0 * e, 2.0 * r, 2.0 * r], SHELL, false);
            for sg in [-1.0, 1.0] {
                push(FormPrim::Cyl8, [sg * (l / 2.0 - e / 2.0), cy, 0.0], [e, 2.0 * rmax, 2.0 * rmax], CYAN, true);
            }
        }
        "C" => {
            // cargo containers stacked in rows, colour by kind of goods
            let nx = ((l / 3.1).floor().clamp(1.0, 8.0)) as usize;
            let nz = ((w / 4.8).floor().clamp(1.0, 4.0)) as usize;
            let ny = ((hy / 2.7).floor().clamp(1.0, 4.0)) as usize;
            let (cx, cz, cyh) = (l / nx as f64, w / nz as f64, hy / ny as f64);
            for i in 0..nx {
                for k in 0..nz {
                    let stack = 1 + (hh(40 + i as i64 * 7 + k as i64) * ny as f64).floor() as usize;
                    for j in 0..stack {
                        let col = pick(&CARGO, hh(60 + i as i64 * 11 + k as i64 * 3 + j as i64));
                        push(FormPrim::Box, [-l / 2.0 + (i as f64 + 0.5) * cx, y0 + (j as f64 + 0.5) * cyh, -w / 2.0 + (k as f64 + 0.5) * cz], [cx * 0.9, cyh * 0.92, cz * 0.9], col, false);
                    }
                }
            }
        }
        "D" => {
            // banded cylinder modules joined end to end
            let n = if l > 24.0 { 3 } else if l > 8.0 { 2 } else { 1 };
            let gap = if n > 1 { 0.8f64.min(l * 0.05) } else { 0.0 };
            let seg = (l - gap * (n - 1) as f64) / n as f64;
            let (r, cy, band) = (rmax * 0.92, y0 + rmax, pick(&BANDS, hh(70)));
            for i in 0..n {
                let x = -l / 2.0 + i as f64 * (seg + gap) + seg / 2.0;
                push(FormPrim::Cyl, [x, cy, 0.0], [seg, 2.0 * r, 2.0 * r], POD, false);
                let bw = 0.5f64.min(seg * 0.1);
                push(FormPrim::Cyl, [x - seg / 2.0 + bw / 2.0, cy, 0.0], [bw, 2.0 * rmax, 2.0 * rmax], band, false);
                if i < n - 1 {
                    push(FormPrim::Cyl, [x + seg / 2.0 + gap / 2.0, cy, 0.0], [gap, r, r], GUN, false);
                }
            }
        }
        "E" => {
            // an armoured hall (its chamfered body is drawn as armour), heat vents, a fan radiator on top
            for k in 0..3 {
                push(FormPrim::Box, [-l * 0.25 + k as f64 * l * 0.25, y0 + hy * 0.25, w / 2.0 - 0.03], [l * 0.16, 0.18f64.min(hy * 0.08), 0.05], AMBER, true);
            }
            let fr = l.min(w) * 0.22;
            push(FormPrim::Disc, [0.0, h - 0.05, 0.0], [2.0 * fr, 0.1, 2.0 * fr], FIN, false);
            push(FormPrim::Disc, [0.0, h - 0.08, 0.0], [2.0 * fr * 1.18, 0.04, 2.0 * fr * 1.18], AMBER, true);
        }
        "F" => {
            // two tanks along the block, radiator fins across its far end
            let (r, tl) = ((hy / 2.0).min(w / 4.0) * 0.9, l * 0.55);
            for sg in [-1.0, 1.0] {
                push(FormPrim::Cyl, [-l / 2.0 + tl / 2.0 + l * 0.03, y0 + r, sg * w / 4.0], [tl, 2.0 * r, 2.0 * r], TANK, false);
            }
            let n = ((l * 0.35 / 0.9).floor().max(1.0)) as usize;
            let slot = l * 0.35 / n as f64;
            for i in 0..n {
                push(FormPrim::Box, [l / 2.0 - l * 0.35 + (i as f64 + 0.5) * slot, y0 + hy * 0.45, 0.0], [0.12f64.min(slot * 0.5), hy * 0.9, w * 0.9], FIN, false);
            }
        }
        _ => {}
    }
    out
}

/// The tone of a block's armour body (wing E's halls are gunmetal).
pub fn armour_tone(wing: &str, hh: &dyn Fn(i64) -> f64) -> V3 {
    if wing == "E" {
        ARMOUR[if hh(36) < 0.2 { 2 } else { 3 }]
    } else {
        pick(&ARMOUR, hh(36))
    }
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
