import Foundation

/// What the Nous thinks with (operator 2026-12-01: "Nous brain can use Claude, chosen in settings";
/// the owner sets it up in this app on their own Mac). Ollama on this Mac, or Anthropic's Claude.
/// The Anthropic key lives only in this Mac's Keychain and goes only to the Brain this app starts:
/// never into the settings file, a log, or the Grid.
enum BrainProvider: String, Codable, CaseIterable, Identifiable {
    case ollama, claude
    var id: String { rawValue }
    var label: String { self == .ollama ? "Local AI on this Mac (Ollama)" : "Claude (Anthropic)" }
}

/// The Claude models the owner may pick. Empty id = the Brain chooses by task (Haiku, Sonnet, Opus).
struct ClaudeModel: Identifiable, Equatable {
    let id: String
    let label: String
    static let all: [ClaudeModel] = [
        ClaudeModel(id: "", label: "By task (Haiku, Sonnet, Opus)"),
        ClaudeModel(id: "claude-sonnet-5-5", label: "Sonnet 5.5"),
        ClaudeModel(id: "claude-haiku-5-5", label: "Haiku 5.5"),
        ClaudeModel(id: "claude-opus-5-5", label: "Opus 5.5"),
    ]
    static func known(_ id: String) -> Bool { all.contains { $0.id == id } }
}

enum AnthropicKey {
    static let service = "com.noesiis.nous.anthropic"
    static let account = "anthropic-api-key"
    static func read() -> String? { Keychain.read(account: account, service: service) }
    static func save(_ key: String) -> Bool { Keychain.save(key, account: account, service: service) }
    static func forget() { Keychain.delete(account: account, service: service) }
}

/// The owner's Cohere API key for voice input (D-APP-14): in the Keychain, sent to the Brain this app starts with
/// each recording, never to the Grid. Cohere bills the owner's account.
enum CohereKey {
    static let service = "com.noesiis.nous.cohere"
    static let account = "cohere-api-key"
    static func read() -> String? { Keychain.read(account: account, service: service) }
    static func save(_ key: String) -> Bool { Keychain.save(key, account: account, service: service) }
    static func forget() { Keychain.delete(account: account, service: service) }
}

/// The Brain's model environment for a choice (P-BRAINSET-01). Pure: the settings and the key in,
/// the variables (or why the Brain cannot start) out.
enum BrainEnv {
    /// Which clock the Brain runs (P-OWNCLOCK-01): the Grid's when the Nous joins a Grid,
    /// otherwise its own (`BRAIN_OWN_CLOCK=on`, brain/src/noesis_brain/own_clock.py). Never both.
    /// The Nous's home folder (`NOUS_HOME`: hooks.json, NOUS.md, skills/, mcp.json, agents/): beside its
    /// configuration, named after it — `…/nous/sophia.yaml` → `…/nous/sophia/`. On this Mac only (D-MIND-11).
    static func home(configPath: String) -> URL {
        URL(fileURLWithPath: configPath).deletingPathExtension()
    }

    static func clock(joinGrid: Bool, grid: URL?) -> [String: String] {
        if joinGrid, let grid { return ["GRID_URL": grid.absoluteString] }
        return ["BRAIN_OWN_CLOCK": "on"]
    }

    static func llm(_ s: AppSettings, anthropicKey: String?) -> Result<[String: String], BrainEnvError> {
        switch s.brainProvider {
        case .ollama:
            var env = ["LLM_PROVIDER": "ollama", "OLLAMA_HOST": s.ollamaHost]
            if !s.model.isEmpty { env["LLM_MODEL"] = s.model }
            return .success(env)
        case .claude:
            let key = (anthropicKey ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !key.isEmpty else { return .failure(.noKey) }
            var env = ["LLM_PROVIDER": "claude", "ANTHROPIC_API_KEY": key]
            // a model this app does not know is never passed on (an Ollama name would fail on Claude)
            if !s.claudeModel.isEmpty, ClaudeModel.known(s.claudeModel) { env["LLM_MODEL"] = s.claudeModel }
            return .success(env)
        }
    }
}

enum BrainEnvError: Error, Equatable {
    case noKey
    var message: String { "Claude is chosen but no Anthropic API key is saved. Add it in Settings → Brain." }
}
