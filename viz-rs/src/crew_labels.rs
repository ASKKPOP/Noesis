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
