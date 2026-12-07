import XCTest
@testable import NousMac

/// The Nous ID the app shows and the Brain sends (P-ENROLL-01), and when the app restarts the
/// Brain (P-ENROLL-02). Generated inputs: ENROLL_SEED / ENROLL_RUNS repeat a run; the seed is
/// printed every time.
final class EnrollTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["ENROLL_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["ENROLL_RUNS"] ?? "") ?? 1000
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    /// The Grid's own rules, read from grid/src/util/id-patterns.ts.
    func gridRegex(_ name: String) throws -> NSRegularExpression {
        let text = try String(contentsOf: Self.repo.appendingPathComponent("grid/src/util/id-patterns.ts"), encoding: .utf8)
        let line = try XCTUnwrap(text.split(separator: "\n").first { $0.contains("export const \(name) = /") })
        let body = String(line.split(separator: "/", maxSplits: 1)[1])
        let pattern = String(body[..<body.range(of: "/", options: .backwards)!.lowerBound])
        return try NSRegularExpression(pattern: pattern, options: body.hasSuffix("/i;") ? [.caseInsensitive] : [])
    }
    func matches(_ re: NSRegularExpression, _ s: String) -> Bool {
        re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s))?.range == NSRange(s.startIndex..., in: s)
    }

    func testP01GeneratedNamesGiveAnIDTheGridAccepts() throws {
        print("[P-ENROLL-01] seed=\(seed) runs=\(runs)")
        let nousRE = try gridRegex("NOUS_EXISTENCE_DID_RE"), systemRE = try gridRegex("SYSTEM_AGENT_DID_RE")
        var g = Gen(state: seed)
        let alphabet = Array("abcXYZ019_- !:./ÜüŞİıΩ漢\t") + ["sophia", "hermes", "themis", "june"].flatMap { Array($0) }
        for _ in 0..<runs {
            let name = String((0..<g.int(20)).map { _ in g.pick(alphabet) })
                + (g.int(4) == 0 ? g.pick(["sophia", "hermes", "themis", "Sophia"]) : "")
            let slug = NousID.slug(name)
            guard let did = NousID.did(name: name, override: nil) else { XCTAssertTrue(slug.isEmpty, name); continue }
            if NousID.systemAgents.contains(slug) {
                XCTAssertTrue(matches(systemRE, did), did)
            } else {
                XCTAssertEqual(did, "did:noesis:nous:\(slug)")
                XCTAssertTrue(matches(nousRE, did), did)
            }
            XCTAssertEqual(NousID.did(name: name, override: " did:noesis:nous:x "), "did:noesis:nous:x")
        }
    }

    /// The same cases the Brain checks (brain/test/fixtures/nous-id-cases.json): one rule, two languages.
    func testP01SharedFixtureMatchesTheBrain() throws {
        struct Case: Decodable { let name: String; let did: String? }
        struct File: Decodable { let cases: [Case] }
        let data = try Data(contentsOf: Self.repo.appendingPathComponent("brain/test/fixtures/nous-id-cases.json"))
        let file = try JSONDecoder().decode(File.self, from: data)
        XCTAssertGreaterThan(file.cases.count, 10)
        for c in file.cases { XCTAssertEqual(NousID.did(name: c.name, override: nil), c.did, c.name) }
    }

    func testP02OnlyAGridRefusalStopsTheRestarts() {
        print("[P-ENROLL-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let noise = ["INFO listening", "Traceback (most recent call last):", "ERROR something", "[app] starting", ""]
        for _ in 0..<runs {
            let status: Int32 = g.int(3) == 0 ? 78 : Int32(g.pick([0, 1, 2, 15, 77, 79, 137, 255]))
            var logs = (0..<g.int(6)).map { _ in g.pick(noise) }
            var reason: String?
            if g.int(2) == 0 {
                reason = "civic-did request refused for did:noesis:nous:june: http_400 r\(g.int(1000))"
                logs.append("2026-12-02 ERROR __main__: GRID_REFUSED: \(reason!)")
                logs += (0..<g.int(3)).map { _ in g.pick(noise) }
            }
            let out = BrainExit.refusal(status: status, logs: logs)
            if status != 78 {
                XCTAssertNil(out, "exit \(status) must be restarted")
            } else {
                XCTAssertEqual(out, reason ?? "the Grid refused this Nous")
            }
        }
    }
}
