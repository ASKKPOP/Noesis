import XCTest
@testable import NousMac

final class ChatRecallTests: XCTestCase {
    func testLiveEvidence() {
        let seed = UInt64(ProcessInfo.processInfo.environment["RECALL_SEED"] ?? "") ?? 12341
        print("[P-RECALL-01] seed=\(seed) sequences=1000")
        var rng = ChatContextTests.Gen(state: seed)
        for _ in 0..<1000 {
            var profiles: [[ChatMessage]] = [[], []]
            var active = 0
            let needle = rng.pick(["shop", "서울", "☕"])
            for _ in 0..<18 {
                let previous = ChatRecall.search(needle, in: profiles[active]).first
                let action = rng.int(16)
                switch action {
                case 0: profiles[active] = []
                case 1: active = 1 - active
                case 2: _ = profiles[active].popLast()
                default:
                    profiles[active].append(ChatMessage(role: rng.pick([.human, .nous, .problem]),
                        text: rng.pick([needle.uppercased(), needle, "other", "   "])))
                }
                let messages = profiles[active]
                let live = messages.filter { $0.role != .problem && $0.text != "   " }
                let expected = live.indices.filter { live[$0].text.lowercased() == needle }.suffix(5).reversed()
                let hits = ChatRecall.search("  \(needle) ", in: messages)
                XCTAssertEqual(hits.map(\.id), expected.map { live[$0].id })
                for (hit, index) in zip(hits, expected) {
                    let window = live[max(0, index - 1)...min(live.count - 1, index + 1)]
                    XCTAssertEqual(hit.lines.map(\.id), window.map(\.id))
                    XCTAssertEqual(hit.lines.map(\.text), window.map(\.text))
                    XCTAssertEqual(hit.lines.map(\.role), window.map(\.role))
                    XCTAssertEqual(hit.lines.map(\.date), window.map(\.date))
                }
                if let previous {
                    XCTAssertEqual(previous.evidence(for: needle, in: messages) != nil, hits.contains(previous))
                }
            }
        }
    }

    func testOldMatchesAndLongMessages() throws {
        let long = String(repeating: "🦉", count: 500)
        let original = ChatMessage(role: .human, text: long + "서울" + long)
        let messages = [original] + (0..<2010).map { ChatMessage(role: .nous, text: "other \($0)") }
        XCTAssertTrue(ChatRecall.search("  ", in: messages).isEmpty)
        let hit = try XCTUnwrap(ChatRecall.search("서울", in: messages).first)
        XCTAssertEqual(hit.id, original.id)
        XCTAssertTrue(hit.lines[0].text.contains("서울"))
        XCTAssertLessThanOrEqual(hit.lines[0].text.unicodeScalars.count, 256)
        XCTAssertNil(hit.evidence(for: "서울", in: []))
        XCTAssertNil(hit.evidence(for: "different", in: messages))
        let evidence = try XCTUnwrap(hit.evidence(for: "서울", in: messages))
        XCTAssertTrue(evidence.contains("서울"))
        XCTAssertFalse(evidence.contains("other 1"))
    }
}

extension ChatRecallTests {
    func testLegacyCollisionCannotSilentlyAssociateProfiles() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        var settings = AppSettings()
        settings.configPath = "/home/a_b/c.yaml"
        let first = try XCTUnwrap(ChatArchive(directory: root, settings: settings))
        settings.configPath = "/home/a/b_c.yaml"
        let second = try XCTUnwrap(ChatArchive(directory: root, settings: settings))
        XCTAssertEqual(first.legacy, second.legacy)
        XCTAssertNotEqual(first.file, second.file)
        try FileManager.default.createDirectory(at: first.legacy.deletingLastPathComponent(), withIntermediateDirectories: true)
        let original = [ChatMessage(role: .human, text: "Private")]
        try JSONEncoder().encode(original).write(to: first.legacy)
        XCTAssertTrue(first.needsChoice)
        XCTAssertTrue(second.needsChoice)
        XCTAssertTrue(try first.load().isEmpty)
        XCTAssertTrue(try second.load().isEmpty)
        try first.resolve(importing: false)
        XCTAssertFalse(first.needsChoice)
        XCTAssertTrue(second.needsChoice)
        try first.resolve(importing: true)
        XCTAssertTrue(try first.load().isEmpty)
        try second.resolve(importing: true)
        XCTAssertEqual(try second.load(), original)
        XCTAssertFalse(FileManager.default.fileExists(atPath: first.legacy.path))
        XCTAssertTrue(try first.load().isEmpty)
    }

    func testInvalidLegacyIsPreserved() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        var settings = AppSettings()
        settings.configPath = "/home/corrupt.yaml"
        let archive = try XCTUnwrap(ChatArchive(directory: root, settings: settings))
        try FileManager.default.createDirectory(at: archive.legacy.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("bad".utf8).write(to: archive.legacy)
        XCTAssertThrowsError(try archive.resolve(importing: true))
        XCTAssertEqual(try Data(contentsOf: archive.legacy), Data("bad".utf8))
        XCTAssertTrue(archive.needsChoice)
    }
}
