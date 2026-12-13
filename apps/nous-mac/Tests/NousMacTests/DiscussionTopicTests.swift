import XCTest
@testable import NousMac

final class DiscussionTopicTests: XCTestCase {
    // P-DISCUSS-03. Selection is a public ID. Search always gets the complete static index,
    // even when the text would match nothing or reveal the use of a particular provider.
    func testScreenAndSettingsCoverage() {
        let sections = SettingsCatalog.sections
        for seed: UInt64 in [19231, 79319] {
            print("[P-DISCUSS-03] seed=\(seed) cases=1000")
            var rng = SettingsCatalogTests.Gen(state: seed)
            var seen = Set<DiscussionTopic>()
            for _ in 0..<1000 {
                let pane = rng.pick(Pane.allCases)
                let section = rng.pick(sections)
                let query = rng.pick(["", "OpenAI", "key", "token-\(rng.next())"])
                let topic = rng.int(2) == 0 ? DiscussionTopic.pane(pane) : .settings(query.isEmpty ? section.id : nil)
                seen.insert(topic)
                let text = topic.context
                let history = Discussion().history(context: text, drafting: false)
                XCTAssertEqual(history.first?.text, text)
                XCTAssertLessThanOrEqual(text.unicodeScalars.count, ChatContext.textMax)
                XCTAssertFalse(text.contains("token-"))
                XCTAssertFalse(text.contains("sets up its Python"))
                switch topic {
                case .pane:
                    XCTAssertTrue(text.contains(pane.title))
                    XCTAssertGreaterThan(text.count, pane.title.count + 30)
                case .settings:
                    for group in sections {
                        let included = query.isEmpty ? group.id == section.id : true
                        XCTAssertEqual(text.contains("Settings → \(group.title)\n"), included)
                        if included {
                            for row in group.rows { XCTAssertTrue(text.contains(row.title)) }
                        }
                    }
                }
            }
            XCTAssertEqual(seen.count, Pane.allCases.count + SettingsSectionID.allCases.count + 1)
        }
    }
}
