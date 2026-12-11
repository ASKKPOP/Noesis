import XCTest
@testable import NousMac

final class BrainCloudChoiceTests: XCTestCase {
    /// P-NOUSCLOUD-02: each launch uses the selected credential, even after changing providers
    /// or receiving model or key overrides from the inherited or extra environment.
    func testP_NOUSCLOUD_02_thePickerOwnsTheCloudModelAndCredential() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? 316_725
        let runs = 1_200
        print("[P-NOUSCLOUD-02] NOUS_TEST_SEED=\(seed) sequences=\(runs)")
        var gen = BrainChoiceTests.Gen(state: seed)
        let openAIModels: [OpenAIModel: String] = [.gpt54Mini: "gpt-5.4-mini", .gpt54: "gpt-5.4", .gpt55: "gpt-5.5"]
        XCTAssertEqual(Set(openAIModels.keys), Set(OpenAIModel.allCases))
        let allProviders = BrainProvider.allCases
        let expectations: [BrainProvider: (key: BrainAPIKey, variable: String)] = [
            .openai: (.openai, "OPENAI_API_KEY"),
        ]
        let keyNames = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
        for iteration in 0..<runs {
            var settings = BrainChoiceTests.randomSettings(&gen)
            settings.configPath = "/tmp/noesis-fixtures/Nous-\(iteration).yaml"
            settings.brainDir = "/some/installed/brain"
            let steps = Int.random(in: 4...8, using: &gen)
            for step in 0..<steps {
                let provider = allProviders[Int.random(in: allProviders.indices, using: &gen)]
                settings.brainProvider = provider
                settings.openAIModel = try XCTUnwrap(OpenAIModel.allCases.randomElement(using: &gen))
                let nonce = "\(iteration)-\(step)-\(gen.next())"
                let chosen = "chosen-key-\(nonce)"
                let other = "ignored-key-\(nonce)"
                let wrongModel = "unselected-model-\(nonce)"
                let extraLines = [
                    " OPENAI_API_KEY = \(other)",
                    "LLM_PROVIDER=ollama",
                    "LLM_MODEL=\(wrongModel)",
                    "NOUS_TOOLS=never-run-\(nonce)",
                    "NOESIS_TEST_FLAG=unrelated",
                    "BRAIN_HTTP_PORT=1",
                    "BRAIN_HTTP_HOST=203.0.113.10",
                    "BRAIN_HTTP_SECRET=advanced-override",
                ]
                settings.extraEnv = extraLines.shuffled(using: &gen).joined(separator: "\n")
                let base = [
                    "ANTHROPIC_API_KEY": other,
                    "OPENAI_API_KEY": other,
                    "LLM_PROVIDER": "claude",
                    "LLM_MODEL": wrongModel,
                    "NOUS_TOOLS": "never-run",
                ]
                let injected = expectations[provider]
                let key = injected?.key ?? .anthropic
                let kind = Int.random(in: 0...3, using: &gen)
                let credential: BrainCredential? = switch kind {
                case 0: nil
                case 1: BrainCredential(key: key, value: " \n  ")
                case 2: BrainCredential(key: key == .openai ? .anthropic : .openai, value: other)
                default: BrainCredential(key: key, value: "  \(chosen)  ")
                }
                let result = BrainLaunch.command(settings, secret: "local-session", nousName: "Fixture",
                                                 credential: credential, rustProgram: "/fake/noesis-brain",
                                                 base: base, isExecutable: { _ in true })
                if case .success(let command) = result {
                    XCTAssertEqual(command.environment["BRAIN_HTTP_PORT"], String(settings.httpPort))
                    XCTAssertEqual(command.environment["BRAIN_HTTP_HOST"], "127.0.0.1")
                    XCTAssertEqual(command.environment["BRAIN_HTTP_SECRET"], "local-session")
                }
                if let injected {
                    if kind == 3 {
                        let command = try result.get()
                        let env = command.environment
                        XCTAssertEqual(env["LLM_PROVIDER"], provider.rawValue)
                        XCTAssertEqual(env["LLM_MODEL"], openAIModels[settings.openAIModel])
                        XCTAssertEqual(env[injected.variable], chosen)
                        XCTAssertEqual(Set(keyNames.filter { env[$0] != nil }), [injected.variable])
                        XCTAssertNil(env["NOUS_TOOLS"])
                        XCTAssertEqual(env["NOESIS_TEST_FLAG"], "unrelated")
                        XCTAssertFalse(([command.executable, command.directory] + command.arguments).joined().contains(chosen))
                    } else {
                        XCTAssertEqual(result, .failure(LaunchProblem(BrainEnvError.noKey(injected.key).message)))
                    }
                } else if case .success(let command) = result {
                    XCTAssertNil(command.environment["OPENAI_API_KEY"])
                }

                let encoded = try JSONEncoder().encode(settings)
                let json = String(decoding: encoded, as: UTF8.self)
                XCTAssertFalse(json.contains(chosen) || json.contains(other))
                let decoded = try JSONDecoder().decode(AppSettings.self, from: encoded)
                XCTAssertEqual(decoded.brainProvider, provider)
                XCTAssertEqual(decoded.openAIModel, settings.openAIModel)
            }
        }
    }

    /// P-NOUSCLOUD-04 / P-NOUSCLOUD-05: pending Settings choices cannot rewrite the provider or notices for an
    /// already-running Brain. Reopening the app reads the launch selection from the adopted record.
    func testP_NOUSCLOUD_04_runningInferenceFollowsTheRecordedLaunchUntilRestart() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? 316_725
        let runs = 1_100
        print("[P-NOUSCLOUD-04] NOUS_TEST_SEED=\(seed) sequences=\(runs)")
        var gen = BrainChoiceTests.Gen(state: seed &+ 4)
        let dataDir = FileManager.default.temporaryDirectory.appendingPathComponent("nous-inference-fixture-\(UUID())")
        try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dataDir) }

        for _ in 0..<runs {
            let cloud: BrainProvider = .openai
            let model = try XCTUnwrap(OpenAIModel.allCases.randomElement(using: &gen)).rawValue
            let running = try XCTUnwrap(BrainInference(environment: ["LLM_PROVIDER": cloud.rawValue, "LLM_MODEL": model]))
            let notice = try XCTUnwrap(running.dataNotice)
            let record = BrainRecord(pid: ProcessInfo.processInfo.processIdentifier, port: Int.random(in: 8090...9100, using: &gen),
                                     executable: "/fixture/noesis-brain", startedAt: 0, engine: "rust", version: "",
                                     inference: running)
            let encoded = try JSONEncoder().encode(record)
            let reopened = try JSONDecoder().decode(BrainRecord.self, from: encoded)
            var pending = BrainChoiceTests.randomSettings(&gen)
            pending.brainProvider = .ollama

            let brain = BrainProcess()
            XCTAssertEqual(brain.displayedInference(configured: pending.configuredInference)?.provider, .ollama)
            brain.adopt(reopened, dataDir: dataDir)
            defer { brain.detach() }
            for step in 0..<Int.random(in: 3...6, using: &gen) {
                if step > 0 {
                    pending.brainProvider = try XCTUnwrap(BrainProvider.allCases.randomElement(using: &gen))
                    pending.model = BrainChoiceTests.randomString(&gen)
                    pending.openAIModel = try XCTUnwrap(OpenAIModel.allCases.randomElement(using: &gen))
                    pending.httpPort = record.port + 1
                }
                let displayed = brain.displayedInference(configured: pending.configuredInference)
                XCTAssertEqual(displayed?.provider, cloud)
                XCTAssertEqual(displayed?.model, model)
                XCTAssertEqual(displayed?.dataNotice, notice)
                XCTAssertEqual(brain.runningRecord?.port, record.port)
            }

            let restarted = BrainProcess()
            XCTAssertEqual(restarted.displayedInference(configured: pending.configuredInference), pending.configuredInference)
        }

        let legacy = Data(#"{"pid":1,"port":8090,"executable":"/fixture/noesis-brain","startedAt":0,"engine":"rust","version":""}"#.utf8)
        var oldRecord = try JSONDecoder().decode(BrainRecord.self, from: legacy)
        oldRecord.pid = ProcessInfo.processInfo.processIdentifier
        let unknown = BrainProcess()
        unknown.adopt(oldRecord, dataDir: dataDir)
        defer { unknown.detach() }
        XCTAssertNil(unknown.displayedInference(configured: AppSettings().configuredInference))
    }

    func testDistinctProviderKeychainEntriesAndRecordedLegacySettings() throws {
        XCTAssertEqual(BrainAPIKey.anthropic.service, "com.noesiis.nous.anthropic")
        XCTAssertEqual(BrainAPIKey.anthropic.account, "anthropic-api-key")
        XCTAssertEqual(Set(BrainProvider.allCases.compactMap { $0.apiKey?.service }).count, 2)
        XCTAssertEqual(Set(BrainProvider.allCases.compactMap { $0.apiKey?.account }).count, 2)

        let bytes = Data(#"{"brainProvider":"openai","extraEnv":"OPENAI_API_KEY=stale-secret\nGRID_URL=https://grid.example"}"#.utf8)
        let settings = try JSONDecoder().decode(AppSettings.self, from: bytes)
        XCTAssertEqual(settings.extraEnv, "GRID_URL=https://grid.example")
        XCTAssertEqual(settings.brainProvider, .openai)
        XCTAssertEqual(settings.openAIModel, .gpt54Mini)
        let unknown = Data(#"{"brainProvider":"openai","openAIModel":"unsupported","httpPort":8123}"#.utf8)
        let recovered = try JSONDecoder().decode(AppSettings.self, from: unknown)
        XCTAssertEqual(recovered.openAIModel, .gpt54Mini)
        XCTAssertEqual(recovered.httpPort, 8123)
    }
}
