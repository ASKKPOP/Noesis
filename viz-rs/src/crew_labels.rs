//! Which name labels of the crew view show (P-CREWLABEL-01/02). Pure: no Bevy, no state between
//! calls, so a still camera gives the same answer every frame (no flicker).
//!
//! Far from the station the wing, spine and hub labels fall on top of each other. The rule: go
//! through the labels best first — by rank (0 = the hub and the wings, 1 = spine sections, higher =
//! minor parts), then by their order in the list — and show a label only if its screen rectangle
//! overlaps none of the labels already shown. So no two shown labels overlap, a label is hidden only
//! for a shown label that ranks above it, and the best-ranked label always shows.
//! Model: verification/lean/Verification/CrewLabels.lean.

/// A label's rectangle on screen (pixels; x0 ≤ x1, y0 ≤ y1) and its rank (0 is the most important).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LabelBox {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
    pub rank: u8,
}

/// The hub and the wings.
pub const RANK_MAJOR: u8 = 0;
/// Spine sections.
pub const RANK_SECTION: u8 = 1;

/// Two rectangles share some area (touching edges do not count).
pub fn overlaps(a: &LabelBox, b: &LabelBox) -> bool {
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
}

/// For each label, whether it shows. Labels are taken by (rank, index); a label shows unless it
/// overlaps one already shown.
pub fn declutter(boxes: &[LabelBox]) -> Vec<bool> {
    let mut order: Vec<usize> = (0..boxes.len()).collect();
    order.sort_by_key(|&i| (boxes[i].rank, i));
    let mut shown = vec![false; boxes.len()];
    let mut kept: Vec<usize> = Vec::with_capacity(boxes.len());
    for i in order {
        if kept.iter().all(|&j| !overlaps(&boxes[i], &boxes[j])) {
            shown[i] = true;
            kept.push(i);
        }
    }
    shown
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(x0: f32, y0: f32, x1: f32, y1: f32, rank: u8) -> LabelBox {
        LabelBox { x0, y0, x1, y1, rank }
    }

    #[test]
    fn apart_labels_all_show() {
        assert_eq!(declutter(&[b(0., 0., 10., 5., 1), b(20., 0., 30., 5., 0)]), vec![true, true]);
    }

    #[test]
    fn a_section_under_a_wing_is_hidden_even_when_listed_first() {
        assert_eq!(declutter(&[b(0., 0., 10., 5., RANK_SECTION), b(5., 2., 15., 7., RANK_MAJOR)]), vec![false, true]);
    }

    #[test]
    fn equal_ranks_keep_the_earlier() {
        assert_eq!(declutter(&[b(0., 0., 10., 5., 0), b(5., 2., 15., 7., 0)]), vec![true, false]);
    }

    #[test]
    fn a_hidden_label_hides_nothing() {
        // 0 hides 1; 2 overlaps only 1, so it shows
        assert_eq!(declutter(&[b(0., 0., 10., 5., 0), b(8., 0., 18., 5., 0), b(16., 0., 26., 5., 0)]), vec![true, false, true]);
    }

    #[test]
    fn touching_edges_do_not_overlap() {
        assert_eq!(declutter(&[b(0., 0., 10., 5., 0), b(10., 0., 20., 5., 0)]), vec![true, true]);
    }

    #[test]
    fn empty() {
        assert!(declutter(&[]).is_empty());
    }
}

/// P-CREWLABEL-01/02 on generated label sets (proptest). PROPTEST_CASES sets the case count (default
/// 1000); CREWLABEL_SEED the seed (printed). In the crate's unit tests, not a test binary of its own
/// (one more Bevy-linked binary ran CI's Docker linker out of memory).
#[cfg(test)]
mod props {
    use super::{declutter, overlaps, LabelBox};
    use proptest::prelude::*;
    use proptest::test_runner::RngSeed;

    fn seed() -> u64 {
        let s = std::env::var("CREWLABEL_SEED").ok().and_then(|v| v.parse().ok()).unwrap_or(20261128);
        eprintln!("[crew_labels::props] seed = {s}");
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
}
