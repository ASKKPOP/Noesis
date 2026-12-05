import XCTest
@testable import NousMac

/// P-CHATSET-02 (D-MIND-16): a setting the owner confirmed in chat changes only the model choice, the
/// provider or the joins-Grid switch, and only to a value this app can run: Claude only with a saved
/// key, a Grid only with a Grid address, a Claude model only one it knows. A refusal changes nothing.
/// Generated inputs: CHATCTL_SEED / CHATCTL_RUNS (default 1000); the seed is printed.
final class ChatSettingTests: XCTestCase {
    func testP02AppliesOnlyWhatItCanRun() {
        let seed = UInt64(ProcessInfo.processInfo.environment["CHATCTL_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
        let runs = Int(ProcessInfo.processInfo.environment["CHATCTL_RUNS"] ?? "") ?? 1000
        print("[P-CHATSET-02] seed=\(seed) runs=\(runs)")
        var g = ChatActionsTests.Gen(state: seed)
        var applied = 0, refused = 0
        for _ in 0..<runs {
            var s = AppSettings()
            s.brainProvider = g.pick([.ollama, .claude])
            s.model = g.pick(["", "qwen3:4b"])
            s.claudeModel = g.pick(["", "claude-opus-5-5"])
            s.joinGrid = g.int(2) == 0
            s.gridURL = g.pick(["https://api.noesiis.com", "", "http://plain.example"])
            let hasKey = g.int(2) == 0
            let setting = g.pick(["provider", "model", "join_grid", "configPath", ""])
            let value = g.pick(["ollama", "claude", "on", "off", "", "qwen3:8b", "claude-sonnet-5-5", "claude-nope", "yes"])
            switch ChatSetting.apply(s, setting, value, hasAnthropicKey: hasKey) {
            case .failure(let why):
                refused += 1
                XCTAssertFalse(why.why.isEmpty)
            case .success(let t):
                applied += 1
                // nothing but the named field changes
                var back = t
                switch setting {
                case "provider":
                    XCTAssertTrue(["ollama", "claude"].contains(value))
                    XCTAssertEqual(t.brainProvider.rawValue, value)
                    XCTAssertTrue(value != "claude" || hasKey)
                    back.brainProvider = s.brainProvider
                case "join_grid":
                    XCTAssertTrue(["on", "off"].contains(value))
                    XCTAssertEqual(t.joinGrid, value == "on")
                    XCTAssertTrue(value != "on" || s.grid != nil)
                    back.joinGrid = s.joinGrid
                case "model" where s.brainProvider == .claude:
                    XCTAssertTrue(!value.isEmpty && ClaudeModel.known(value))
                    XCTAssertEqual(t.claudeModel, value)
                    back.claudeModel = s.claudeModel
                case "model":
                    XCTAssertTrue(!value.isEmpty && !value.hasPrefix("claude-"))
                    XCTAssertEqual(t.model, value)
                    back.model = s.model
                default:
                    XCTFail("changed for \(setting)")
                }
                XCTAssertEqual(back, s)
            }
        }
        XCTAssertTrue(runs < 100 || (applied > 0 && refused > 0))
    }

    func testTheStreamLineIsRead() {
        XCTAssertEqual(ChatEvent.parse(#"{"type": "setting", "setting": "model", "value": "qwen3:8b"}"#), .setting("model", value: "qwen3:8b"))
    }
}
