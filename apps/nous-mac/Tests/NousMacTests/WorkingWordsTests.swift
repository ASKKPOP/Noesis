import XCTest
@testable import NousMac

/// P-CHATWORD-01/02 (owner 2026-12-06): the word Chat shows while the Nous works is always one of
/// the list's words; two words in a row are never the same; every word comes once in each run
/// through the turn's order. Generated seeds and ticks: CHATWORD_SEED / CHATWORD_RUNS (default
/// 1000); the seed is printed.
final class WorkingWordsTests: XCTestCase {
    struct Gen: RandomNumberGenerator { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATWORD_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATWORD_RUNS"] ?? "") ?? 1000

    func testTheList() {
        XCTAssertEqual(WorkingWords.all.count, 89)
        XCTAssertEqual(Set(WorkingWords.all).count, WorkingWords.all.count, "a word is listed twice")
        for w in WorkingWords.all {
            XCTAssertFalse(w.isEmpty)
            XCTAssertEqual(w, w.trimmingCharacters(in: .whitespacesAndNewlines))
            XCTAssertTrue(w.hasSuffix("ing"), w)
            XCTAssertTrue(w.first?.isUppercase ?? false, w)
        }
        XCTAssertTrue(WorkingWords.all.contains("Actioning"))
        XCTAssertFalse(WorkingWords.all.contains("LActioning"))
    }

    /// P-CHATWORD-01: whatever the turn's shuffle and however long it runs (or a clock read before
    /// the turn began), the word shown is one of the list's; a turn's order holds every word once.
    func testP01WordIsAlwaysFromTheList() {
        print("[P-CHATWORD-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let all = Set(WorkingWords.all)
        for _ in 0..<runs {
            let order = WorkingWords.order(using: &g)
            XCTAssertEqual(order.sorted(), WorkingWords.all.sorted())
            for _ in 0..<20 {
                let tick = g.int(4) == 0 ? -g.int(1000) : g.int(100_000)
                XCTAssertTrue(all.contains(WorkingWords.word(order, tick: tick)))
            }
        }
    }

    /// P-CHATWORD-02, along a turn: a clock read at generated moments (gaps of 0-10 s) shows a new
    /// word exactly when the tick moves on, never the same word twice in a row, and every word once
    /// in each run of `all.count` ticks.
    func testP02WordsChangeAndAllComeEachRun() {
        print("[P-CHATWORD-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let n = WorkingWords.all.count
        for _ in 0..<runs {
            let order = WorkingWords.order(using: &g)
            var elapsed = 0.0
            var last: (tick: Int, word: String)? = nil
            for _ in 0..<g.int(60) {
                elapsed += Double(g.int(10_001)) / 1000
                let tick = Int(elapsed / WorkingWords.interval)
                let word = WorkingWords.word(order, tick: tick)
                if let last {
                    if tick == last.tick { XCTAssertEqual(word, last.word) }
                    if tick == last.tick + 1 { XCTAssertNotEqual(word, last.word) }
                }
                last = (tick, word)
            }
            let start = g.int(10_000)
            XCTAssertNotEqual(WorkingWords.word(order, tick: start), WorkingWords.word(order, tick: start + 1))
            let k = g.int(50)
            XCTAssertEqual(Set((k * n..<(k + 1) * n).map { WorkingWords.word(order, tick: $0) }).count, n)
        }
    }
}
