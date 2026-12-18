import SwiftUI

/// NavigationSplitView can retain an oversized intrinsic column height when the
/// native window resizes. Each column must accept the size the split view proposes
/// so its scrolling content cannot move the other columns outside the window.
struct PaneViewport: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for subview in subviews {
            subview.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(bounds.size))
        }
    }
}
