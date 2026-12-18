import XCTest
@testable import NousMac

final class DesktopChatTests: XCTestCase {
    typealias Gen = BrainChoiceTests.Gen

    private func seed() -> UInt64 {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "")
            ?? UInt64(Date().timeIntervalSince1970)
        print("[DesktopChatTests] NOUS_TEST_SEED=\(seed) cases=1000")
        return seed
    }

    private func choice(_ generator: inout Gen) -> AppSettings {
        var settings = AppSettings()
        settings.configPath = "/fixture/nous.yaml"
        settings.brainProvider = BrainProvider.allCases.randomElement(using: &generator)!
        settings.model = ["", "Qwen-\(generator.next())-한"].randomElement(using: &generator)!
        settings.omlxModel = "Local-\(generator.next())-α"
        settings.claudeModel = (ClaudeModel.all.map(\.id) + ["REPLACE_WITH_EXACT_OMLX_MODEL_ID"]).randomElement(using: &generator)!
        settings.openAIModel = OpenAIModel.allCases.randomElement(using: &generator)!
        settings.ollamaHost = "http://127.0.0.1:\(Int.random(in: 1...65535, using: &generator))"
        settings.omlxHost = "http://localhost:\(Int.random(in: 1...65535, using: &generator))"
        settings.extraEnv = """
        LLM_PROVIDER=claude
        LLM_MODEL=REPLACE_WITH_EXACT_OMLX_MODEL_ID
        OLLAMA_HOST=http://external.test
        OMLX_HOST=http://external.test
        """
        return settings
    }

    /// P-DESKCHAT-02: the real launch ignores conflicting inherited and Advanced values.
    private func launched(_ settings: AppSettings) throws -> BrainInference {
        let credential = settings.brainProvider.apiKey.map { BrainCredential(key: $0, value: "fixture") }
        let command = try BrainLaunch.command(settings, secret: "fixture", nousName: "Hermes",
                                               credential: credential, rustProgram: "/fixture/noesis-brain",
                                               base: ["LLM_PROVIDER": "openai", "LLM_MODEL": "wrong",
                                                      "OMLX_HOST": "http://outside.test", "OLLAMA_HOST": "http://outside.test"],
                                               isExecutable: { _ in true }).get()
        let chosen = try BrainEnv.llm(settings, credential: credential).get()
        for key in ["LLM_PROVIDER", "LLM_MODEL", "OLLAMA_HOST", "OMLX_HOST"] {
            XCTAssertEqual(command.environment[key], chosen[key], key)
        }
        let inference = try XCTUnwrap(BrainInference(environment: command.environment))
        XCTAssertEqual(inference, settings.configuredInference)
        return inference
    }

    /// P-DESKCHAT-01/02: generated sequences select a model/server, launch, stop,
    /// change endpoint credential revision or try to send a turn.
    func testModelSelectionAndSendOverGeneratedSequences() throws {
        var generator = Gen(state: seed())
        for _ in 0..<1_000 {
            var selected = choice(&generator)
            var revision = 0
            var running: BrainInference?
            var runningServer: LocalModels.Server?
            var lastLaunchedSettings: AppSettings?
            var lastLaunchedRevision = 0
            for _ in 0..<Int.random(in: 5...15, using: &generator) {
                switch Int.random(in: 0...4, using: &generator) {
                case 0:
                    selected = choice(&generator)
                case 1:
                    running = try launched(selected)
                    runningServer = selected.localModelServer(keyRevision: revision)
                    lastLaunchedSettings = selected
                    lastLaunchedRevision = revision
                case 2:
                    running = nil
                    runningServer = nil
                    lastLaunchedSettings = nil
                case 3:
                    revision += 1
                default:
                    break
                }
                let actual = BrainInference.matches(running: running, selected: selected.configuredInference,
                                                   runningServer: runningServer,
                                                   selectedServer: selected.localModelServer(keyRevision: revision))
                let expected = lastLaunchedSettings.map {
                    $0.configuredInference == selected.configuredInference &&
                    $0.localModelServer(keyRevision: lastLaunchedRevision) ==
                        selected.localModelServer(keyRevision: revision)
                } ?? false
                XCTAssertEqual(actual, expected)
            }
        }
    }

    func testStudioCanOnlyChatAfterRestartingOnOMLX() throws {
        var settings = AppSettings()
        settings.configPath = "/fixture/hermes.yaml"
        settings.brainProvider = .omlx
        settings.omlxModel = "Qwen3.5-local"
        settings.extraEnv = "LLM_PROVIDER=claude\nLLM_MODEL=REPLACE_WITH_EXACT_OMLX_MODEL_ID"
        let old = BrainInference(provider: .claude, model: "REPLACE_WITH_EXACT_OMLX_MODEL_ID")
        let endpoint = settings.localModelServer(keyRevision: 0)
        XCTAssertFalse(BrainInference.matches(running: old, selected: settings.configuredInference,
                                              runningServer: nil, selectedServer: endpoint))
        XCTAssertTrue(BrainInference.matches(running: try launched(settings), selected: settings.configuredInference,
                                             runningServer: endpoint, selectedServer: endpoint))
    }
}
