import SwiftUI
import XCTest
@testable import NousMac

final class GridZoneMapTests: XCTestCase {
    func testDrawingIncludesEveryCornerOfTheServicePolygon() {
        let outline = GridZoneMap.outline([
            CGPoint(x: 0, y: 0), CGPoint(x: 267, y: 0),
            CGPoint(x: 267, y: 200), CGPoint(x: 0, y: 200),
        ])
        XCTAssertTrue(outline.contains(CGPoint(x: 10, y: 10)))
        XCTAssertTrue(outline.contains(CGPoint(x: 260, y: 190)))
        XCTAssertFalse(outline.contains(CGPoint(x: 280, y: 100)))
    }
}
