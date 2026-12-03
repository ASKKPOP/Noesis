import SwiftUI

/// Items laid out left to right, starting a new line when the next one would not fit (the Dashboard's status chips).
/// The line breaking is `FlowRows.rows` (pure, P-FLOW-01).
enum FlowRows {
    /// Greedy lines: each item goes on the current line if it still fits within `maxWidth` (with `spacing` before it),
    /// else on a new line. An item wider than `maxWidth` gets a line of its own. Item indices, in order.
    static func rows(widths: [Double], maxWidth: Double, spacing: Double) -> [[Int]] {
        var out: [[Int]] = []
        var line: [Int] = []
        var used = 0.0
        for (i, w) in widths.enumerated() {
            let need = line.isEmpty ? w : used + spacing + w
            if line.isEmpty || need <= maxWidth {
                line.append(i)
                used = need
            } else {
                out.append(line)
                line = [i]
                used = w
            }
        }
        if !line.isEmpty { out.append(line) }
        return out
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    private func lines(_ subviews: Subviews, width: CGFloat) -> (rows: [[Int]], sizes: [CGSize]) {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let rows = FlowRows.rows(widths: sizes.map { Double($0.width) }, maxWidth: Double(width), spacing: Double(spacing))
        return (rows, sizes)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let (rows, sizes) = lines(subviews, width: width)
        var height: CGFloat = 0
        var widest: CGFloat = 0
        for (n, row) in rows.enumerated() {
            let w = row.map { sizes[$0].width }.reduce(0, +) + spacing * CGFloat(max(row.count - 1, 0))
            widest = max(widest, w)
            height += (row.map { sizes[$0].height }.max() ?? 0) + (n > 0 ? lineSpacing : 0)
        }
        return CGSize(width: proposal.width ?? widest, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (rows, sizes) = lines(subviews, width: bounds.width)
        var y = bounds.minY
        for row in rows {
            var x = bounds.minX
            let h = row.map { sizes[$0].height }.max() ?? 0
            for i in row {
                subviews[i].place(at: CGPoint(x: x, y: y + (h - sizes[i].height) / 2), proposal: ProposedViewSize(sizes[i]))
                x += sizes[i].width + spacing
            }
            y += h + lineSpacing
        }
    }
}
