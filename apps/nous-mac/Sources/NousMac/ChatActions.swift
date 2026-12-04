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

/// One event of `POST /local/chat/stream` (D-MIND-16 working messages), one JSON object per line.
enum ChatEvent: Equatable {
    case say(String)
    case toolStart(String)
    case toolEnd(String, refused: Bool)
    case ask(question: String, choices: [String])
    case stopped
    case reply(ChatReply)
    case error(String)
    case done

    /// A line of the stream; nil for a blank line or an event this app does not know.
    static func parse(_ line: String) -> ChatEvent? {
        guard let data = line.data(using: .utf8), let json = try? JSONDecoder().decode(JSON.self, from: data) else { return nil }
        switch json["type"].text {
        case "say": return .say(json["text"].text)
        case "tool_start": return .toolStart(json["tool"].text)
        case "tool_end": return .toolEnd(json["tool"].text, refused: json["error"] == .bool(true))
        case "ask":
            let choices = json["choices"].items.map(\.text).filter { !$0.isEmpty }
            return .ask(question: json["question"].text, choices: choices)
        case "stopped": return .stopped
        case "reply": return .reply(ChatReply(json))
        case "error": return .error(json["text"].text)
        case "done": return .done
        default: return nil
        }
    }
}

/// A line of the live view while the Nous works: what it says it is doing, or a tool.
struct LiveStep: Identifiable, Equatable {
    enum State: Equatable { case running, done, refused }
    enum Kind: Equatable { case say(String), tool(String, State) }
    let id: Int
    var kind: Kind
}

enum LiveTurn {
    /// The live view after one more event (pure, so it is tested on its own). A tool's end marks
    /// the latest running step of that tool; everything else that is not a step changes nothing.
    static func apply(_ steps: [LiveStep], _ event: ChatEvent) -> [LiveStep] {
        var steps = steps
        switch event {
        case .say(let text) where !text.isEmpty:
            steps.append(LiveStep(id: steps.count, kind: .say(text)))
        case .toolStart(let tool):
            steps.append(LiveStep(id: steps.count, kind: .tool(tool, .running)))
        case .toolEnd(let tool, let refused):
            if let i = steps.lastIndex(where: { $0.kind == .tool(tool, .running) }) {
                steps[i].kind = .tool(tool, refused ? .refused : .done)
            }
        default:
            break
        }
        return steps
    }
}
