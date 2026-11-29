//! Which Grid the crew view's camera goes to, and what a click on the far Grids is (P-CREWGRIDS-01/02).
//! Pure: no Bevy, no state between calls.
//!
//! Beside Genesis (the station the crew built), the main map shows the Moon and Mars Grids as they
//! are: forming, empty, awaiting charter — no Polis yet, nothing built. The page's Grid buttons and a
//! click on one of them move the camera; nothing else does, and a click on them never names a parcel.
//! Model: verification/lean/Verification/CrewGrids.lean.

/// The Grids the camera can go to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GridTarget {
    Genesis,
    Moon,
    Mars,
}

/// The forming Grids (drawn far from Genesis; nothing is built on them).
pub const FORMING: [GridTarget; 2] = [GridTarget::Moon, GridTarget::Mars];

impl GridTarget {
    /// The name the page sends ("genesis", "moon", "mars").
    pub fn name(self) -> &'static str {
        match self {
            GridTarget::Genesis => "genesis",
            GridTarget::Moon => "moon",
            GridTarget::Mars => "mars",
        }
    }
}

/// P-CREWGRIDS-01: the Grid a name means — only "genesis", "moon" or "mars"; anything else is none.
pub fn grid_target(name: &str) -> Option<GridTarget> {
    match name {
        "genesis" => Some(GridTarget::Genesis),
        "moon" => Some(GridTarget::Moon),
        "mars" => Some(GridTarget::Mars),
        _ => None,
    }
}

/// P-CREWGRIDS-01: where the camera aims after the page asks for `name`: that Grid, or where it was.
pub fn aim_after(current: GridTarget, name: &str) -> GridTarget {
    grid_target(name).unwrap_or(current)
}

/// What a click is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Click {
    /// A Genesis parcel (its index in the layout).
    Parcel(usize),
    /// A forming Grid (Moon or Mars): the camera goes there; no room opens.
    Grid(GridTarget),
    /// Empty space, or Genesis but no parcel.
    Nothing,
}

/// P-CREWGRIDS-02: a click. `parcel` is the Genesis parcel the ray picks (if any); `genesis_t` how far
/// along the ray it enters Genesis's bounds (if it does); `forming` how far it enters each forming
/// Grid's bounds. A parcel hit is that parcel. Otherwise the nearest forming Grid hit, if it lies
/// before Genesis along the ray (a click through Genesis is meant for Genesis). Genesis listed in
/// `forming`, and hits at a distance that is not a number, are ignored.
pub fn resolve_click(parcel: Option<usize>, genesis_t: Option<f32>, forming: &[(GridTarget, Option<f32>)]) -> Click {
    if let Some(k) = parcel {
        return Click::Parcel(k);
    }
    let mut best: Option<(GridTarget, f32)> = None;
    for &(g, t) in forming {
        let Some(t) = t else { continue };
        if g == GridTarget::Genesis || t.is_nan() {
            continue;
        }
        if best.is_none_or(|(_, b)| t < b) {
            best = Some((g, t));
        }
    }
    match (best, genesis_t) {
        (Some((g, _)), None) => Click::Grid(g),
        (Some((g, t)), Some(gt)) if t < gt => Click::Grid(g),
        _ => Click::Nothing,
    }
}

/// Where a ray `o + t·d` (d of unit length) first meets a sphere: t ≥ 0, or 0 if `o` is inside; none if it misses.
pub fn ray_sphere(o: [f32; 3], d: [f32; 3], c: [f32; 3], r: f32) -> Option<f32> {
    let oc = [o[0] - c[0], o[1] - c[1], o[2] - c[2]];
    let b = oc[0] * d[0] + oc[1] * d[1] + oc[2] * d[2];
    let cc = oc[0] * oc[0] + oc[1] * oc[1] + oc[2] * oc[2] - r * r;
    if cc <= 0.0 {
        return Some(0.0);
    }
    let disc = b * b - cc;
    if disc < 0.0 || b > 0.0 {
        return None;
    }
    Some(-b - disc.sqrt())
}

#[cfg(test)]
mod props {
    use super::{aim_after, grid_target, ray_sphere, resolve_click, Click, GridTarget, FORMING};
    use proptest::prelude::*;
    use proptest::test_runner::RngSeed;

    fn seed() -> u64 {
        let s = std::env::var("CREWGRIDS_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(20261129);
        eprintln!("[crew_grids::props] seed = {s}");
        s
    }
    fn cases() -> u32 {
        std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(1000)
    }
    fn target() -> impl Strategy<Value = GridTarget> {
        prop_oneof![Just(GridTarget::Genesis), Just(GridTarget::Moon), Just(GridTarget::Mars)]
    }
    /// Names near the real ones (case, spaces, prefixes) as well as any text.
    fn name() -> impl Strategy<Value = String> {
        prop_oneof![
            Just("genesis".to_string()),
            Just("moon".to_string()),
            Just("mars".to_string()),
            "(genesis|moon|mars|Moon|MARS| moon|mars |venus|earth|overview|spine|wing)",
            ".{0,12}",
        ]
    }
    fn dist() -> impl Strategy<Value = Option<f32>> {
        prop_oneof![Just(None), (0u32..4000).prop_map(|t| Some(t as f32 / 4.0)), Just(Some(f32::NAN))]
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: cases(), rng_seed: RngSeed::Fixed(seed()), ..ProptestConfig::default() })]

        /// P-CREWGRIDS-01: a target is only ever Genesis, Moon or Mars, each from its own name;
        /// any other input leaves the camera where it is.
        #[test]
        fn camera_targets_only_the_three_grids(cur in target(), n in name()) {
            let next = aim_after(cur, &n);
            match n.as_str() {
                "genesis" => prop_assert_eq!(next, GridTarget::Genesis),
                "moon" => prop_assert_eq!(next, GridTarget::Moon),
                "mars" => prop_assert_eq!(next, GridTarget::Mars),
                _ => { prop_assert_eq!(next, cur); prop_assert_eq!(grid_target(&n), None); }
            }
            if let Some(g) = grid_target(&n) { prop_assert_eq!(g.name(), n.as_str()); }
        }

        /// P-CREWGRIDS-02: a parcel hit is that parcel; a forming Grid only with no parcel hit, only
        /// Moon or Mars, only one the ray hit, the nearest of them, and before Genesis's bounds.
        #[test]
        fn a_click_on_genesis_is_never_a_forming_grid(parcel in prop::option::of(0usize..64), gt in dist(), hits in prop::collection::vec((target(), dist()), 0..5)) {
            let c = resolve_click(parcel, gt, &hits);
            if let Some(k) = parcel { prop_assert_eq!(c, Click::Parcel(k)); }
            let ok = |t: &Option<f32>| t.filter(|t| !t.is_nan());
            match c {
                Click::Parcel(k) => prop_assert_eq!(Some(k), parcel),
                Click::Grid(g) => {
                    prop_assert!(parcel.is_none());
                    prop_assert!(FORMING.contains(&g));
                    let t = hits.iter().filter(|(h, _)| *h == g).filter_map(|(_, t)| ok(t)).fold(f32::INFINITY, f32::min);
                    prop_assert!(t.is_finite(), "a Grid the ray did not hit");
                    for (h, u) in &hits { if *h != GridTarget::Genesis { if let Some(u) = ok(u) { prop_assert!(t <= u, "not the nearest"); } } }
                    if let Some(gt) = ok(&gt) { prop_assert!(t < gt, "behind Genesis"); }
                    if let Some(gt) = gt { prop_assert!(!(gt <= t)); }
                }
                Click::Nothing => {
                    prop_assert!(parcel.is_none());
                    let near = hits.iter().filter(|(h, _)| *h != GridTarget::Genesis).filter_map(|(_, t)| ok(t)).fold(f32::INFINITY, f32::min);
                    prop_assert!(!near.is_finite() || gt.is_some_and(|gt| gt.is_nan() || near >= gt), "a forming Grid in front of Genesis was missed");
                }
            }
        }

        /// The sphere test the click uses: a hit point lies on (or, from inside, in) the sphere.
        #[test]
        fn ray_sphere_hits_lie_on_the_sphere(o in prop::array::uniform3(-50i32..50), c in prop::array::uniform3(-50i32..50), d in prop::array::uniform3(-20i32..20), r in 1u32..30) {
            let (o, c) = (o.map(|v| v as f32), c.map(|v| v as f32));
            let l = ((d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) as f32).sqrt();
            prop_assume!(l > 0.0);
            let d = d.map(|v| v as f32 / l);
            let r = r as f32;
            if let Some(t) = ray_sphere(o, d, c, r) {
                prop_assert!(t >= 0.0);
                let p = [o[0] + d[0] * t - c[0], o[1] + d[1] * t - c[1], o[2] + d[2] * t - c[2]];
                let dd = (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt();
                prop_assert!(dd <= r + 1e-2 * r.max(1.0), "hit at {dd} from the centre, radius {r}");
            }
        }
    }

    #[test]
    fn examples() {
        assert_eq!(aim_after(GridTarget::Moon, "venus"), GridTarget::Moon);
        assert_eq!(aim_after(GridTarget::Moon, "genesis"), GridTarget::Genesis);
        assert_eq!(resolve_click(Some(3), Some(1.0), &[(GridTarget::Moon, Some(0.5))]), Click::Parcel(3));
        assert_eq!(resolve_click(None, Some(1.0), &[(GridTarget::Moon, Some(0.5)), (GridTarget::Mars, Some(0.2))]), Click::Grid(GridTarget::Mars));
        assert_eq!(resolve_click(None, Some(1.0), &[(GridTarget::Moon, Some(2.0))]), Click::Nothing);
        assert_eq!(resolve_click(None, None, &[(GridTarget::Genesis, Some(0.1))]), Click::Nothing);
        assert_eq!(ray_sphere([0.0, 0.0, -10.0], [0.0, 0.0, 1.0], [0.0; 3], 2.0), Some(8.0));
        assert_eq!(ray_sphere([0.0, 0.0, 10.0], [0.0, 0.0, 1.0], [0.0; 3], 2.0), None);
    }
}
