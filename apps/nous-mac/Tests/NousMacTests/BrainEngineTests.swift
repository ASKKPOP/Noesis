import XCTest
@testable import NousMac

/// P-BRAINENG-01, 02, 04, 05 on generated settings (a seeded generator; NOUS_TEST_SEED fixes it, the seed is
/// printed), and the bundled Rust program started the way the app starts it.
final class BrainEngineTests: XCTestCase {
    typealias Gen = BrainChoiceTests.Gen
    static let cases = 5_000

    static func seed() -> UInt64 {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("[BrainEngineTests] NOUS_TEST_SEED=\(seed)")
        return seed
    }

    static func pick<T>(_ xs: [T], _ g: inout Gen) -> T { xs[Int.random(in: 0..<xs.count, using: &g)] }

    static func randomSettings(_ g: inout Gen) -> AppSettings {
        var s = BrainChoiceTests.randomSettings(&g)
        s.brainEngine = .rust
        s.brainDir = pick(["", "/Users/me/Noesis/brain", "/Applications/Brain/brain", "relative/brain"], &g)
        s.pythonPath = pick([".venv/bin/python", "/usr/bin/python3", "python"], &g)
        s.configPath = pick(["", "/Users/me/kai.yaml", "data/nous/sophia.yaml", "nous.yml", "/tmp/a b/c.yaml"], &g)
        s.httpPort = Int.random(in: 1024...65535, using: &g)
        s.joinGrid = Bool.random(using: &g)
        s.gridURL = pick(["https://api.noesiis.com", "http://insecure.example", "", "https://grid.example/x"], &g)
        s.extraEnv = pick(["", "GRID_URL=https://g.example", "GRID_URL=", "LLM_MODEL=x\nNOUS_CONFIG=/override.yaml",
                           "# GRID_URL=https://g.example", "FOO=bar"], &g)
        return s
    }

    func testP_BRAINENG_01_02_theLaunchIsAlwaysTheRustBrain() {
        var g = Gen(state: Self.seed())
        var started = 0, onGrid = 0, tools = 0, refusedNoProgram = 0
        for n in 0..<Self.cases {
            let s = Self.randomSettings(&g)
            let key: String? = Self.pick([nil, "", "sk-ant-abc"], &g)
            let program: String? = Self.pick([nil, "/Applications/Nous.app/Contents/MacOS/noesis-brain", "/gone/noesis-brain"], &g)
            let present: Set<String> = Set([s.python, "/Applications/Nous.app/Contents/MacOS/noesis-brain"].filter { _ in Bool.random(using: &g) })
            let exists = { (p: String) in present.contains(p) }
            let base = ["HOME": "/Users/me", "PATH": "/usr/bin", "NOUS_CONFIG": "/from/outside.yaml"]
            let name = Self.pick(["Kai", "Sophia", "Ünï Nous", ""], &g)
            let got = BrainLaunch.command(s, secret: "secret-\(n)", nousName: name, credential: key.map { BrainCredential(key: .anthropic, value: $0) },
                                          rustProgram: program, base: base, isExecutable: exists)
            guard let p = program, exists(p) else {
                XCTAssertEqual(got, .failure(LaunchProblem(BrainLaunch.rustMissing)), "case \(n)")
                refusedNoProgram += 1
                continue
            }
            switch got {
            case .failure(let why):
                XCTAssertTrue(why.message == BrainLaunch.noConfig || why == LaunchProblem(BrainEnvError.noKey(.anthropic).message)
                              || (why.message == BrainLaunch.invalidGrid && s.joinGrid && s.grid == nil), "case \(n): \(why)")
                XCTAssertEqual(s.configPath.isEmpty, why.message == BrainLaunch.noConfig)
            case .success(let c):
                started += 1
                // P-BRAINENG-01: the program inside the app, never `python`
                XCTAssertEqual(c.executable, p)
                XCTAssertEqual(c.arguments, [])
                XCTAssertFalse(c.executable.hasSuffix("python") || c.executable.contains("/.venv/"), "case \(n)")
                XCTAssertNil(c.environment["PYTHONUNBUFFERED"])
                // P-BRAINENG-02 (since port piece P3a): on a Grid exactly when the Nous joins one
                XCTAssertEqual(c.environment["GRID_URL"] != nil && c.environment["GRID_URL"] != "", BrainLaunch.joinsGrid(s), "case \(n)")
                if BrainLaunch.joinsGrid(s) { onGrid += 1 }
                XCTAssertEqual(c.environment["BRAIN_HTTP_HOST"], "127.0.0.1")
                // its research tools come from the installed Brain package when there is one; only they run Python
                if !s.brainDir.isEmpty && exists(s.python) {
                    let doc = try? JSONSerialization.jsonObject(with: Data((c.environment["NOUS_TOOLS"] ?? "").utf8)) as? [String: Any]
                    XCTAssertEqual(doc?["command"] as? String, s.python, "case \(n)")
                    XCTAssertEqual(doc?["args"] as? [String], ["-m", "noesis_brain.connectors.tools_server"], "case \(n)")
                    tools += 1
                } else {
                    XCTAssertNil(c.environment["NOUS_TOOLS"], "case \(n): no installed Brain, no tools")
                }
            }
            // the Brain package is downloaded when there is none (the Rust engine's tools)
            XCTAssertEqual(BrainLaunch.needsPythonInstall(s), s.brainDir.isEmpty)
        }
        // the generator reaches every outcome
        XCTAssertGreaterThan(started, 50)
        XCTAssertGreaterThan(refusedNoProgram, 50)
        XCTAssertGreaterThan(onGrid, 20)
        XCTAssertGreaterThan(tools, 20)
    }

    // P-JOINROUTE-01
    func testP_JOINROUTE_01_launchUsesTheChosenGridAndItsClock() {
        var g = Gen(state: Self.seed())
        for n in 0..<1_000 {
            var s = AppSettings()
            s.configPath = "/fixture/nous.yaml"
            s.joinGrid = Bool.random(using: &g)
            s.gridURL = Self.pick(["https://configured.example", "https://configured.example/path",
                                   "http://invalid.example", ""], &g)
            let legacy = Self.pick([nil, "", "https://saved.example", "wss://saved.example"], &g)
            let follow = Self.pick([nil, "off", "on"], &g)
            s.extraEnv = [legacy.map { "GRID_URL=\($0)" }, follow.map { "BRAIN_CLOCK_FOLLOW=\($0)" },
                          "BRAIN_OWN_CLOCK=off", "BRAIN_OWN_CLOCK_SECONDS=37"].compactMap { $0 }.joined(separator: "\n")
            let inherited = Self.pick([[:], ["GRID_URL": "https://inherited.example",
                                             "BRAIN_OWN_CLOCK": "on", "BRAIN_CLOCK_FOLLOW": "off"]], &g)
            let command = BrainLaunch.command(s, secret: "fixture", nousName: "test", credential: nil,
                                              rustProgram: "/fixture/noesis-brain", base: inherited,
                                              isExecutable: { _ in true })

            let validConfigured = s.gridURL.hasPrefix("https://")
            if s.joinGrid && !validConfigured {
                XCTAssertEqual(command, .failure(LaunchProblem(BrainLaunch.invalidGrid)), "case \(n)")
                continue
            }
            guard case .success(let launch) = command else {
                return XCTFail("case \(n): valid settings did not launch")
            }
            let legacyTarget = legacy.flatMap { $0.isEmpty ? nil : $0 }
            let expected = s.joinGrid ? s.gridURL : legacyTarget
            XCTAssertEqual(launch.environment["GRID_URL"], expected, "case \(n)")
            XCTAssertEqual(launch.environment["BRAIN_OWN_CLOCK"], expected == nil ? "on" : nil, "case \(n)")
            XCTAssertEqual(launch.environment["BRAIN_CLOCK_FOLLOW"], expected == nil ? nil : follow, "case \(n)")
            XCTAssertEqual(launch.environment["BRAIN_OWN_CLOCK_SECONDS"], "37", "case \(n)")
            XCTAssertEqual(BrainLaunch.joinsGrid(s), expected != nil, "case \(n)")
        }
    }

    /// P-BRAINENG-05: the Python Brain never starts. Even if the engine were somehow `python`, whatever
    /// the settings, the program, the Brain folder or what exists on disk, the answer is the same refusal.
    func testP_BRAINENG_05_pythonNeverStarts() {
        var g = Gen(state: Self.seed() &+ 7)
        for n in 0..<Self.cases {
            var s = Self.randomSettings(&g)
            s.brainEngine = .python
            let program: String? = Self.pick([nil, "/Applications/Nous.app/Contents/MacOS/noesis-brain"], &g)
            let all = Bool.random(using: &g)
            let got = BrainLaunch.command(s, secret: "s", nousName: "Kai", credential: BrainCredential(key: .anthropic, value: "sk-ant-abc"),
                                          rustProgram: program, base: ["HOME": "/Users/me"], isExecutable: { _ in all })
            XCTAssertEqual(got, .failure(LaunchProblem(BrainLaunch.pythonOff)), "case \(n)")
        }
    }

    /// P-BRAINENG-04 (revised 2026-12-06): the Rust Brain is the only engine — whatever a saved file says
    /// (no engine, "rust", "python"), whether or not the Nous joins a Grid, the settings come back on Rust.
    func testP_BRAINENG_04_aSavedFileAlwaysLoadsOnRust() throws {
        XCTAssertEqual(AppSettings().brainEngine, .rust)
        for joins in [false, true] {
            for env in ["", "GRID_URL=https://g.example", "GRID_URL="] {
                var raw: [String: Any] = ["brainDir": "/b", "configPath": "/c.yaml", "httpPort": 8090, "joinGrid": joins, "extraEnv": env]
                let none = try JSONDecoder().decode(AppSettings.self, from: JSONSerialization.data(withJSONObject: raw))
                XCTAssertEqual(none.brainEngine, .rust, "joins \(joins), env \(env)")
                for chosen in BrainEngine.allCases {
                    raw["brainEngine"] = chosen.rawValue
                    let loaded = try JSONDecoder().decode(AppSettings.self, from: JSONSerialization.data(withJSONObject: raw))
                    XCTAssertEqual(loaded.brainEngine, .rust, "a saved \(chosen.rawValue) loads on Rust")
                }
                raw["brainEngine"] = "something-else"
                XCTAssertEqual(try JSONDecoder().decode(AppSettings.self, from: JSONSerialization.data(withJSONObject: raw)).brainEngine, .rust)
            }
        }
    }

    func testAGridNousSavedOnPythonLoadsAndLaunchesOnRust() throws {
        let old = #"{"brainDir":"/b","configPath":"/c.yaml","httpPort":8090,"joinGrid":true,"gridURL":"https://api.noesiis.com","brainEngine":"python"}"#
        let s = try JSONDecoder().decode(AppSettings.self, from: Data(old.utf8))
        XCTAssertEqual(s.brainEngine, .rust)
        let back = try JSONDecoder().decode(AppSettings.self, from: JSONEncoder().encode(s))
        XCTAssertEqual(back.brainEngine, .rust)
        guard case .success(let c) = BrainLaunch.command(s, secret: "s", nousName: "Sophia", credential: nil,
                                                          rustProgram: "/A/Nous.app/Contents/MacOS/noesis-brain",
                                                          base: ["HOME": "/h"], isExecutable: { _ in true })
        else { return XCTFail("a Grid Nous saved on Python must start on Rust") }
        XCTAssertEqual(c.executable, "/A/Nous.app/Contents/MacOS/noesis-brain")
        XCTAssertEqual(c.environment["GRID_URL"], "https://api.noesiis.com")
    }

    /// The Rust program the build makes, started with the app's own launch command: it answers the
    /// app's routes with the app's secret (P-BRAINENG-03). Skipped when the program was not built.
    func testTheBundledProgramServesTheApp() throws {
        let program = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("../../brain-rs/target/release/noesis-brain").standardized.path
        try XCTSkipUnless(FileManager.default.isExecutableFile(atPath: program), "build brain-rs first (cargo build --release)")
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("nous-engine-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let config = tmp.appendingPathComponent("kai.yaml")
        try "identity: {name: Kai, archetype: The Listener}\n".write(to: config, atomically: true, encoding: .utf8)
        var s = AppSettings()
        s.brainEngine = .rust
        s.configPath = config.path
        s.httpPort = Int.random(in: 20_000...40_000)
        s.extraEnv = "BRAIN_DATA_DIR=\(tmp.appendingPathComponent("data").path)"   // keep the test out of Application Support
        guard case .success(let c) = BrainLaunch.command(s, secret: "engine-test-secret-0123456789abcdef", nousName: "Kai",
                                                          credential: nil, rustProgram: program,
                                                          base: ProcessInfo.processInfo.environment,
                                                          isExecutable: { FileManager.default.isExecutableFile(atPath: $0) })
        else { return XCTFail("the Rust engine should start") }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: c.executable)
        process.arguments = c.arguments
        process.currentDirectoryURL = tmp
        process.environment = c.environment
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        defer { process.terminate(); process.waitUntilExit() }
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(s.httpPort)/local/state")!)
        request.setValue("engine-test-secret-0123456789abcdef", forHTTPHeaderField: "X-Brain-Secret")
        var body: [String: Any]?
        for _ in 0..<100 where body == nil {
            let done = expectation(description: "answer")
            URLSession.shared.dataTask(with: request) { data, response, _ in
                if (response as? HTTPURLResponse)?.statusCode == 200, let data {
                    body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                }
                done.fulfill()
            }.resume()
            wait(for: [done], timeout: 5)
            if body == nil { Thread.sleep(forTimeInterval: 0.05) }
        }
        XCTAssertEqual(body?["name"] as? String, "Kai")
        XCTAssertEqual(body?["did"] as? String, "did:noesis:nous:kai")
        XCTAssertTrue(FileManager.default.fileExists(atPath: tmp.appendingPathComponent("data/nous.db").path))
    }
}
