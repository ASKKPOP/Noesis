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

    func testLines() {
        XCTAssertEqual(ChatActions.summary([ChatAction(tool: "a", kind: "read", refused: false)]), "Ran 1 tool")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "dues_pay", kind: "act", refused: true)), "dues pay — acted in the Grid — refused by the Grid")
        XCTAssertEqual(ChatActions.line(ChatAction(tool: "goal_add", kind: "own", refused: false)), "goal add — own")
    }
}
