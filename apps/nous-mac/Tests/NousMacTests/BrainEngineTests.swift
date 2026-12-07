import XCTest
@testable import NousMac

/// P-BRAINENG-01…03 on generated settings (a seeded generator; NOUS_TEST_SEED fixes it, the seed is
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
        s.brainEngine = Bool.random(using: &g) ? .rust : .python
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

    /// The Python launch as the app did it before the engine switch (BrainProcess.start, 2026-12-01), plus the
    /// own-clock switch added since (D-MIND-10).
    static func oldPython(_ s: AppSettings, secret: String, name: String, key: String?, base: [String: String],
                          exists: (String) -> Bool) -> Result<BrainCommand, LaunchProblem> {
        guard !s.brainDir.isEmpty else { return .failure(LaunchProblem(BrainLaunch.notInstalled)) }
        guard exists(s.python) else { return .failure(LaunchProblem("Python was not found at \(s.python). Check Settings.")) }
        guard !s.configPath.isEmpty else { return .failure(LaunchProblem("Choose a Nous configuration first.")) }
        var env = base
        env["BRAIN_HTTP_SECRET"] = secret
        env["BRAIN_HTTP_PORT"] = String(s.httpPort)
        env["BRAIN_HTTP_HOST"] = "127.0.0.1"
        env["NOUS_CONFIG"] = s.configPath
        env["NOUS_HOME"] = BrainEnv.home(configPath: s.configPath).path  // since D-MIND-11
        env["PYTHONUNBUFFERED"] = "1"
        env["BRAIN_DATA_DIR"] = s.brainDataDir.path
        env["NOUS_NAME"] = name.lowercased()
        // Since 2026-12-02 (D-MIND-10): a Nous not joining a Grid keeps its own clock.
        if s.joinGrid, let grid = s.grid { env["GRID_URL"] = grid.absoluteString } else { env["BRAIN_OWN_CLOCK"] = "on" }
        switch BrainEnv.llm(s, anthropicKey: key) {
        case .failure(let why): return .failure(LaunchProblem(why.message))
        case .success(let llm): env.merge(llm) { _, chosen in chosen }
        }
        env["PATH"] = BrainLaunch.toolPath(base["PATH"])  // since 2026-12-06 (P-BRAINPATH-01)
        env.merge(s.environment) { _, extra in extra }
        return .success(BrainCommand(executable: s.python, arguments: ["-m", "noesis_brain"], directory: s.brainDir, environment: env))
    }

    /// The entries both engines must agree on (P-BRAINENG-03).
    static let shared = ["BRAIN_HTTP_SECRET", "BRAIN_HTTP_PORT", "BRAIN_HTTP_HOST", "BRAIN_DATA_DIR", "NOUS_NAME",
                         "LLM_PROVIDER", "LLM_MODEL", "OLLAMA_HOST", "ANTHROPIC_API_KEY", "HOME", "GRID_URL"]

    func testP_BRAINENG_01_02_03_theLaunchFollowsTheChoice() {
        var g = Gen(state: Self.seed())
        var started = [BrainEngine.python: 0, .rust: 0]
        var onGrid = 0
        var tools = 0
        for n in 0..<Self.cases {
            let s = Self.randomSettings(&g)
            let key: String? = Self.pick([nil, "", "sk-ant-abc"], &g)
            let program: String? = Self.pick([nil, "/Applications/Nous.app/Contents/MacOS/noesis-brain", "/gone/noesis-brain"], &g)
            let present: Set<String> = Set([s.python, "/Applications/Nous.app/Contents/MacOS/noesis-brain"].filter { _ in Bool.random(using: &g) })
            let exists = { (p: String) in present.contains(p) }
            let base = ["HOME": "/Users/me", "PATH": "/usr/bin", "NOUS_CONFIG": "/from/outside.yaml"]
            let name = Self.pick(["Kai", "Sophia", "Ünï Nous", ""], &g)
            let got = BrainLaunch.command(s, secret: "secret-\(n)", nousName: name, anthropicKey: key,
                                          rustProgram: program, base: base, isExecutable: exists)
            switch s.brainEngine {
            case .python:
                // P-BRAINENG-01: exactly as before, whatever the Rust program
                let old = Self.oldPython(s, secret: "secret-\(n)", name: name, key: key, base: base, exists: exists)
                XCTAssertEqual(got, old, "case \(n)")
                if case .success = got { started[.python, default: 0] += 1 }
            case .rust:
                guard let p = program, exists(p) else {
                    XCTAssertEqual(got, .failure(LaunchProblem(BrainLaunch.rustMissing)), "case \(n)")
                    continue
                }
                switch got {
                case .failure(let why):
                    // only the configuration or the Claude key may still stop it — never Python or a Brain folder
                    XCTAssertTrue(why.message == BrainLaunch.noConfig || why == LaunchProblem(BrainEnvError.noKey.message), "case \(n): \(why)")
                    XCTAssertEqual(s.configPath.isEmpty, why.message == BrainLaunch.noConfig)
                case .success(let c):
                    started[.rust, default: 0] += 1
                    XCTAssertEqual(c.executable, p)
                    XCTAssertEqual(c.arguments, [])
                    // P-BRAINENG-02 (since port piece P3a): on a Grid exactly when the Nous joins one
                    XCTAssertEqual(c.environment["GRID_URL"] != nil && c.environment["GRID_URL"] != "", BrainLaunch.joinsGrid(s), "case \(n)")
                    if BrainLaunch.joinsGrid(s) { onGrid += 1 }
                    XCTAssertNil(c.environment["PYTHONUNBUFFERED"])
                    XCTAssertEqual(c.environment["BRAIN_HTTP_HOST"], "127.0.0.1")
                    // P-BRAINENG-01: its tools come from the installed Brain package when there is one
                    if !s.brainDir.isEmpty && exists(s.python) {
                        let doc = try? JSONSerialization.jsonObject(with: Data((c.environment["NOUS_TOOLS"] ?? "").utf8)) as? [String: Any]
                        XCTAssertEqual(doc?["command"] as? String, s.python, "case \(n)")
                        XCTAssertEqual(doc?["args"] as? [String], ["-m", "noesis_brain.connectors.tools_server"], "case \(n)")
                        tools += 1
                    } else {
                        XCTAssertNil(c.environment["NOUS_TOOLS"], "case \(n): no installed Brain, no tools")
                    }
                    // P-BRAINENG-03: the same Nous as the Python engine would get
                    var py = s
                    py.brainEngine = .python
                    py.brainDir = s.brainDir.isEmpty ? "/b" : s.brainDir
                    if case .success(let pc) = BrainLaunch.command(py, secret: "secret-\(n)", nousName: name, anthropicKey: key,
                                                                   rustProgram: program, base: base, isExecutable: { _ in true }) {
                        for k in Self.shared { XCTAssertEqual(c.environment[k], pc.environment[k], "case \(n): \(k)") }
                        // the same file: Python reads a relative path from its Brain folder
                        let pythonReads = pc.environment["NOUS_CONFIG"]!.hasPrefix("/") || s.brainDir.isEmpty
                            ? pc.environment["NOUS_CONFIG"]! : (py.brainDir as NSString).appendingPathComponent(pc.environment["NOUS_CONFIG"]!)
                        if s.environment["NOUS_CONFIG"] == nil { XCTAssertEqual(c.environment["NOUS_CONFIG"], pythonReads, "case \(n)") }
                    }
                }
            }
            // the Brain package is downloaded when there is none, for either engine (the Rust engine's tools)
            XCTAssertEqual(BrainLaunch.needsPythonInstall(s), s.brainDir.isEmpty)
        }
        // the generator reaches every outcome
        XCTAssertGreaterThan(started[.python]!, 50)
        XCTAssertGreaterThan(started[.rust]!, 50)
        XCTAssertGreaterThan(onGrid, 20)
        XCTAssertGreaterThan(tools, 20)
    }

    /// P-BRAINENG-04: the Rust Brain is the default — for new settings, and for settings saved before the
    /// engine switch existed, except a Nous that joins a Grid (only the Python Brain runs it); a saved
    /// choice is kept.
    func testP_BRAINENG_04_rustIsTheDefault() throws {
        XCTAssertEqual(AppSettings().brainEngine, .rust)
        for joins in [false, true] {
            for env in ["", "GRID_URL=https://g.example", "GRID_URL="] {
                var raw: [String: Any] = ["brainDir": "/b", "configPath": "/c.yaml", "httpPort": 8090, "joinGrid": joins, "extraEnv": env]
                let old = try JSONDecoder().decode(AppSettings.self, from: JSONSerialization.data(withJSONObject: raw))
                XCTAssertEqual(old.brainEngine, BrainLaunch.joinsGrid(old) ? .python : .rust, "joins \(joins), env \(env)")
                for chosen in BrainEngine.allCases {
                    raw["brainEngine"] = chosen.rawValue
                    let kept = try JSONDecoder().decode(AppSettings.self, from: JSONSerialization.data(withJSONObject: raw))
                    XCTAssertEqual(kept.brainEngine, chosen, "a saved choice is kept")
                }
            }
        }
    }

    func testSettingsSavedBeforeTheSwitchKeepAGridNousOnPython() throws {
        let old = #"{"brainDir":"/b","configPath":"/c.yaml","httpPort":8090,"joinGrid":true}"#
        let s = try JSONDecoder().decode(AppSettings.self, from: Data(old.utf8))
        XCTAssertEqual(s.brainEngine, .python)
        var r = s
        r.brainEngine = .rust
        let back = try JSONDecoder().decode(AppSettings.self, from: JSONEncoder().encode(r))
        XCTAssertEqual(back.brainEngine, .rust)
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
                                                          anthropicKey: nil, rustProgram: program,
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
