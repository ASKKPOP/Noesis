import XCTest
@testable import NousMac

/// The Live State, Memory and Personal Wiki screens' filtering, grouping and bars (P-PANES-01..03).
/// Generated inputs: PANES_SEED / PANES_RUNS repeat a run; the seed is printed every time.
final class PaneLogicTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["PANES_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["PANES_RUNS"] ?? "") ?? 1000

    static let words = ["Wing", "wing", "D", "tax", "Sophia", "SOPHIA", "build", "Ünïcode", "漢", "", " "]
    static let kinds = ["observation", "conversation", "reflection", "event", "place"]

    func items(_ g: inout Gen) -> [PaneLogic.Item] {
        (0..<g.int(40)).map { _ in
            PaneLogic.Item(kind: g.pick(Self.kinds),
                           text: (0..<g.int(6)).map { _ in g.pick(Self.words) }.joined(separator: " "),
                           weight: g.pick([0, 1, 5, 5, 7.5, 10, -1, .nan, .infinity]))
        }
    }

    // P-PANES-01
    func testP01SelectShowsExactlyTheMatchesInOrder() {
        print("[P-PANES-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let xs = items(&g)
            let kind: String? = g.int(3) == 0 ? nil : g.pick(Self.kinds)
            let query = (0..<g.int(3)).map { _ in g.pick(Self.words) }.joined(separator: " ")
            let order = g.pick(PaneLogic.Order.allCases)
            let got = PaneLogic.select(xs, kind: kind, query: query, order: order)
            // Reference: a plain loop.
            let ws = query.lowercased().split(separator: " ").map(String.init)
            var ref: [Int] = []
            for (i, x) in xs.enumerated() {
                if let kind, x.kind != kind { continue }
                if ws.contains(where: { !x.text.lowercased().contains($0) }) { continue }
                ref.append(i)
            }
            XCTAssertEqual(Set(got), Set(ref))
            XCTAssertEqual(got.count, ref.count) // none twice
            if order == .newest { XCTAssertEqual(got, ref) }
            else {
                for (a, b) in zip(got, got.dropFirst()) {
                    let wa = xs[a].weight, wb = xs[b].weight
                    // heaviest first; equals (and NaN, which equals nothing) keep the given order
                    if wa == wb || wa.isNaN || wb.isNaN { continue }
                    XCTAssertGreaterThanOrEqual(wa, wb)
                }
                let ties = got.filter { xs[$0].weight == 5 }
                XCTAssertEqual(ties, ties.sorted())
            }
        }
    }

    // P-PANES-02
    func testP02RunsCoverEveryPositionOnceInOrder() {
        print("[P-PANES-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 1)
        for _ in 0..<runs {
            let keys = (0..<g.int(30)).map { _ in g.pick(["Today", "Yesterday", "1 Dec 2026", "Earlier"]) }
            let rs = PaneLogic.runs(keys)
            XCTAssertEqual(rs.flatMap(\.positions), Array(keys.indices))
            for r in rs { XCTAssertFalse(r.positions.isEmpty); XCTAssertTrue(r.positions.allSatisfy { keys[$0] == r.key }) }
            for (a, b) in zip(rs, rs.dropFirst()) { XCTAssertNotEqual(a.key, b.key) }
        }
    }

    /// Regression: values near the float limit once added up to infinity and every share was 0.
    func testSharesNearTheFloatLimit() {
        let s = PaneLogic.shares([.greatestFiniteMagnitude, .greatestFiniteMagnitude, 1])
        XCTAssertEqual(s.reduce(0, +), 1, accuracy: 1e-9)
        XCTAssertEqual(s[0], 0.5, accuracy: 1e-9)
    }

    // P-PANES-03
    func testP03SharesAndCounts() {
        print("[P-PANES-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 2)
        for _ in 0..<runs {
            let vs = (0..<g.int(10)).map { _ in g.pick([0, 1, 2.5, 7, 100, -3, .nan, .infinity, -.infinity, .greatestFiniteMagnitude, 1.7e308]) }
            let s = PaneLogic.shares(vs)
            XCTAssertEqual(s.count, vs.count)
            for (v, x) in zip(vs, s) {
                XCTAssertTrue(x >= 0 && x <= 1)
                if !(v.isFinite && v > 0) { XCTAssertEqual(x, 0) }
            }
            if vs.contains(where: { $0.isFinite && $0 > 0 }) { XCTAssertEqual(s.reduce(0, +), 1, accuracy: 1e-9) }
            else { XCTAssertEqual(s.reduce(0, +), 0) }

            let ks = (0..<g.int(30)).map { _ in g.pick(Self.kinds) }
            let c = PaneLogic.counts(ks)
            XCTAssertEqual(c.map(\.count).reduce(0, +), ks.count)
            XCTAssertEqual(Set(c.map(\.kind)), Set(ks))
            for x in c { XCTAssertEqual(x.count, ks.filter { $0 == x.kind }.count) }
            for (a, b) in zip(c, c.dropFirst()) { XCTAssertTrue(a.count > b.count || (a.count == b.count && a.kind < b.kind)) }
        }
    }
}
