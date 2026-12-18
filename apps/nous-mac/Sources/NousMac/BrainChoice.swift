import Foundation

/// The inference provider selected in Settings → Brain.
enum BrainProvider: String, Codable, CaseIterable, Identifiable {
    case ollama, omlx, claude, openai

    var id: String { rawValue }
    var label: String {
        switch self {
        case .ollama: return "Local AI on this Mac (Ollama)"
        case .omlx: return "Local AI on this Mac (oMLX)"
        case .claude: return "Claude (Anthropic)"
        case .openai: return "OpenAI"
        }
    }

    var apiKey: BrainAPIKey? {
        switch self {
        case .ollama: return nil
        case .omlx: return .omlx
        case .claude: return .anthropic
        case .openai: return .openai
        }
    }

    var isLocal: Bool { self == .ollama || self == .omlx }
    var simulationToolsOnly: Bool { self == .openai || self == .omlx }
}

/// The model selection a launch actually passes to the Brain. Safe to save in the process record.
struct BrainInference: Codable, Equatable {
    let provider: BrainProvider
    let model: String?

    init(provider: BrainProvider, model: String?) {
        self.provider = provider
        self.model = model
    }

    init?(environment: [String: String]) {
        let name = environment["LLM_PROVIDER"] ?? ""
        guard let provider = BrainProvider(rawValue: name == "anthropic" ? "claude" : name) else { return nil }
        self.init(provider: provider, model: environment["LLM_MODEL"])
    }

    /// P-DESKCHAT-01: a new prompt may only use the model and local endpoint
    /// the owner currently selected, including the endpoint credential revision.
    static func matches(running: BrainInference?, selected: BrainInference,
                        runningServer: LocalModels.Server?, selectedServer: LocalModels.Server?) -> Bool {
        running == selected && runningServer == selectedServer
    }

    var label: String {
        switch provider {
        case .ollama:
            return model ?? "qwen3:4b"
        case .omlx:
            return model ?? "Choose an oMLX model"
        case .claude:
            let id = model ?? ""
            return "Claude · " + (ClaudeModel.all.first { $0.id == id }?.label ?? id)
        case .openai:
            if let model, let known = OpenAIModel(rawValue: model) { return known.label }
            return model ?? provider.label
        }
    }

    var dataNotice: String? {
        guard !provider.isLocal else { return nil }
        return "Prompts, relevant chat history and attached images go to \(provider.label) for inference."
    }
}

/// OpenAI models that support the Brain's Chat Completions request, images and tools.
enum OpenAIModel: String, Codable, CaseIterable, Identifiable {
    case gpt54Mini = "gpt-5.4-mini"
    case gpt54 = "gpt-5.4"
    case gpt55 = "gpt-5.5"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .gpt54Mini: return "GPT-5.4 mini"
        case .gpt54: return "GPT-5.4"
        case .gpt55: return "GPT-5.5"
        }
    }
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

/// Each provider has its own Keychain entry. Keep the existing Anthropic entry's identifier.
enum BrainAPIKey: String {
    case anthropic, openai, omlx

    static let appManagedCloudVariables = [BrainAPIKey.openai.variable, BrainAPIKey.omlx.variable]

    var service: String { "com.noesiis.nous.\(rawValue)" }
    var account: String { "\(rawValue)-api-key" }
    var variable: String { "\(rawValue.uppercased())_API_KEY" }
    var label: String {
        switch self {
        case .anthropic: return "Anthropic API key"
        case .openai: return "OpenAI API key"
        case .omlx: return "oMLX API key"
        }
    }

    func read() -> String? { Keychain.read(account: account, service: service) }
    func save(_ key: String) -> Bool { Keychain.save(key, account: account, service: service) }
    func forget() { Keychain.delete(account: account, service: service) }
}

struct BrainCredential {
    let key: BrainAPIKey
    let value: String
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

    static func llm(_ s: AppSettings, credential: BrainCredential?) -> Result<[String: String], BrainEnvError> {
        let provider = s.brainProvider
        var env = ["LLM_PROVIDER": provider.rawValue]
        if let kind = provider.apiKey {
            let key = credential?.key == kind ? credential?.value.trimmingCharacters(in: .whitespacesAndNewlines) : nil
            if let key, !key.isEmpty {
                env[kind.variable] = key
            } else if provider != .omlx {
                return .failure(.noKey(kind))
            }
        }
        switch provider {
        case .ollama:
            env["OLLAMA_HOST"] = s.ollamaHost
            if !s.model.isEmpty { env["LLM_MODEL"] = s.model }
        case .omlx:
            guard let origin = LocalModels.omlxOrigin(s.omlxHost) else { return .failure(.invalidOMLXHost) }
            guard !s.omlxModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .failure(.noOMLXModel) }
            env["OMLX_HOST"] = origin.absoluteString
            env["LLM_MODEL"] = s.omlxModel
        case .claude:
            // An Ollama model passed to Claude would fail.
            if !s.claudeModel.isEmpty, ClaudeModel.known(s.claudeModel) { env["LLM_MODEL"] = s.claudeModel }
        case .openai:
            env["LLM_MODEL"] = s.openAIModel.rawValue
        }
        return .success(env)
    }
}

enum BrainEnvError: Error, Equatable {
    case noKey(BrainAPIKey)
    case invalidOMLXHost, noOMLXModel
    var message: String {
        switch self {
        case .invalidOMLXHost: return "Enter a local oMLX address in My Nous → Local AI."
        case .noOMLXModel: return "Choose an oMLX model in My Nous → Local AI before starting the Brain."
        case .noKey(let key): return "Add your \(key.label) in Settings → Brain before starting the Brain."
        }
    }
}
