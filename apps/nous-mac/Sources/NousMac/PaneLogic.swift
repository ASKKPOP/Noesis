import Foundation

/// The pure parts of the Memory and Personal Wiki screens and the Dashboard's live cards (P-PANES-01..03).
enum PaneLogic {
    /// Each value's share of the total, 0…1. Values that are not finite and above 0 count as 0;
    /// when nothing is above 0 every share is 0, otherwise the shares add up to 1.
    static func shares(_ values: [Double]) -> [Double] {
        let clean = values.map { $0.isFinite && $0 > 0 ? $0 : 0 }
        // Scaled to the largest first, so values near the float limit cannot add up to infinity.
        guard let top = clean.max(), top > 0 else { return clean.map { _ in 0 } }
        let scaled = clean.map { $0 / top }
        let total = scaled.reduce(0, +)
        return scaled.map { $0 / total }
    }

    /// One item a list screen can filter: its kind (memory type, wiki category), the text searched,
    /// and how much it matters (importance, confidence).
    struct Item: Equatable {
        let kind: String
        let text: String
        let weight: Double
    }

    enum Order: String, CaseIterable, Identifiable { case newest, weightiest; var id: String { rawValue } }

    /// The positions of `items` to show: those of kind `kind` (nil = every kind) whose text holds
    /// every word of `query` (any case; blank = all), newest first as given, or by weight, heaviest
    /// first, keeping the given order among equals.
    static func select(_ items: [Item], kind: String?, query: String, order: Order) -> [Int] {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        let kept = items.indices.filter { i in
            (kind == nil || items[i].kind == kind) && words.allSatisfy { items[i].text.lowercased().contains($0) }
        }
        guard order == .weightiest else { return kept }
        return kept.enumerated().sorted { a, b in
            let wa = items[a.element].weight, wb = items[b.element].weight
            return wa != wb ? wa > wb : a.offset < b.offset
        }.map(\.element)
    }

    /// `keys` (in list order) cut into runs of equal key: each run's key and positions. Every
    /// position is in exactly one run, in order.
    static func runs(_ keys: [String]) -> [(key: String, positions: [Int])] {
        var out: [(key: String, positions: [Int])] = []
        for (i, k) in keys.enumerated() {
            if let last = out.last, last.key == k { out[out.count - 1].positions.append(i) }
            else { out.append((k, [i])) }
        }
        return out
    }

    /// Each kind and how many items have it, most first, then by name.
    static func counts(_ kinds: [String]) -> [(kind: String, count: Int)] {
        Dictionary(grouping: kinds, by: { $0 }).map { ($0.key, $0.value.count) }
            .sorted { $0.1 != $1.1 ? $0.1 > $1.1 : $0.0 < $1.0 }
    }
}
