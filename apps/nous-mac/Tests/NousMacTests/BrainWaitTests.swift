import XCTest
@testable import NousMac

/// Why a running Brain is not answering yet (P-APPWAIT-01). Generated inputs: APPWAIT_SEED /
/// APPWAIT_RUNS repeat a run; the seed is printed every time.
final class BrainWaitTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["APPWAIT_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["APPWAIT_RUNS"] ?? "") ?? 1000
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    /// One generated log line and what it is: (text, from the Brain?, the reason it gives when it says it waits).
    func line(_ g: inout Gen) -> (text: String, brain: Bool, reason: String?) {
        let n = g.int(1000)
        switch g.int(7) {
        case 0:
            let r = "did:noesis:nous:june has no approved registration yet. File one in the Portal (Account → Register a Nous) with this Brain key code: k\(n) — waiting for approval…"
            return ("[Brain] " + r, true, r)
        case 1:
            let r = g.pick(["The Grid cannot answer now (grid_unreachable (ReadTimeout)); trying again every \(n)s…",
                            "Token registration must wait (http_503); trying again in \(n)s…",
                            "Token-key binding must wait (http_429); trying again in \(n)s…"])
            return ("[Brain] " + r, true, r)
        case 2:
            return ("[Brain] " + g.pick(["on the Grid https://api.noesiis.com as did:noesis:civic:\(n)", "presence heartbeat error: e\(n)", ""]), true, nil)
        case 3: // the Brain's words from another speaker, or not at the start of the line: never the Brain's line
            return (g.pick(["[app] the Brain said: trying again in \(n)s…", " [Brain] x — waiting for approval…",
                            "note [Brain] trying again every \(n)s…", "[brain] trying again in \(n)s…"]), false, nil)
        default:
            return (g.pick(["", "[app] starting", "INFO listening \(n)", "GRID_REFUSED: http_400 r\(n)"]), false, nil)
        }
    }

    func testP01TheReasonIsTheBrainsNewestLineWhenItSaysItWaits() {
        print("[P-APPWAIT-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            var logs: [String] = []
            var expected: String?  // followed forward: each Brain line replaces what the one before said
            for _ in 0..<g.int(9) {
                let l = line(&g)
                logs.append(l.text)
                if l.brain { expected = l.reason }
            }
            XCTAssertEqual(BrainWait.reason(logs: logs), expected, "\(logs)")

            let usual = "usual \(g.int(1000))"
            let notAnswering = g.int(2) == 0, running = g.int(2) == 0
            let shown = BrainWait.explain(BrainAPIError(message: usual, notAnswering: notAnswering), running: running, logs: logs)
            if notAnswering, running, let expected {
                XCTAssertEqual(shown, BrainWait.lead + expected)
            } else {
                XCTAssertEqual(shown, usual, "nothing else changes what is shown: \(logs)")
            }
        }
    }

    func testP01AnyOtherErrorIsShownAsItIs() {
        struct Other: LocalizedError { var errorDescription: String? { "other" } }
        XCTAssertEqual(BrainWait.explain(Other(), running: true, logs: ["[Brain] x — waiting for approval…"]), "other")
    }

    /// P-APPWAIT-02 (D-APP-19): the Brain answers chat before and without its Grid; what the join waits for, or
    /// the Grid's refusal, is a sidebar notice beside the chat. The newest line that is the Brain's or a refusal
    /// decides; any other line changes nothing; a stopped Brain has no such notice.
    func testP02TheSidebarSaysWhatTheJoinWaitsForBesideTheChat() {
        print("[P-APPWAIT-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed ^ 0x5A5A_5A5A)
        let refused = { (why: String) in
            "The Grid refused this Nous (\(why.isEmpty ? "no reason given" : why)). It keeps chatting on this Mac only. Fix its registration on the Portal, then restart the Brain."
        }
        for _ in 0..<runs {
            var logs: [String] = []
            var expected: String?  // followed forward, line by line
            for _ in 0..<g.int(10) {
                if g.int(5) == 0 {
                    let why = g.pick(["", " ", "civic-did request refused for did:noesis:nous:june: http_400 bad_oath",
                                      "ML-DSA token key refused for did:noesis:nous:june: http_403 r\(g.int(99))", "brain token registration refused: http_401 é漢"])
                    logs.append(g.pick(["", "2026-12-02 ERROR __main__: ", "[Brain] "]) + BrainExit.marker + why)
                    expected = refused(why.trimmingCharacters(in: .whitespaces))
                } else {
                    let l = line(&g)
                    logs.append(l.text)
                    if let r = l.text.range(of: BrainExit.marker) {
                        expected = refused(l.text[r.upperBound...].trimmingCharacters(in: .whitespaces))
                    } else if l.brain {
                        expected = l.reason.map { "Not on the Grid yet: " + $0 + " Chat works meanwhile, on this Mac only." }
                    }
                }
            }
            XCTAssertEqual(BrainWait.notice(running: true, logs: logs), expected, "\(logs)")
            XCTAssertNil(BrainWait.notice(running: false, logs: logs), "a stopped Brain has no join notice")
        }
    }

    /// The words the app looks for are the words the Brain writes while it waits (brain-rs/server/src/grid.rs).
    func testP01TheMarkersAreTheBrainsOwnWords() throws {
        let source = try String(contentsOf: Self.repo.appendingPathComponent("brain-rs/server/src/grid.rs"), encoding: .utf8)
        let waits = source.components(separatedBy: "\n").filter { $0.contains("must wait (") || $0.contains("cannot answer now (") || $0.contains("waiting for approval") }
        XCTAssertGreaterThanOrEqual(waits.count, 5, "the Brain's waiting lines moved")
        for w in waits { XCTAssertTrue(BrainWait.markers.contains(where: w.contains), w) }
        XCTAssertTrue(source.contains("\"\(BrainWait.prefix)"), "the Brain no longer starts its lines with \(BrainWait.prefix)")
    }
}
