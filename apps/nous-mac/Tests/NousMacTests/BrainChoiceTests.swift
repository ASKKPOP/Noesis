import XCTest
@testable import NousMac

/// P-BRAINSET-01 on generated settings (a seeded generator; NOUS_TEST_SEED fixes it, the seed is
/// printed): the Brain's model environment follows the owner's choice exactly, and the Anthropic key
/// is never written to the settings file.
final class BrainChoiceTests: XCTestCase {
    struct Gen: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; return state }
    }
    static let cases = 5_000

    static func randomString(_ g: inout Gen, _ alphabet: String = "abcdefghijklmnopqrstuvwxyz0123456789-:._ ") -> String {
        let a = Array(alphabet)
        return String((0..<Int.random(in: 0...24, using: &g)).map { _ in a[Int.random(in: 0..<a.count, using: &g)] })
    }

    static func randomSettings(_ g: inout Gen) -> AppSettings {
        var s = AppSettings()
        s.brainProvider = Bool.random(using: &g) ? .claude : .ollama
        s.model = Bool.random(using: &g) ? "" : randomString(&g)
        s.ollamaHost = "http://localhost:\(Int.random(in: 1...65535, using: &g))"
        let known = ClaudeModel.all.map(\.id)
        s.claudeModel = Bool.random(using: &g) ? known[Int.random(in: 0..<known.count, using: &g)] : randomString(&g)
        return s
    }

    func testP_BRAINSET_01_theEnvironmentFollowsTheChoice() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("[BrainChoiceTests] NOUS_TEST_SEED=\(seed)")
        var g = Gen(state: seed)
        for _ in 0..<Self.cases {
            let s = Self.randomSettings(&g)
            let key: String? = [nil, "", "  ", "sk-ant-" + Self.randomString(&g, "abcdef0123456789")].randomElement(using: &g)!
            let r = BrainEnv.llm(s, credential: key.map { BrainCredential(key: .anthropic, value: $0) })
            switch s.brainProvider {
            case .ollama:
                guard case .success(let env) = r else { return XCTFail("ollama never fails") }
                XCTAssertEqual(env["LLM_PROVIDER"], "ollama")
                XCTAssertEqual(env["OLLAMA_HOST"], s.ollamaHost)
                XCTAssertNil(env["ANTHROPIC_API_KEY"], "the key never goes to an Ollama Brain")
                XCTAssertEqual(env["LLM_MODEL"], s.model.isEmpty ? nil : s.model)
            case .claude:
                let k = (key ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if k.isEmpty {
                    XCTAssertEqual(r, .failure(.noKey(.anthropic)), "Claude without a key does not start")
                } else {
                    guard case .success(let env) = r else { return XCTFail("a key was given") }
                    XCTAssertEqual(env["LLM_PROVIDER"], "claude")
                    XCTAssertEqual(env["ANTHROPIC_API_KEY"], k)
                    XCTAssertNil(env["OLLAMA_HOST"])
                    // only a Claude model the app knows is passed on, never an Ollama model name
                    if let m = env["LLM_MODEL"] { XCTAssertTrue(ClaudeModel.known(m) && !m.isEmpty); XCTAssertEqual(m, s.claudeModel) }
                    else { XCTAssertTrue(s.claudeModel.isEmpty || !ClaudeModel.known(s.claudeModel)) }
                }
            case .openai, .omlx:
                return XCTFail("The legacy provider generator produced a new provider.")
            }
        }
    }

    func testP_BRAINSET_01_theKeyIsNeverInTheSettingsFile() throws {
        var g = Gen(state: 7)
        for _ in 0..<500 {
            let s = Self.randomSettings(&g)
            let json = String(decoding: try JSONEncoder().encode(s), as: UTF8.self)
            XCTAssertFalse(json.contains("sk-ant-"))
            XCTAssertFalse(json.lowercased().contains("api_key") || json.lowercased().contains("apikey"))
            // and an older settings file (no Brain choice) still loads, as Ollama
            let old = try JSONDecoder().decode(AppSettings.self, from: Data(#"{"brainDir":"/b"}"#.utf8))
            XCTAssertEqual(old.brainProvider, .ollama)
            XCTAssertEqual(old.claudeModel, "")
        }
    }

    /// P-OWNCLOCK-01 (app half): exactly one clock — GRID_URL when the Nous joins a Grid with an
    /// address, BRAIN_OWN_CLOCK=on otherwise; never both, never neither.
    func testP_OWNCLOCK_01_oneClockForTheBrain() {
        let grids: [URL?] = [nil, URL(string: "https://api.noesiis.com"), URL(string: "http://localhost:8080")]
        for join in [true, false] {
            for grid in grids {
                let env = BrainEnv.clock(joinGrid: join, grid: grid)
                XCTAssertEqual(env.count, 1)
                if join, let grid {
                    XCTAssertEqual(env, ["GRID_URL": grid.absoluteString])
                } else {
                    XCTAssertEqual(env, ["BRAIN_OWN_CLOCK": "on"])
                }
            }
        }
    }

    /// P-HOOKS-01 (app half): the home folder is the configuration's own folder, beside it, never shared.
    func testP_HOOKS_01_homeIsBesideTheConfiguration() {
        XCTAssertEqual(BrainEnv.home(configPath: "/A/Nous/nous/sophia.yaml").path, "/A/Nous/nous/sophia")
        XCTAssertEqual(BrainEnv.home(configPath: "/A/Nous/nous/june.yml").path, "/A/Nous/nous/june")
        XCTAssertNotEqual(BrainEnv.home(configPath: "/x/june.yaml"), BrainEnv.home(configPath: "/x/sophia.yaml"))
    }
}
