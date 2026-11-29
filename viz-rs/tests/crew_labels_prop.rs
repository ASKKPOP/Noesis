//! P-CREWLABEL-01/02 on the real `crew_labels::declutter` (generated label sets, proptest).
//! PROPTEST_CASES sets the case count (default 1000); CREWLABEL_SEED the seed (printed).

use noesis_viz::crew_labels::{declutter, overlaps, LabelBox};
use proptest::prelude::*;
use proptest::test_runner::RngSeed;

fn seed() -> u64 {
    let s = std::env::var("CREWLABEL_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(20261128);
    eprintln!("[crew_labels_prop] seed = {s}");
    s
}
fn cases() -> u32 {
    std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(1000)
}

/// Labels crowded into a small screen so that many overlap; quarter-pixel positions, ranks 0..3.
fn label() -> impl Strategy<Value = LabelBox> {
    (0u32..800, 0u32..400, 1u32..240, 1u32..80, 0u8..4).prop_map(|(x, y, w, h, rank)| {
        let (x0, y0) = (x as f32 / 4.0, y as f32 / 4.0);
        LabelBox { x0, y0, x1: x0 + w as f32 / 4.0, y1: y0 + h as f32 / 4.0, rank }
    })
}
fn labels() -> impl Strategy<Value = Vec<LabelBox>> {
    prop::collection::vec(label(), 0..32)
}
/// i ranks above j: a better rank, or the same rank and earlier in the list.
fn above(b: &[LabelBox], i: usize, j: usize) -> bool {
    (b[i].rank, i) < (b[j].rank, j)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), rng_seed: RngSeed::Fixed(seed()), ..ProptestConfig::default() })]

    /// P-CREWLABEL-01: no two shown labels overlap.
    #[test]
    fn shown_labels_never_overlap(b in labels()) {
        let s = declutter(&b);
        prop_assert_eq!(s.len(), b.len());
        for i in 0..b.len() {
            for j in (i + 1)..b.len() {
                prop_assert!(!(s[i] && s[j] && overlaps(&b[i], &b[j])), "{i} and {j} both shown and overlapping");
            }
        }
    }

    /// P-CREWLABEL-02: a label is hidden only if it overlaps a shown label that ranks above it.
    #[test]
    fn hidden_only_under_a_better_shown_label(b in labels()) {
        let s = declutter(&b);
        for i in 0..b.len() {
            if !s[i] {
                prop_assert!((0..b.len()).any(|j| s[j] && above(&b, j, i) && overlaps(&b[j], &b[i])), "{i} hidden for nothing");
            }
        }
    }

    /// P-CREWLABEL-02: the top-ranked label always shows.
    #[test]
    fn the_top_label_shows(b in labels()) {
        let s = declutter(&b);
        if let Some(top) = (0..b.len()).min_by_key(|&i| (b[i].rank, i)) {
            prop_assert!(s[top]);
        }
    }

    /// P-CREWLABEL-02: same input, same output (a still camera does not flicker).
    #[test]
    fn same_input_same_output(b in labels()) {
        prop_assert_eq!(declutter(&b), declutter(&b.clone()));
    }
}
