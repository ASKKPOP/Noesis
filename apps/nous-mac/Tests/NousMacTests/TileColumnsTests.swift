import XCTest
@testable import NousMac

/// The figure tiles' column count (P-TILE-01). Generated inputs: TILE_SEED / TILE_RUNS repeat a run; the seed is printed.
final class TileColumnsTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["TILE_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["TILE_RUNS"] ?? "") ?? 5000

    // P-TILE-01: between 1 and n columns; the tiles fit the width whenever one tile does; no more rows than the
    // most columns that fit would need; rows are balanced (the empty
    // places in the last row are fewer than the rows); all on one line whenever all fit.
    func testP01Columns() {
        print("[P-TILE-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let n = g.int(13)
            let minW = Double(60 + g.int(200)), sp = Double(g.int(20)), width = Double(g.int(2400))
            let c = TileColumns.count(n: n, width: width, minWidth: minW, spacing: sp)
            if n == 0 { XCTAssertEqual(c, 1); continue }
            XCTAssertTrue((1...n).contains(c))
            let fit = max(1, Int(((width + sp) / (minW + sp)).rounded(.down)))
            if fit >= 1 && width >= minW { XCTAssertLessThanOrEqual(Double(c) * minW + Double(c - 1) * sp, width + 1e-9) }
            let rows = (n + c - 1) / c
            XCTAssertEqual(rows, (n + min(n, fit) - 1) / min(n, fit), "used more rows than needed")
            XCTAssertLessThan(rows * c - n, rows, "a row left too empty")
            if fit >= n { XCTAssertEqual(c, n) }
        }
    }

    func testExamples() {
        XCTAssertEqual(TileColumns.count(n: 6, width: 1900, minWidth: 130, spacing: 12), 6)
        XCTAssertEqual(TileColumns.count(n: 6, width: 700, minWidth: 130, spacing: 12), 3)   // 5 fit → 3 + 3, not 5 + 1
        XCTAssertEqual(TileColumns.count(n: 4, width: 1400, minWidth: 130, spacing: 12), 4)
        XCTAssertEqual(TileColumns.count(n: 4, width: 400, minWidth: 130, spacing: 12), 2)
    }
}
