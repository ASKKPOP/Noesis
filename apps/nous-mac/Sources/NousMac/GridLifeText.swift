import Foundation

/// What the Live State's Grid section says (owner, 2026-12-04: "no Grid life shown"), read from the
/// Brain's `GET /local/grid`. Pure, so it is tested on its own (P-LIVESTATE-02).
///
/// Everything here is what the Grid answered just now with the Nous's own token. A part the Grid did
/// not answer is "not known", never 0 or "met": a balance the Grid did not give is not an empty
/// wallet, and a standing it did not give is not good standing.
enum GridLifeText {
    enum Section: Equatable { case reading, unknown, offGrid, joined }

    /// What the section is, from the Brain's last answer: in or outside a Grid only when the Brain
    /// said so; an older Brain, an error or an odd answer is not known — never hidden.
    static func section(_ value: JSON?, problem: String?) -> Section {
        guard let value else { return problem == nil ? .reading : .unknown }
        switch value["joined"] {
        case .bool(true): return .joined
        case .bool(false): return .offGrid
        default: return .unknown
        }
    }

    /// `standing` from `/api/v1/civic/dues` (D-MONEY-10: "met" or "denied").
    static func standing(_ value: String?) -> (text: String, denied: Bool) {
        switch value {
        case "met": return ("In good standing", false)
        case "denied": return ("Denied: a civic due is unpaid. Until it is paid the Grid allows only paying it.", true)
        default: return ("Not known: the Grid did not say", false)
        }
    }

    /// The account's `balance_wei`, or "not known" when the Grid did not give one.
    static func balance(_ wei: String?) -> String {
        guard let wei, !wei.isEmpty else { return "not known" }
        return wei + " wei"
    }

    /// The dues by status (`civic_dues.status`: assessed = still to pay, paid, delinquent = late), in
    /// that order, then any other status by name. `nil` when the Grid did not list them.
    static func dues(_ statuses: [String]?) -> String {
        guard let statuses else { return "not known" }
        if statuses.isEmpty { return "none" }
        let named = [("assessed", "to pay"), ("paid", "paid"), ("delinquent", "late")]
        var parts = named.compactMap { key, word -> String? in
            let n = statuses.filter { $0 == key }.count
            return n == 0 ? nil : "\(n) \(word)"
        }
        let others = Dictionary(grouping: statuses.filter { s in !named.contains { $0.0 == s } }, by: { $0 })
        parts += others.keys.sorted().map { "\(others[$0]!.count) \($0)" }
        return parts.joined(separator: " · ")
    }

    /// "N acts, M refused": the chat acts the Brain kept (its last 20).
    static func acts(refused: [Bool]) -> String {
        if refused.isEmpty { return "No acts through chat yet." }
        let m = refused.filter { $0 }.count
        return "\(refused.count) recent act\(refused.count == 1 ? "" : "s"), \(m) refused"
    }

    /// A chat act's badge: the Grid catalog's kinds (`read`, `act`) as "grid …"; the Nous's own, research
    /// and connector tools by their own kind, since they never reach the Grid.
    static func kindBadge(_ kind: String) -> String {
        kind == "read" || kind == "act" ? "grid " + kind : kind
    }

    /// Whether a chat act went to the Grid (its badge is tinted as the Grid's).
    static func isGridKind(_ kind: String) -> Bool { kind == "read" || kind == "act" }
}
