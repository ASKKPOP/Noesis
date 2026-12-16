import XCTest
@testable import NousMac

final class BaseSkillsTests: XCTestCase {
    private let names = [
        "web-research", "read-summarize", "fact-check", "math-calculation",
        "data-analysis", "compare-decide", "writing-editing", "planning",
        "brainstorming", "memory-recall", "knowledge-management", "self-review"
    ]

    func testFreshHomeHasTwelveValidEnabledSkills() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: home) }
        try BaseSkills.install(home: home)
        let entries = NousHomeFiles.skills(home: home)
        XCTAssertEqual(entries.map(\.folder), names.sorted())
        for entry in entries {
            XCTAssertEqual(entry.name, entry.folder)
            XCTAssertNil(entry.problem)
            XCTAssertTrue(entry.enabled)
            XCTAssertTrue(entry.scripts.isEmpty)
        }
    }

    func testGeneratedInstallSequences() throws {
        for seed: UInt64 in [120_416, 981_597] {
            print("[P-BASESKILL-01 P-BASESKILL-02] seed=\(seed) runs=1000")
            var gen = NousHomeTests.Gen(state: seed)
            let fm = FileManager.default
            let home = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? fm.removeItem(at: home) }
            let marker = home.appendingPathComponent(".base-skills-v1")
            func file(_ name: String, off: Bool = false) -> URL {
                home.appendingPathComponent(off ? "skills-off" : "skills")
                    .appendingPathComponent(name).appendingPathComponent("SKILL.md")
            }

            try BaseSkills.install(home: home)
            let originals = try names.map { try Data(contentsOf: file($0)) }
            var missing = gen.int(names.count)
            try fm.removeItem(at: file(names[missing]).deletingLastPathComponent())
            for step in 0..<1000 {
                let context = "seed=\(seed) step=\(step)"
                let edited = gen.pick(names.filter { $0 != names[missing] })
                let disabled = gen.pick(names.filter { $0 != names[missing] && $0 != edited })
                let edit = Data("custom \(gen.next())".utf8)
                let saved = Data("disabled \(gen.next())".utf8)
                try edit.write(to: file(edited))
                try saved.write(to: file(disabled))
                try NousHomeFiles.setEnabled(home: home, folder: disabled, on: false)

                // P-BASESKILL-01. Retry an incomplete install with one gap and two user edits.
                try fm.removeItem(at: marker)
                try BaseSkills.install(home: home)
                XCTAssertTrue(fm.fileExists(atPath: marker.path), context)
                XCTAssertEqual(try Data(contentsOf: file(names[missing])), originals[missing], context)
                XCTAssertEqual(try Data(contentsOf: file(edited)), edit, context)
                XCTAssertEqual(try Data(contentsOf: file(disabled, off: true)), saved, context)
                XCTAssertFalse(fm.fileExists(atPath: file(disabled).deletingLastPathComponent().path), context)

                // P-BASESKILL-02. Remove a skill after completion and reopen the same home.
                missing = gen.pick(names.indices.filter { names[$0] != edited && names[$0] != disabled })
                let removed = file(names[missing]).deletingLastPathComponent()
                try fm.removeItem(at: removed)
                try BaseSkills.install(home: home)
                XCTAssertFalse(fm.fileExists(atPath: removed.path), context)
                XCTAssertEqual(try Data(contentsOf: file(edited)), edit, context)
                XCTAssertEqual(try Data(contentsOf: file(disabled, off: true)), saved, context)
                XCTAssertFalse(fm.fileExists(atPath: file(disabled).deletingLastPathComponent().path), context)
                try NousHomeFiles.setEnabled(home: home, folder: disabled, on: true)
            }
        }
    }
}
