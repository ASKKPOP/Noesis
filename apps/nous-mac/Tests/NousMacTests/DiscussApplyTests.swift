import XCTest
@testable import NousMac

final class DiscussApplyTests: XCTestCase {
    // P-DISCAPPLY-01
    func testCurrentOfferOnly() throws {
        for seed: UInt64 in [8871, 23177] {
            print("P-DISCAPPLY-01 seed=\(seed) sequences=1000")
            var rng = ChatComposeTests.Gen(state: seed)
            for _ in 0..<1000 {
                let topic = DiscussionTopic.pane(rng.pick(Pane.allCases))
                var chat = Discussion()
                var ready: UUID?
                var last = UUID()
                for _ in 0..<20 {
                    switch rng.int(7) {
                    case 0:
                        chat = Discussion()
                        ready = nil
                    case 1, 2, 3:
                        if let id = chat.begin("Create page \(rng.next())") {
                            ready = nil
                            XCTAssertNil(chat.consume(last, topic: topic))
                            if rng.int(3) == 0 {
                                chat.finish(id, .success("No offer"))
                            } else {
                                chat.finish(id, .success("Review\n```nous-apply\n{\"pages\":[{\"title\":\"Page \(rng.next())\",\"content\":\"Hello\"}]}\n```"))
                                last = try XCTUnwrap(chat.messages.last?.id)
                                ready = last
                            }
                        }
                    case 4:
                        XCTAssertNil(chat.consume(UUID(), topic: topic))
                    case 5:
                        if let id = chat.begin("Retry") {
                            chat.finish(id, .failure(BrainAPIError(message: "Offline")))
                            ready = nil
                        }
                    default:
                        XCTAssertEqual(chat.consume(last, topic: topic) != nil, ready != nil)
                        ready = nil
                    }
                    XCTAssertEqual(chat.offer(topic)?.id, ready)
                }
            }
        }
    }
}

extension DiscussApplyTests {
    func testScreenActionsAndMalformedProposals() throws {
        func block(_ json: String) -> String { "Review\n```nous-apply\n\(json)\n```" }
        let topics = Pane.allCases.map(DiscussionTopic.pane) + SettingsSectionID.allCases.map { .settings($0) } + [.settings(nil)]
        let pages = ["Home", "Inbox", "Projects", "Journal", "Reference"].map {
            WikiDraft(title: $0, content: $0 == "Home" ? "[[Inbox]] [[Projects]] [[Journal]] [[Reference]]" : "A note")
        }
        let json = String(decoding: try JSONEncoder().encode(["pages": pages]), as: UTF8.self)
        for topic in topics {
            XCTAssertEqual(topic.parse(block(json))?.action, .pages(pages))
            XCTAssertEqual(topic.parse(block(#"{"appearance":"dark"}"#))?.action, .appearance(.dark))
            XCTAssertTrue(topic.instructions.contains("nous-apply"))
            for bad in [#"{"open":"gridExplorer"}"#, #"{"section":"projects"}"#, #"{"pages":[]}"#, #"{"command":"run"}"#, #"{"size":"large","send":"now"}"#,
                        #"{"pages":[{"title":"X","content":"a"},{"title":"X","content":"b"}]}"#,
                        #"{"pages":[{"title":"X","content":" "} ]}"#] {
                XCTAssertNil(topic.parse(block(bad)))
            }
            XCTAssertNil(topic.parse(block(json) + " more"))
            XCTAssertNil(topic.parse(block(json) + "\n" + block(json)))
            XCTAssertNil(topic.parse(json))
        }
        let cases: [(Pane, String)] = [
            (.chat, #"{"draft":"hello"}"#), (.support, #"{"draft":"help"}"#),
            (.wiki, #"{"search":"notes"}"#),
            (.config, #"{"goal":"read"}"#), (.skills, #"{"skill":"test"}"#),
            (.localAI, #"{"model":"abc"}"#), (.dashboard, #"{"panel":"hide"}"#),
            (.works, #"{"plan":[{"todo":"read","tick":42}]}"#),
            (.works, #"{"definition":["goal","how","tools","check"]}"#)
        ]
        for (pane, example) in cases {
            let parsed = try XCTUnwrap(DiscussionTopic.pane(pane).parse(block(example)))
            XCTAssertFalse(parsed.action.preview.isEmpty)
            XCTAssertNil(DiscussionTopic.pane(.logs).parse(block(example)))
        }
    }
}
