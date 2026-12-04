import AppKit
import SwiftUI
import XCTest
@testable import NousMac

/// P-LIVESTATE-03: the Live State's Grid section is always there and always asks. Found 2026-12-04
/// on a running app: the section was a `Group` with nothing in it until data arrived, so its `.task`
/// never ran, `/local/grid` was never asked, and the section never appeared.
@MainActor
final class GridLifeSectionTests: XCTestCase {
    private func show(_ load: @escaping () async throws -> JSON) -> NSWindow {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 500), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        // As on the Live State screen: one section among others in a scrolling stack.
        window.contentView = NSHostingView(rootView: ScrollView { VStack(alignment: .leading) { Text("Overview"); GridLifeSection(load: load) } })
        window.orderFrontRegardless()
        return window
    }

    private func spin(until done: () -> Bool) {
        let end = Date().addingTimeInterval(5)
        while !done() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
    }

    func testTheSectionAsksTheBrainAsSoonAsItAppears() {
        var asked = 0
        let window = show { asked += 1; return .object(["joined": .bool(false)]) }
        spin { asked > 0 }
        XCTAssertGreaterThan(asked, 0)
        window.close()
    }

    func testItStillAsksWhenTheBrainDoesNotAnswer() {
        struct Gone: Error {}
        var asked = 0
        let window = show { asked += 1; throw Gone() }
        spin { asked > 0 }
        XCTAssertGreaterThan(asked, 0)
        window.close()
    }

    /// What the section shows, for any answer: in a Grid only when the Brain said `joined: true`,
    /// outside one only when it said `false`; anything else is not known, never hidden.
    func testStateOfAnyAnswer() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
        print("[P-LIVESTATE-03 section] seed=\(seed)")
        var state = seed
        func next(_ n: Int) -> Int { state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407; return Int((state >> 33) % UInt64(n)) }
        let values: [JSON] = [.null, .bool(true), .bool(false), .number(1), .number(0), .string("true"), .string(""), .array([]), .object([:])]
        for _ in 0..<1000 {
            var o: [String: JSON] = [:]
            if next(4) > 0 { o["joined"] = values[next(values.count)] }
            if next(2) == 0 { o["tick"] = values[next(values.count)] }
            let value: JSON? = next(5) == 0 ? nil : (next(8) == 0 ? values[next(values.count)] : .object(o))
            let problem: String? = next(2) == 0 ? nil : "unreachable"
            let got = GridLifeText.section(value, problem: problem)
            if let value, value["joined"] == .bool(true) { XCTAssertEqual(got, .joined) }
            else if let value, value["joined"] == .bool(false) { XCTAssertEqual(got, .offGrid) }
            else if value == nil && problem == nil { XCTAssertEqual(got, .reading) }
            else { XCTAssertEqual(got, .unknown) }
        }
    }
}
