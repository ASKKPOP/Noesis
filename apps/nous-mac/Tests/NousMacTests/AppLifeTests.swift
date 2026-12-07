import XCTest
@testable import NousMac

/// The app's work runs for its whole life, whatever its window does (P-BGRUN-02). Generated event sequences:
/// APPLIFE_SEED / APPLIFE_RUNS repeat a run.
final class AppLifeTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["APPLIFE_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["APPLIFE_RUNS"] ?? "") ?? 2000

    private func run(_ events: [AppLife.Event]) -> [(at: Int, step: AppLife.Step)] {
        var state = AppLife.State()
        var out: [(Int, AppLife.Step)] = []
        for (i, e) in events.enumerated() {
            let r = AppLife.next(state, e)
            state = r.state
            out += r.steps.map { (i, $0) }
        }
        return out
    }

    // P-BGRUN-02: the work starts once, at the first launch before any quit, with or without a window; quitting runs
    // once, at the first terminate; a window opening or closing never starts, stops or repeats anything.
    func testWorkFollowsTheAppNotTheWindow() {
        print("[P-BGRUN-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var noWindowStarts = 0, quits = 0
        for _ in 0..<runs {
            let events = (0..<g.int(16)).map { _ in g.pick(AppLife.Event.allCases) }
            let steps = run(events)
            let firstEnd = events.firstIndex(of: .terminating) ?? events.count
            let firstLaunch = events.prefix(firstEnd).firstIndex(of: .launched)
            let starts = steps.filter { $0.step == .startWork }
            let ends = steps.filter { $0.step == .quit }
            XCTAssertEqual(starts.map(\.at), firstLaunch.map { [$0] } ?? [], "\(events)")
            XCTAssertEqual(ends.map(\.at), events.contains(.terminating) ? [firstEnd] : [], "\(events)")
            for s in steps { XCTAssertFalse([.windowOpened, .windowClosed].contains(events[s.at]), "\(events)") }
            // Without its window events, the same sequence does exactly the same.
            let bare = events.filter { $0 == .launched || $0 == .terminating }
            XCTAssertEqual(run(bare).map(\.step), steps.map(\.step), "\(events)")
            if let at = firstLaunch, !events.prefix(at + 1).contains(.windowOpened) { noWindowStarts += 1 }
            if !ends.isEmpty { quits += 1 }
        }
        print("[P-BGRUN-02] starts with no window yet: \(noWindowStarts), quits: \(quits)")
        XCTAssertGreaterThan(noWindowStarts, runs / 20)
        XCTAssertGreaterThan(quits, runs / 5)
    }

    // P-BGRUN-02: the case that was broken — the app opens with no window and its window never opens.
    func testOpensWithNoWindow() {
        XCTAssertEqual(run([.launched]).map(\.step), [.startWork])
        XCTAssertEqual(run([.launched, .terminating]).map(\.step), [.startWork, .quit])
        XCTAssertEqual(run([.launched, .windowOpened, .windowClosed, .terminating]).map(\.step), [.startWork, .quit])
    }
}
