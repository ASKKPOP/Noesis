import XCTest
@testable import NousMac

final class OMLXTests: XCTestCase {
    private static let cases = 1_200
    private var seed: UInt64 {
        UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? 70_018
    }

    // P-OMLX-01, P-OMLX-02: the selected origin, ID and optional key own the launch.
    func testOMLXLaunchEnvironment() throws {
        print("[P-OMLX-01/02] NOUS_TEST_SEED=\(seed) cases=\(Self.cases)")
        var gen = BrainChoiceTests.Gen(state: seed)
        for i in 0..<Self.cases {
            var settings = AppSettings()
            settings.brainProvider = .omlx
            settings.configPath = "/fixture/nous.yaml"
            settings.model = "ollama-\(i)"
            settings.omlxModel = "mlx-community/Qwen-\(gen.next())-α"
            let port = Int.random(in: 1...65535, using: &gen)
            let valid = Bool.random(using: &gen)
            let host = Bool.random(using: &gen) ? "localhost" : "127.0.0.1"
            settings.omlxHost = valid ? "http://\(host):\(port)/" :
                ["https://localhost:\(port)", "http://localhost:\(port)/v1", "http://localhost:\(port)?x",
                 "http://localhost:\(port)#x", "http://localhost@external.test:\(port)",
                 "http://localhost.external.test:\(port)", "http://127.0.0.2:\(port)",
                 "http://localhost:0", "http://localhost:65536"].randomElement(using: &gen)!
            let ownKey = "selected-\(gen.next())"
            settings.extraEnv = "OMLX_API_KEY=override\nOMLX_HOST=http://external.test\nLLM_PROVIDER=ollama\nLLM_MODEL=wrong\nNOUS_TOOLS=external"
            let credential = [nil, BrainCredential(key: .omlx, value: ownKey),
                              BrainCredential(key: .anthropic, value: "wrong")].randomElement(using: &gen)!
            let result = BrainLaunch.command(settings, secret: "session", nousName: "Fixture",
                credential: credential, rustProgram: "/fixture/brain",
                base: ["OMLX_API_KEY": "wrong", "OMLX_HOST": "http://external.test",
                       "OPENAI_API_KEY": "wrong", "ANTHROPIC_API_KEY": "wrong", "NOUS_TOOLS": "wrong",
                       "LLM_PROVIDER": "claude", "LLM_MODEL": "wrong"],
                isExecutable: { _ in true })
            if valid {
                let env = try result.get().environment
                XCTAssertEqual(env["LLM_PROVIDER"], "omlx")
                XCTAssertEqual(env["OMLX_HOST"], "http://127.0.0.1:\(port)")
                XCTAssertEqual(env["LLM_MODEL"], settings.omlxModel)
                XCTAssertEqual(env["OMLX_API_KEY"], credential?.key == .omlx ? ownKey : nil)
                XCTAssertNil(env["OPENAI_API_KEY"])
                XCTAssertNil(env["ANTHROPIC_API_KEY"])
                XCTAssertNil(env["NOUS_TOOLS"])
            } else {
                XCTAssertEqual(result, .failure(LaunchProblem(BrainEnvError.invalidOMLXHost.message)))
            }
            let data = try JSONEncoder().encode(settings)
            XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("OMLX_API_KEY"))
            let restored = try JSONDecoder().decode(AppSettings.self, from: data)
            XCTAssertEqual(restored.omlxModel, settings.omlxModel)
            XCTAssertEqual(restored.model, settings.model)
            settings.brainProvider = .ollama
            let ollama = try BrainEnv.llm(settings, credential: BrainCredential(key: .omlx, value: ownKey)).get()
            XCTAssertEqual(ollama["LLM_MODEL"], settings.model)
            XCTAssertNil(ollama["OMLX_API_KEY"])
            XCTAssertNil(ollama["OMLX_HOST"])
        }
        var unset = AppSettings()
        unset.brainProvider = .omlx
        XCTAssertEqual(BrainEnv.llm(unset, credential: nil), .failure(.noOMLXModel))
        XCTAssertEqual(LocalModels.omlxOrigin("http://[::1]:8000")?.absoluteString, "http://[::1]:8000")
    }

    // P-OMLX-03: generated overlapping requests including backend, address and key changes.
    func testOMLXCatalogRejectsStaleAndUnadvertisedModels() throws {
        print("[P-OMLX-03] NOUS_TEST_SEED=\(seed) sequences=\(Self.cases)")
        var gen = BrainChoiceTests.Gen(state: seed &+ 1)
        for _ in 0..<Self.cases {
            var catalog = LocalModels.Catalog()
            let port = Int.random(in: 1...65535, using: &gen)
            var active: LocalModels.Server = .omlx("http://localhost:\(port)", keyRevision: 0)
            var current = catalog.begin(active)
            var pending = [current]
            var expected = [String]()
            for step in 0..<Int.random(in: 4...20, using: &gen) {
                switch Int.random(in: 0...3, using: &gen) {
                case 0:
                    active = [.ollama("http://localhost:11434"), .omlx("http://localhost:8000", keyRevision: step),
                              .omlx("http://localhost:\(port)", keyRevision: step)].randomElement(using: &gen)!
                    current = catalog.begin(active)
                    pending.append(current)
                    expected = []
                case 1:
                    current = catalog.begin(active)
                    pending.append(current)
                    expected = []
                default:
                    let completed = pending.randomElement(using: &gen)!
                    let names = (0..<Int.random(in: 0...10, using: &gen)).map { _ in "Qwen-\(gen.next())-α" }
                    let entries = names.map { name in
                        var entry = ["id": name]
                        entry["model_type"] = ["llm", "vlm", nil].randomElement(using: &gen)!
                        return entry
                    }
                    let nonChat = ["embedding", "reranker", "decision", "audio"].map { kind in
                        ["id": "Qwen-\(kind)-\(gen.next())", "model_type": kind]
                    }
                    let encoded = try JSONSerialization.data(withJSONObject: ["data": entries + nonChat])
                    let values = try LocalModels.parseOMLXModels(encoded)
                    XCTAssertEqual(values.map(\.name), names)
                    // A request may only finish once. Keep history with older request IDs for stale completions.
                    catalog.finish(completed, active: active, result: .success(values))
                    if completed == current { expected = names }
                }
                XCTAssertEqual(catalog.models.map(\.name), expected)
                for model in expected { XCTAssertTrue(catalog.accepts(model, active: active)) }
                XCTAssertFalse(catalog.accepts("unknown-model", active: active))
                for model in expected { XCTAssertFalse(catalog.accepts(model, active: nil)) }
            }
        }
    }

    func testActualLoopbackDiscoveryAndSelection() async throws {
        // A loopback API fixture exercises the real URLSession HTTP path, without an Ollama service.
        let script = """
        import http.server, json
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == '/v1/models' and self.headers.get('Authorization') == 'Bearer redirect':
                    self.send_response(302); self.send_header('Location', '/redirected'); self.end_headers(); return
                if self.path == '/v1/models' and self.headers.get('Authorization') != 'Bearer fixture':
                    self.send_response(401); self.end_headers(); return
                if self.path not in ['/v1/models', '/redirected']:
                    self.send_response(404); self.end_headers(); return
                self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers()
                self.wfile.write(json.dumps({'data': [{'id': 'Qwen3.5-local'}, {'id': 'Alpha'}, {'id': 'Qwen3.5-local'}, {'id': ''}]}).encode())
            def log_message(self, *args): pass
        server=http.server.HTTPServer(('127.0.0.1',0), Handler)
        print(server.server_port, flush=True)
        server.serve_forever()
        """
        let pipe = Pipe()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-I", "-c", script]
        process.standardOutput = pipe
        try process.run()
        defer { process.terminate(); process.waitUntilExit() }
        let portData = pipe.fileHandleForReading.availableData
        let port = try XCTUnwrap(Int(String(decoding: portData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)))
        let host = "http://localhost:\(port)"
        let models = try await LocalModels.omlxModels(host: host, key: "fixture")
        XCTAssertEqual(models.map(\.name), ["Qwen3.5-local", "Alpha"])
        let server = LocalModels.Server.omlx(host, keyRevision: 0)
        var catalog = LocalModels.Catalog()
        let request = catalog.begin(server)
        catalog.finish(request, active: server, result: .success(models))
        XCTAssertTrue(catalog.accepts("Qwen3.5-local", active: server))
        XCTAssertFalse(catalog.accepts("Unknown", active: server))
        for key in [nil, "redirect"] as [String?] {
            do {
                _ = try await LocalModels.omlxModels(host: host, key: key)
                XCTFail("Authentication errors and redirects must reject discovery")
            } catch { }
        }
    }
}
