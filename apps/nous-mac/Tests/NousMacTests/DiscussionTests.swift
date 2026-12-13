import XCTest
@testable import NousMac

final class DiscussionTests: XCTestCase {
    // P-DISCUSS-02. Random interleavings of sends, replies, resets, failures and explicit draft use.
    func testDraftRequiresCurrentProposalAndExplicitUse() {
        for seed: UInt64 in [10241, 39117] {
            print("[P-DISCUSS-02] seed=\(seed) sequences=1000")
            var rng = ChatComposeTests.Gen(state: seed)
            for _ in 0..<1000 {
                var chat = Discussion()
                var pending: UUID?
                var stale = UUID()
                var offered: String?
                var applied: [String] = []
                var expected: [String] = []
                for _ in 0..<32 {
                    let goal = "공간 \(rng.next())"
                    switch rng.int(8) {
                    case 0, 1:
                        let id = chat.begin(goal)
                        XCTAssertEqual(id != nil, pending == nil)
                        if pending == nil { pending = id; offered = nil }
                    case 2:
                        if let id = pending {
                            chat.finish(id, .success("Review this.\nGoal: \(goal)\nFor whom: Students"))
                            pending = nil
                            offered = goal
                        }
                    case 3:
                        if let id = pending {
                            let invalid = rng.pick(["", "Goal: ", "Goal: \(goal)\nFor whom:  ", "Goal: \(goal)\nFor whom: Students\nExtra"])
                            chat.finish(id, .success(invalid))
                            pending = nil
                        }
                    case 4:
                        if let id = pending { stale = id }
                        chat = Discussion()
                        pending = nil
                        offered = nil
                    case 5:
                        chat.finish(stale, .success("Goal: Stale\nFor whom: Students"))
                    case 6:
                        if let id = pending {
                            chat.finish(id, .failure(BrainAPIError(message: "Offline")))
                            XCTAssertEqual(chat.problem, "Offline")
                            pending = nil
                        }
                    default:
                        chat.useDraft { goal, audience in
                            XCTAssertEqual(audience, "Students")
                            applied.append(goal)
                        }
                        if let offered { expected.append(offered) }
                    }
                    XCTAssertEqual(chat.waiting, pending != nil)
                    XCTAssertEqual(chat.proposal?.goal, offered)
                    XCTAssertEqual(applied, expected)
                }
            }
        }
    }

    // P-DISCUSS-03. Even when the form has content, sharing starts off.
    func testWorkFieldsRequireOptIn() throws {
        for seed: UInt64 in [10241, 39117] {
            print("[P-DISCUSS-03] work seed=\(seed) cases=1000")
            var rng = ChatComposeTests.Gen(state: seed)
            for _ in 0..<1000 {
                var chat = Discussion()
                _ = try XCTUnwrap(chat.begin("Question"))
                var selection = WorkDiscussion(goal: "🗺️ \(rng.next())", audience: "Readers", stage: "Plan")
                let opened = selection
                let privateText = opened.summary
                selection = WorkDiscussion(goal: "Other \(rng.next())", audience: "Another group", stage: "Build")
                let history = chat.history(context: "Works", drafting: true, summary: opened.summary)
                XCTAssertFalse(history.contains { $0.text.contains(privateText) })
                let shared = chat.history(context: "Works", drafting: true, summary: opened.summary, includeWork: true)
                XCTAssertFalse(shared.contains { $0.text.contains(selection.goal) })
                XCTAssertTrue(shared.contains { $0.text.contains(privateText) })
            }
        }
    }

    func testGridLimitsAndDiscussionHistory() throws {
        var chat = Discussion()
        XCTAssertNil(chat.begin(" \n"))
        XCTAssertNil(chat.begin(String(repeating: "👋", count: 4001)))
        for i in 0..<15 {
            let id = try XCTUnwrap(chat.begin("Question \(i)"))
            let history = chat.history(context: "Works", drafting: true)
            XCTAssertTrue(history.first?.text.contains("Works") == true)
            XCTAssertLessThanOrEqual(history.count, 20)
            if i > 0 { XCTAssertEqual(history.last?.text, "Reply \(i - 1)") }
            chat.finish(id, .success("Reply \(i)"))
        }
        for (g, a) in [(250, 100), (251, 100), (250, 101)] {
            let id = try XCTUnwrap(chat.begin("Draft"))
            chat.finish(id, .success("Goal: \(String(repeating: "👋", count: g))\r\nFor whom: \(String(repeating: "👩", count: a))"))
            XCTAssertEqual(chat.proposal != nil, g == 250 && a == 100)
        }
    }
}
