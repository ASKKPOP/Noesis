import XCTest
@testable import NousMac

/// P-LIVESTATE-01 (owner 2026-12-04, "numbers that disagree"): the Live State screen reads feelings and
/// goals the way the Brain does — "right now" names the strongest emotion exactly when one is at 0.20 or
/// more (else calm, and the Brain's mood is the resting mood), only stirred emotions get a meter,
/// strongest first; the focus is the highest goal above the 0.10 floor, none when every goal rests, and
/// a goal at the floor is called resting. Generated inputs: NOUS_TEST_SEED / runs 1000.
final class LiveStateTextTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func level() -> Double { [0, 0, 0.05, 0.19, 0.2, 0.21, 0.5, 1, Double(int(1001)) / 1000][int(9)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)

    func testP01FeelingsAndGoals() {
        print("[P-LIVESTATE-01] seed=\(seed) runs=1000")
        var g = Gen(state: seed)
        let names = ["anger", "curiosity", "fear", "joy", "sadness", "trust"]
        for _ in 0..<1000 {
            var emotions: [String: Double] = [:]
            for n in names where g.int(4) > 0 { emotions[n] = g.level() }
            let f = LiveStateText.feeling(emotions: emotions, mood: "curious", baseline: nil)
            let top = emotions.max { $0.value != $1.value ? $0.value < $1.value : $0.key > $1.key }
            if let top, top.value >= 0.2 {
                XCTAssertTrue(f.rightNow.hasPrefix(top.key + " ("), "\(emotions) → \(f.rightNow)")
                XCTAssertEqual(f.byNature, "", "the resting mood is not known while an emotion is felt")
            } else {
                XCTAssertEqual(f.rightNow, "calm — nothing stirs it")
                XCTAssertEqual(f.byNature, "curious")
            }
            XCTAssertEqual(f.stirred.map(\.name).sorted(), emotions.filter { $0.value > 0 }.keys.sorted())
            XCTAssertEqual(f.stirred.map(\.level), f.stirred.map(\.level).sorted(by: >))

            let priorities = (0..<g.int(7)).map { _ in [0.1, 0.1, 0.10000000001, 0.4, 0.7, 1.0, Double(g.int(1001)) / 1000][g.int(7)] }
            let focus = LiveStateText.focus(priorities)
            let above = priorities.enumerated().filter { $0.element > 0.1 + 1e-9 }
            if above.isEmpty {
                XCTAssertNil(focus)
            } else {
                let best = above.map(\.element).max()!
                XCTAssertEqual(focus, above.first { $0.element == best }!.offset)
            }
            for (i, p) in priorities.enumerated() {
                let note = LiveStateText.goalNote(priority: p, isTop: focus == i)
                if p <= 0.1 + 1e-9 { XCTAssertEqual(note, "resting — not advanced lately") }
                else { XCTAssertEqual(note, focus == i ? "focus" : nil) }
            }
        }
    }

    func testJuneOnTheScreenshot() {
        let f = LiveStateText.feeling(emotions: ["anger": 0, "curiosity": 0, "fear": 0, "joy": 0, "sadness": 0, "trust": 0], mood: "curious", baseline: nil)
        XCTAssertEqual(f.rightNow, "calm — nothing stirs it")
        XCTAssertEqual(f.byNature, "curious")
        XCTAssertTrue(f.stirred.isEmpty)
        XCTAssertEqual(LiveStateText.focus([0.1, 0.1, 0.1, 0.1, 0.1, 0.4]), 5)
    }
}
