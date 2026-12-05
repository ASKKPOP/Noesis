import SwiftUI

/// A strip of figure tiles that always fills the width: every tile has the same width and the same height,
/// and the rows are balanced (six tiles that cannot sit on one line become two rows of three, never five and
/// one). The column count is `TileColumns.count` (pure, P-TILE-01). Owner, 2026-12-05.
enum TileColumns {
    /// The most columns of at least `minWidth` that fit `width`, then evened out so every row holds
    /// as many tiles as it can and no row is left nearly empty. At least 1, at most `n` (1 when `n` is 0).
    static func count(n: Int, width: Double, minWidth: Double, spacing: Double) -> Int {
        guard n > 0 else { return 1 }
        let fit = max(1, Int(((width + spacing) / (minWidth + spacing)).rounded(.down)))
        let cols = min(n, fit)
        let rows = (n + cols - 1) / cols
        return (n + rows - 1) / rows
    }
}

struct TileStrip: Layout {
    var minWidth: CGFloat = 130
    var spacing: CGFloat = 12

    private func grid(_ subviews: Subviews, width: CGFloat) -> (cols: Int, tile: CGFloat, height: CGFloat) {
        let cols = TileColumns.count(n: subviews.count, width: Double(width), minWidth: Double(minWidth), spacing: Double(spacing))
        let tile = max(0, (width - spacing * CGFloat(cols - 1)) / CGFloat(cols))
        let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: tile, height: nil)).height }.max() ?? 0
        return (cols, tile, height)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? (minWidth * CGFloat(subviews.count) + spacing * CGFloat(max(subviews.count - 1, 0)))
        let g = grid(subviews, width: width)
        let rows = (subviews.count + g.cols - 1) / g.cols
        return CGSize(width: width, height: CGFloat(rows) * g.height + spacing * CGFloat(max(rows - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let g = grid(subviews, width: bounds.width)
        for (i, s) in subviews.enumerated() {
            let x = bounds.minX + CGFloat(i % g.cols) * (g.tile + spacing)
            let y = bounds.minY + CGFloat(i / g.cols) * (g.height + spacing)
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: g.tile, height: g.height))
        }
    }
}
