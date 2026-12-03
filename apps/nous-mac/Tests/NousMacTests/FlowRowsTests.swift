import XCTest
@testable import NousMac

/// The Dashboard's wrapping chip strip (P-FLOW-01). Generated inputs: FLOW_SEED / FLOW_RUNS repeat a run; the seed is printed.
final class FlowRowsTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["FLOW_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["FLOW_RUNS"] ?? "") ?? 2000

    // P-FLOW-01: every item once, in order, on no empty line; a line of several items fits the width; a new line
    // starts only when the next item would not have fitted on the line before it.
    func testP01Lines() {
        print("[P-FLOW-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var wrapped = 0, oversize = 0
        for _ in 0..<runs {
            let n = g.int(12)
            let maxWidth = Double(40 + g.int(800))
            let widths = (0..<n).map { _ in g.int(10) == 0 ? Double(maxWidth) + Double(g.int(200)) : Double(10 + g.int(Int(maxWidth))) / Double(1 + g.int(4)) }
            let spacing = Double(g.int(13))
            let rows = FlowRows.rows(widths: widths, maxWidth: maxWidth, spacing: spacing)
            XCTAssertEqual(rows.flatMap { $0 }, Array(0..<n))
            XCTAssertFalse(rows.contains { $0.isEmpty })
            func width(_ r: [Int]) -> Double { r.map { widths[$0] }.reduce(0, +) + spacing * Double(max(r.count - 1, 0)) }
            for r in rows {
                if r.count > 1 { XCTAssertLessThanOrEqual(width(r), maxWidth) } else if widths[r[0]] > maxWidth { oversize += 1 }
            }
            for (a, b) in zip(rows, rows.dropFirst()) {
                wrapped += 1
                XCTAssertGreaterThan(width(a) + spacing + widths[b[0]], maxWidth, "broke a line that still had room")
            }
        }
        print("[P-FLOW-01] line breaks=\(wrapped) oversize=\(oversize)")
        XCTAssertGreaterThan(wrapped, runs / 2, "the generator must reach line breaks")
        XCTAssertGreaterThan(oversize, 0, "the generator must reach items wider than the line")
        XCTAssertEqual(FlowRows.rows(widths: [], maxWidth: 100, spacing: 8), [])
        XCTAssertEqual(FlowRows.rows(widths: [50, 42, 10], maxWidth: 100, spacing: 8), [[0, 1], [2]])
        XCTAssertEqual(FlowRows.rows(widths: [50, 43], maxWidth: 100, spacing: 8), [[0], [1]])
    }
}
