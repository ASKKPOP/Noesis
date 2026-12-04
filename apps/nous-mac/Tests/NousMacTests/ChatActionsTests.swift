import XCTest
@testable import NousMac

/// P-CHATCTL-07 (D-MIND-16): Chat reads whatever /local/chat answers without failing — the reply
/// text, and each well-formed action once, in order (an action without a tool name is dropped; an
/// odd `actions` field is no actions) — and the folded line counts exactly those actions and
/// refusals. Saved chats from before actions still load. Generated inputs: CHATCTL_SEED /
/// CHATCTL_RUNS (default 1000); the seed is printed.
final class ChatActionsTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATCTL_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATCTL_RUNS"] ?? "") ?? 1000

    func scalar(_ g: inout Gen) -> JSON {
        g.pick([.null, .bool(true), .bool(false), .number(Double(g.int(9))), .string(g.pick(["", "civic_account", "dues_pay", "é漢", "act"]))])
    }

    func action(_ g: inout Gen) -> JSON {
        if g.int(6) == 0 { return scalar(&g) } // not an object
        var o: [String: JSON] = [:]
        if g.int(5) > 0 { o["tool"] = g.int(4) == 0 ? scalar(&g) : .string(g.pick(["civic_account", "dues_pay", "goal_add", ""])) }
        if g.int(4) > 0 { o["kind"] = g.int(4) == 0 ? scalar(&g) : .string(g.pick(["read", "act", "own", ""])) }
        if g.int(4) > 0 { o["refused"] = g.int(3) == 0 ? scalar(&g) : .bool(g.int(2) == 0) }
        return .object(o)
    }

    func testP07ChatReadsAnyAnswer() {
        print("[P-CHATCTL-07] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let actions: [JSON] = (0..<g.int(6)).map { _ in action(&g) }
            var body: [String: JSON] = ["reply": g.int(5) == 0 ? scalar(&g) : .string(g.pick(["I have 410 wei.", "", "denied: D-MONEY-10"]))]
            if g.int(4) > 0 { body["actions"] = g.int(5) == 0 ? scalar(&g) : .array(actions) }
            let json = JSON.object(body)
            let reply = ChatReply(json)
            XCTAssertEqual(reply.text, json["reply"].text)
            let expected = json["actions"].items.filter { !$0["tool"].text.isEmpty }
            XCTAssertEqual(reply.actions.map(\.tool), expected.map { $0["tool"].text })
            XCTAssertEqual(reply.actions.map(\.refused), expected.map { $0["refused"] == .bool(true) })
            if !reply.actions.isEmpty {
                let s = ChatActions.summary(reply.actions)
                XCTAssertTrue(s.hasPrefix("Ran \(reply.actions.count) tool"))
                let refused = reply.actions.filter(\.refused).count
                XCTAssertEqual(s.contains("refused"), refused > 0)
                if refused > 0 { XCTAssertTrue(s.hasSuffix("· \(refused) refused")) }
            }
        }
    }

    func testSavedChatsWithoutActionsStillLoad() throws {
        let old = #"[{"id":"6F9619FF-8B86-D011-B42D-00C04FC964FF","role":"nous","text":"hi","date":0}]"#
        let ms = try JSONDecoder().decode([ChatMessage].self, from: Data(old.utf8))
        XCTAssertNil(ms[0].actions)
        let withActions = ChatMessage(role: .nous, text: "x", actions: [ChatAction(tool: "dues_pay", kind: "act", refused: true)])
        let round = try JSONDecoder().decode(ChatMessage.self, from: JSONEncoder().encode(withActions))
        XCTAssertEqual(round.actions, withActions.actions)
    }

    /// P-CHATCTL-07, the stream: any line is read without failing; the live view has one step per
    /// tool start and per non-empty say, in order, and a tool's step stops running exactly when an
    /// end for it arrives (the latest running step of that tool).
    func testP07LiveViewFollowsAnyStream() {
        print("[P-CHATCTL-07 stream] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let tools = ["civic_account", "dues_pay", "goal_add"]
        for _ in 0..<runs {
            var lines: [String] = []
            for _ in 0..<g.int(14) {
                switch g.int(9) {
                case 0: lines.append(#"{"type": "say", "text": "\#(g.pick(["Checking.", ""]))"}"#)
                case 1, 2: lines.append(#"{"type": "tool_start", "tool": "\#(g.pick(tools))", "input": {}}"#)
                case 3, 4: lines.append(#"{"type": "tool_end", "tool": "\#(g.pick(tools))", "error": \#(g.pick(["true", "false"])), "output": "x"}"#)
                case 5: lines.append(#"{"type": "ask", "question": "Which?", "choices": ["a", "b"]}"#)
                case 6: lines.append(g.pick(["", "not json", "{", "[1]", #"{"type": "future_event"}"#, #"{"type": 5}"#]))
                case 7: lines.append(#"{"type": "stopped"}"#)
                default: lines.append(#"{"type": "reply", "text": "ok", "actions": []}"#)
                }
            }
            var steps: [LiveStep] = []
            var model: [(tool: String?, running: Bool)] = []  // the reference: (tool name or nil for say, running)
            for line in lines {
                guard let event = ChatEvent.parse(line) else { continue }
                steps = LiveTurn.apply(steps, event)
                switch event {
                case .say(let t) where !t.isEmpty: model.append((nil, false))
                case .toolStart(let t): model.append((t, true))
                case .toolEnd(let t, _):
                    if let i = model.lastIndex(where: { $0.tool == t && $0.running }) { model[i].running = false }
                default: break
                }
            }
            XCTAssertEqual(steps.count, model.count)
            for (s, m) in zip(steps, model) {
                switch s.kind {
                case .say: XCTAssertNil(m.tool)
                case .tool(let t, let state): XCTAssertEqual(t, m.tool); XCTAssertEqual(state == .running, m.running)
                }
            }
            XCTAssertEqual(Set(steps.map(\.id)).count, steps.count)
        }
    }

    func testStreamLines() {
        XCTAssertEqual(ChatEvent.parse(#"{"type": "done"}"#), .done)
        XCTAssertEqual(ChatEvent.parse(#"{"type": "ask", "question": "Q?", "choices": ["a", "b"]}"#), .ask(question: "Q?", choices: ["a", "b"]))
        XCTAssertEqual(ChatEvent.parse(#"{"type": "tool_end", "tool": "dues_pay", "error": true}"#), .toolEnd("dues_pay", refused: true))
        XCTAssertNil(ChatEvent.parse(""))
        XCTAssertNil(ChatEvent.parse(#"{"type": "something_new"}"#))
    }

    func testLines() {
        XCTAssertEqual(ChatActions.summary([ChatAction(tool: "a", kind: "read", refused: false)]), "Ran 1 tool")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "dues_pay", kind: "act", refused: true)), "dues pay — acted in the Grid — refused by the Grid")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "goal_add", kind: "own", refused: false)), "goal add — own")
    }
}
