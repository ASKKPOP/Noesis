import Foundation

/// How a reply's tool calls read in Chat (D-MIND-16). Pure, so it is tested on its own.
enum ChatActions {
    /// "Ran 1 tool" / "Ran 3 tools", with "· 1 refused" when the Grid said no to any.
    static func summary(_ actions: [ChatAction]) -> String {
        let n = actions.count
        let refused = actions.filter(\.refused).count
        let ran = "Ran \(n) tool\(n == 1 ? "" : "s")"
        return refused == 0 ? ran : "\(ran) · \(refused) refused"
    }

    /// One tool, as a line: its name in words and what kind of tool it is.
    static func line(_ a: ChatAction) -> String {
        let name = a.tool.replacingOccurrences(of: "_", with: " ")
        let kind: String
        switch a.kind {
        case "read": kind = "looked in the Grid"
        case "act": kind = "acted in the Grid"
        case "own": kind = "own"
        default: kind = a.kind
        }
        let base = kind.isEmpty ? name : "\(name) — \(kind)"
        return a.refused ? "\(base) — refused by the Grid" : base
    }

    static func symbol(_ a: ChatAction) -> String {
        if a.refused { return "xmark.octagon" }
        switch a.kind {
        case "read": return "eye"
        case "act": return "hand.tap"
        default: return "person.crop.circle"
        }
    }
}
