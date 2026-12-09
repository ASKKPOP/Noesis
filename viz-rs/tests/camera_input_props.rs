//! P-MAPCTL-01..03 on generated inputs (PROPTEST_RNG_SEED fixes the seed, PROPTEST_CASES the count).
use noesis_viz::camera_input::*;
use proptest::prelude::*;

fn cases() -> u32 {
    std::env::var("PROPTEST_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(10_000)
}
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn len(a: [f32; 3]) -> f32 {
    dot(a, a).sqrt()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases()))]

    /// P-MAPCTL-01: gentle and reversible.
    #[test]
    fn p_mapctl_01_zoom(y in -1.0e4f32..1.0e4, lines in any::<bool>()) {
        let f = zoom_factor(lines, y);
        prop_assert!(f.is_finite() && f > 0.0);
        if lines {
            prop_assert!(f <= ZOOM_PER_LINE * 1.0001 && f >= 1.0 / ZOOM_PER_LINE / 1.0001, "notch {y}: {f}");
        } else if y.abs() <= 40.0 {
            prop_assert!((f.ln()).abs() <= ZOOM_PER_PIXEL * y.abs() * 1.0001 + 1e-7, "pixels {y}: {f}");
        }
        // in, then out by the same amount, comes back
        prop_assert!((f * zoom_factor(lines, -y) - 1.0).abs() < 1e-5);
        // scrolling away from the user (y > 0) zooms in
        if y > 0.0 { prop_assert!(f < 1.0); }
        if y < 0.0 { prop_assert!(f > 1.0); }
    }

    /// P-MAPCTL-02: sideways only, in proportion to drag and distance; the world follows the pointer.
    #[test]
    fn p_mapctl_02_pan(az in -7.0f32..7.0, el in -1.3f32..1.4, dx in -500.0f32..500.0, dy in -500.0f32..500.0, dist in 1.0f32..5.0e4) {
        let (dir, right, up) = screen_axes(az, el);
        let o = pan_offset(az, el, dx, dy, dist);
        let n = len(o).max(1e-6);
        prop_assert!(dot(o, dir).abs() <= 1e-4 * n + 1e-3, "toward the camera: {o:?}");
        let want = PAN_PER_PIXEL * dist * (dx * dx + dy * dy).sqrt();
        prop_assert!((len(o) - want).abs() <= 1e-3 * want + 1e-3, "{} vs {want}", len(o));
        // dragging right moves the target left on screen (the world follows the pointer), down moves it up
        if dx.abs() > 1.0 { prop_assert!(dot(o, right) * dx < 0.0); }
        if dy.abs() > 1.0 { prop_assert!(dot(o, up) * dy > 0.0); }
    }

    /// P-MAPCTL-03: the map's arrows (a 40 px drag each, dashboard map-pan.ts): ← and → move the view
    /// along screen-right only, ↑ and ↓ along screen-up only, each its own way; any sequence of arrows ends
    /// where its net drag puts it, so opposite arrows undo each other.
    #[test]
    fn p_mapctl_03_arrows(az in -7.0f32..7.0, el in -1.3f32..1.4, dist in 1.0f32..5.0e4, seq in proptest::collection::vec(0usize..4, 0..40)) {
        const ARROWS: [(f32, f32); 4] = [(40.0, 0.0), (-40.0, 0.0), (0.0, 40.0), (0.0, -40.0)]; // ← → ↑ ↓
        let (_, right, up) = screen_axes(az, el);
        for (i, (dx, dy)) in ARROWS.iter().enumerate() {
            let o = pan_offset(az, el, *dx, *dy, dist);
            let n = len(o);
            prop_assert!(n > 0.0);
            let (along, across) = if i < 2 { (right, up) } else { (up, right) };
            prop_assert!(dot(o, across).abs() <= 1e-4 * n, "arrow {i} strays: {o:?}");
            // ← and ↓ move the target (where the view looks) against right / up; → and ↑ with them
            let want = if i == 0 || i == 3 { -1.0 } else { 1.0 };
            prop_assert!(dot(o, along) * want > 0.0, "arrow {i} goes the wrong way: {o:?}");
        }
        let mut t = [0.0f32; 3];
        let (mut nx, mut ny) = (0.0f32, 0.0f32);
        for &k in &seq {
            let (dx, dy) = ARROWS[k];
            let o = pan_offset(az, el, dx, dy, dist);
            t = [t[0] + o[0], t[1] + o[1], t[2] + o[2]];
            nx += dx;
            ny += dy;
        }
        let net = pan_offset(az, el, nx, ny, dist);
        let d = [t[0] - net[0], t[1] - net[1], t[2] - net[2]];
        prop_assert!(len(d) <= 1e-4 * dist * (seq.len() as f32 + 1.0), "{t:?} vs {net:?}");
    }
}

#[test]
fn bad_input_moves_nothing() {
    assert_eq!(zoom_factor(true, f32::NAN), 1.0);
    assert_eq!(pan_offset(0.0, 0.0, f32::INFINITY, 1.0, 10.0), [0.0; 3]);
}

/// The wheel's limits (operator 2026-12-09, "allow closer zoom"): the nearest stays outside the near clipping
/// plane (0.5) for the smallest station a layout gives (40 across), and is nearer than the old limit (0.15).
#[test]
fn zoom_limits_are_sound() {
    assert!(NEAREST * 40.0 > 0.5 * 2.0, "the nearest view is clear of the near plane");
    assert!(NEAREST < 0.15 && NEAREST > 0.0 && FARTHEST > NEAREST);
}
