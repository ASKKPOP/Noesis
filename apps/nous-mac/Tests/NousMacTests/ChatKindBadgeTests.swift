import XCTest
@testable import NousMac

/// P-CHATRESEARCH-02 (owner 2026-12-06, the research tools in chat): a chat act's badge in the Live
/// State says "grid …" exactly for the Grid catalog's kinds (read, act) and is tinted as the Grid's
/// exactly then; an own, research or connector tool, which never reaches the Grid, shows its own kind.
/// Generated kinds: NOUS_TEST_SEED / runs 1000.
final class ChatKindBadgeTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)

    func testP02BadgeSaysGridOnlyForTheGrid() {
        print("[P-CHATRESEARCH-02] seed=\(seed) runs=1000")
        var g = Gen(state: seed)
        let letters = Array("abcdefghijklmnopqrstuvwxyz_ ")
        for _ in 0..<1000 {
            let kind: String = g.int(3) == 0
                ? String((0..<g.int(8)).map { _ in g.pick(letters) })
                : g.pick(["read", "act", "own", "research", "connector", "", "money", "Read", "act "])
            let grid = kind == "read" || kind == "act"
            let badge = GridLifeText.kindBadge(kind)
            XCTAssertEqual(GridLifeText.isGridKind(kind), grid, kind)
            XCTAssertEqual(badge, grid ? "grid " + kind : kind, kind)
            if !grid { XCTAssertFalse(badge.hasPrefix("grid ") && !kind.hasPrefix("grid "), kind) }
        }
    }
}
