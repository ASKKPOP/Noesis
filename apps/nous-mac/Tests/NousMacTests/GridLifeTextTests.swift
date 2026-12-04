import XCTest
@testable import NousMac

/// P-LIVESTATE-02 (owner 2026-12-04, "no Grid life shown"): the Grid section says what the Grid said.
/// Denied exactly when the Grid says "denied"; good standing exactly when it says "met"; anything else
/// (or nothing) is "not known", never good standing. A balance it did not give is "not known", never 0.
/// The dues counts add up to the dues listed, and a list it did not give is "not known", not "none".
/// The acts line counts every kept act and every refused one. Generated inputs: NOUS_TEST_SEED / runs 1000.
final class GridLifeTextTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)

    func testP02GridSectionSaysWhatTheGridSaid() {
        print("[P-LIVESTATE-02] seed=\(seed) runs=1000")
        var g = Gen(state: seed)
        for _ in 0..<1000 {
            let raw: String? = g.pick([nil, "met", "denied", "", "Met", "DENIED", "open", "met "])
            let s = GridLifeText.standing(raw)
            XCTAssertEqual(s.denied, raw == "denied", "\(String(describing: raw))")
            XCTAssertEqual(s.text == "In good standing", raw == "met", "\(String(describing: raw))")
            if raw != "met" && raw != "denied" { XCTAssertTrue(s.text.hasPrefix("Not known")) }

            let wei: String? = g.pick([nil, "", "0", "410", String(repeating: "9", count: 1 + g.int(400))])
            let b = GridLifeText.balance(wei)
            if let wei, !wei.isEmpty { XCTAssertEqual(b, wei + " wei") } else { XCTAssertEqual(b, "not known") }

            let statuses: [String]? = g.int(5) == 0 ? nil : (0..<g.int(9)).map { _ in g.pick(["assessed", "paid", "delinquent", "open", "waived"]) }
            let d = GridLifeText.dues(statuses)
            if let statuses {
                if statuses.isEmpty { XCTAssertEqual(d, "none") } else {
                    let counts = d.components(separatedBy: " · ").map { Int($0.split(separator: " ")[0])! }
                    XCTAssertEqual(counts.reduce(0, +), statuses.count, "\(statuses) → \(d)")
                    XCTAssertTrue(counts.allSatisfy { $0 > 0 }, d)
                    let toPay = statuses.filter { $0 == "assessed" }.count
                    XCTAssertEqual(d.contains("\(toPay) to pay"), toPay > 0, d)
                }
            } else { XCTAssertEqual(d, "not known") }

            let refused = (0..<g.int(22)).map { _ in g.int(3) == 0 }
            let a = GridLifeText.acts(refused: refused)
            if refused.isEmpty { XCTAssertEqual(a, "No acts through chat yet.") } else {
                XCTAssertTrue(a.hasPrefix("\(refused.count) recent act"), a)
                XCTAssertTrue(a.hasSuffix(", \(refused.filter { $0 }.count) refused"), a)
            }
        }
    }
}
