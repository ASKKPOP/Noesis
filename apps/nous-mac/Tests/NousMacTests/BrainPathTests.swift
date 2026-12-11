import XCTest
@testable import NousMac

/// P-BRAINPATH-01…03 on generated PATHs and settings (a seeded generator; NOUS_TEST_SEED fixes it, the seed
/// is printed). An app opened from the Dock gets /usr/bin:/bin:/usr/sbin:/sbin, so the Brain's tools found no
/// `docker` and offered no run_code (2026-12-06).
final class BrainPathTests: XCTestCase {
    typealias Gen = BrainChoiceTests.Gen
    static let cases = 5_000
    static let dock = "/usr/bin:/bin:/usr/sbin:/sbin"

    static func pick<T>(_ xs: [T], _ g: inout Gen) -> T { xs[Int.random(in: 0..<xs.count, using: &g)] }

    /// A PATH as an app may inherit it: none, empty, the Dock's, or folders in any order, some repeated,
    /// with empty segments.
    static func randomPath(_ g: inout Gen) -> String? {
        switch Int.random(in: 0..<6, using: &g) {
        case 0: return nil
        case 1: return ""
        case 2: return dock
        default:
            let pool = BrainLaunch.toolFolders + ["/Users/me/.cargo/bin", "/Users/me/.docker/bin", "/opt/x bin", "relative", ""]
            return (0..<Int.random(in: 0...8, using: &g)).map { _ in pick(pool, &g) }.joined(separator: ":")
        }
    }

    static func entries(_ path: String?) -> [String] { (path ?? "").split(separator: ":").map(String.init) }

    func testP_BRAINPATH_01_02_03_onGeneratedPaths() {
        var g = Gen(state: BrainEngineTests.seed())
        for n in 0..<Self.cases {
            let inherited = Self.randomPath(&g)
            let got = BrainLaunch.toolPath(inherited)
            let out = Self.entries(got), own = Self.entries(inherited)
            // P-BRAINPATH-01: every tool folder is on it
            for f in BrainLaunch.toolFolders { XCTAssertTrue(out.contains(f), "case \(n): \(f) missing from \(got)") }
            // P-BRAINPATH-02: the app's own folders come first, unchanged and in order
            XCTAssertEqual(Array(out.prefix(own.count)), own, "case \(n)")
            // P-BRAINPATH-03: only missing tool folders are added, each once; doing it again changes nothing
            let added = Array(out.dropFirst(own.count))
            XCTAssertEqual(added, BrainLaunch.toolFolders.filter { !own.contains($0) }, "case \(n)")
            XCTAssertEqual(BrainLaunch.toolPath(got), got, "case \(n)")
        }
        XCTAssertEqual(BrainLaunch.toolPath(Self.dock), "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin")
    }

    /// Through the launch itself: either engine gets the tool folders, unless the owner set PATH in
    /// Settings' extra environment, which is kept as written.
    func testP_BRAINPATH_01_theLaunchCarriesIt() {
        var g = Gen(state: BrainEngineTests.seed() &+ 1)
        var started = 0, owned = 0
        for n in 0..<Self.cases {
            var s = BrainEngineTests.randomSettings(&g)
            let ownPath: String? = Self.pick([nil, nil, nil, "/only/mine"], &g)
            if let p = ownPath { s.extraEnv += "\nPATH=\(p)" }
            var base = ["HOME": "/Users/me"]
            if let p = Self.randomPath(&g) { base["PATH"] = p }
            let got = BrainLaunch.command(s, secret: "s", nousName: "Sophia", credential: BrainCredential(key: .anthropic, value: "sk-ant-abc"),
                                          rustProgram: "/Applications/Nous.app/Contents/MacOS/noesis-brain",
                                          base: base, isExecutable: { _ in true })
            guard case .success(let c) = got else { continue }
            started += 1
            if let p = ownPath {
                owned += 1
                XCTAssertEqual(c.environment["PATH"], p, "case \(n): the owner's PATH is kept")
            } else {
                XCTAssertEqual(c.environment["PATH"], BrainLaunch.toolPath(base["PATH"]), "case \(n)")
            }
        }
        XCTAssertGreaterThan(started, 1_000)
        XCTAssertGreaterThan(owned, 200)
    }
}
