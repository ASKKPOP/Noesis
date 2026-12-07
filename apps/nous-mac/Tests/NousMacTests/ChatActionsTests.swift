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
                case .toolStart(let t, _): model.append((t, true))
                case .toolEnd(let t, _, _):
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

    /// P-CHATCTL-07, the stream's reply: the text Chat shows is the event's `text` (both Brains write
    /// `{"type": "reply", "text": …}`), and its actions are read as `/local/chat`'s are. Before
    /// 2026-12-06 the stream's reply was read by `/local/chat`'s key, so every streamed answer
    /// showed as "(no reply)".
    func testP07StreamReplyShowsItsText() {
        print("[P-CHATCTL-07 stream reply] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let actions: [JSON] = (0..<g.int(6)).map { _ in action(&g) }
            var event: [String: JSON] = ["type": .string("reply")]
            if g.int(6) > 0 { event["text"] = g.int(5) == 0 ? scalar(&g) : .string(g.pick(["Hello! I'm Sophia.", "", "é漢 ✓", "quote \" and slash \\"])) }
            if g.int(4) > 0 { event["actions"] = g.int(5) == 0 ? scalar(&g) : .array(actions) }
            if g.int(5) == 0 { event["reply"] = .string("not the stream's key") }
            let json = JSON.object(event)
            guard case .reply(let reply)? = ChatEvent.parse(serialize(json)) else { XCTFail("a reply event was not read"); continue }
            XCTAssertEqual(reply.text, json["text"].text)
            XCTAssertEqual(reply.actions, ChatReply(json).actions)
        }
        XCTAssertEqual(ChatEvent.parse(#"{"type": "reply", "text": "Hello! I'm Sophia."}"#), .reply(ChatReply(text: "Hello! I'm Sophia.")))
    }

    func testStreamLines() {
        XCTAssertEqual(ChatEvent.parse(#"{"type": "done"}"#), .done)
        XCTAssertEqual(ChatEvent.parse(#"{"type": "ask", "question": "Q?", "choices": ["a", "b"]}"#), .ask(question: "Q?", choices: ["a", "b"]))
        XCTAssertEqual(ChatEvent.parse(#"{"type": "tool_end", "tool": "dues_pay", "error": true}"#), .toolEnd("dues_pay", refused: true, output: ""))
        XCTAssertNil(ChatEvent.parse(""))
        XCTAssertNil(ChatEvent.parse(#"{"type": "something_new"}"#))
    }

    func testLines() {
        XCTAssertEqual(ChatActions.summary([ChatAction(tool: "a", kind: "read", refused: false)]), "Ran 1 tool")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "dues_pay", kind: "act", refused: true)), "dues pay — acted in the Grid — refused by the Grid")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "goal_add", kind: "own", refused: false)), "goal add — own")
    }

    // MARK: P-CHATCTL-09 — the opened line, the step list, the recap (D-MIND-16)

    /// JSON is read-only in the app, so the tests write it by hand.
    func serialize(_ j: JSON) -> String {
        switch j {
        case .null: return "null"
        case .bool(let b): return b ? "true" : "false"
        case .number(let n): return String(n)
        case .string(let t): return "\"" + t.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
        case .array(let a): return "[" + a.map(serialize).joined(separator: ",") + "]"
        case .object(let o): return "{" + o.map { serialize(.string($0.key)) + ":" + serialize($0.value) }.joined(separator: ",") + "}"
        }
    }

    func word(_ g: inout Gen) -> String { g.pick(["", "x", "dues_pay", "{\"a\":1}", "é漢", String(repeating: "z", count: 700)]) }

    /// The detail goes to the reply's actions exactly when the stream's tool steps are the same calls
    /// in the same order (same count, same names); otherwise the actions are left as they are. Order
    /// and the count of actions never change.
    func testP09DetailAttachesOnlyToTheSameCalls() {
        print("[P-CHATCTL-09 detail] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let tools = ["civic_account", "dues_pay", "goal_add"]
        for _ in 0..<runs {
            let n = g.int(5)
            let actions = (0..<n).map { _ in ChatAction(tool: g.pick(tools), kind: g.pick(["read", "act", "own"]), refused: g.int(2) == 0) }
            var steps: [LiveStep] = []
            let same = g.int(3) > 0
            let m = same ? n : g.int(6)
            for i in 0..<m {
                let name = same && g.int(8) > 0 ? actions[i].tool : g.pick(tools)
                if g.int(3) == 0 { steps.append(LiveStep(id: steps.count, kind: .say("hi"))) }
                steps.append(LiveStep(id: steps.count, kind: .tool(name, g.pick([.done, .refused, .running])), input: word(&g), output: word(&g)))
            }
            let toolSteps = steps.compactMap { s -> (String, LiveStep)? in if case .tool(let t, _) = s.kind { return (t, s) } else { return nil } }
            let out = ChatActions.withDetail(actions, steps)
            XCTAssertEqual(out.map(\.tool), actions.map(\.tool))
            XCTAssertEqual(out.map(\.refused), actions.map(\.refused))
            let sameCalls = toolSteps.count == actions.count && zip(actions, toolSteps).allSatisfy { $0.tool == $1.0 }
            if sameCalls {
                for (o, (_, s)) in zip(out, toolSteps) {
                    XCTAssertEqual(o.input, s.input.isEmpty ? nil : s.input)
                    XCTAssertEqual(o.output, s.output.isEmpty ? nil : s.output)
                }
            } else {
                XCTAssertEqual(out, actions)
            }
        }
    }

    /// A refusal is read from a result exactly when it is a JSON object with `denied: true`; its rule
    /// is shown when it is a non-empty string. Any other text (also not JSON) is a plain result.
    func testP09RefusalReadOnlyFromADeniedObject() {
        print("[P-CHATCTL-09 refusal] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let denied = g.pick(["true", "false", "1", "\"true\"", "null"])
            let rule = g.pick(["\"D-MONEY-10\"", "\"\"", "null", "5"])
            let text = g.int(5) == 0 ? g.pick(["", "not json", "[1]", "{"]) : "{\"denied\": \(denied), \"rule\": \(rule), \"reason\": \"no\"}"
            let r = ChatActions.refusal(text)
            let expectDenied = text.hasPrefix("{\"denied\": true")
            XCTAssertEqual(r != nil, expectDenied)
            if let r { XCTAssertEqual(r.rule, rule == "\"D-MONEY-10\"" ? "D-MONEY-10" : nil) }
            let a = ChatAction(tool: "dues_pay", kind: "act", refused: true, input: nil, output: text)
            let lines = ChatActions.detail(a)
            XCTAssertEqual(lines.contains { $0.hasPrefix("Denied") }, expectDenied)
            XCTAssertEqual(lines.contains { $0.hasPrefix("Result:") }, !expectDenied && !text.isEmpty)
            for l in lines { XCTAssertLessThanOrEqual(l.count, ChatActions.detailMax + 30) }
        }
    }

    /// The step list: an event reads without failing; a step without text is dropped, an unknown state
    /// is todo; the list is shown exactly when it has three or more steps, and in the order given.
    func testP09StepListShownFromThreeSteps() {
        print("[P-CHATCTL-09 plan] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let n = g.int(7)
            let steps: [JSON] = (0..<n).map { i in
                g.int(6) == 0 ? scalar(&g) : .object(["text": g.int(5) == 0 ? .string("") : .string("step \(i)"), "state": .string(g.pick(["todo", "doing", "done", "weird", ""]))])
            }
            let line = JSON.object(["type": .string("plan"), "steps": g.int(8) == 0 ? scalar(&g) : .array(steps)])
            guard case .plan(let read)? = ChatEvent.parse(serialize(line)) else { XCTFail("not a plan"); continue }
            let isList: Bool = { if case .array = line["steps"] { return true } else { return false } }()
            let expected: [JSON] = isList ? steps.filter { $0["text"].text != "" } : []
            XCTAssertEqual(read.map { $0.text }, expected.map { $0["text"].text })
            for (r, e) in zip(read, expected) { XCTAssertEqual(r.state, PlanStep.State(rawValue: e["state"].text) ?? .todo) }
            XCTAssertEqual(PlanStep.shown(read).isEmpty, read.count < 3)
            if read.count >= 3 { XCTAssertEqual(PlanStep.shown(read), read) }
        }
    }

    func testP09RecapOnlyAfterToolWorkWithoutAQuestion() {
        let a = [ChatAction(tool: "x", kind: "own", refused: false)]
        XCTAssertTrue(ChatActions.isRecap(actions: a, choices: nil))
        XCTAssertTrue(ChatActions.isRecap(actions: a, choices: []))
        XCTAssertFalse(ChatActions.isRecap(actions: a, choices: ["yes"]))
        XCTAssertFalse(ChatActions.isRecap(actions: [], choices: nil))
        XCTAssertFalse(ChatActions.isRecap(actions: nil, choices: nil))
    }

    func testSavedChatsWithoutDetailOrPlanStillLoad() throws {
        let old = #"[{"id":"6F9619FF-8B86-D011-B42D-00C04FC964FF","role":"nous","text":"hi","date":0,"actions":[{"tool":"a","kind":"read","refused":false}]}]"#
        let ms = try JSONDecoder().decode([ChatMessage].self, from: Data(old.utf8))
        XCTAssertNil(ms[0].actions?[0].input); XCTAssertNil(ms[0].plan)
        let m = ChatMessage(role: .nous, text: "x", actions: [ChatAction(tool: "a", kind: "act", refused: false, input: "i", output: "o")], plan: [PlanStep(text: "s", state: .doing)])
        let round = try JSONDecoder().decode(ChatMessage.self, from: JSONEncoder().encode(m))
        XCTAssertEqual(round.actions, m.actions); XCTAssertEqual(round.plan, m.plan)
    }
}
