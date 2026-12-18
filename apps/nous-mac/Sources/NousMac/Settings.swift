import Foundation

/// How this app finds and launches the Nous's Brain. Saved in Application Support.
struct AppSettings: Codable, Equatable {
    /// The repository's `brain/` directory: the working directory of the Brain process.
    var brainDir = ""
    /// Python to run the Brain with: absolute, or relative to `brainDir`.
    var pythonPath = ".venv/bin/python"
    /// The Nous's YAML configuration file.
    var configPath = ""
    var httpPort = 8090
    /// Extra environment for the Brain, one `KEY=VALUE` per line (e.g. `GRID_URL=…`).
    var extraEnv = "" {
        didSet { extraEnv = Self.withoutCloudKeys(extraEnv) }
    }
    /// The local model the Nous thinks with. Empty = the Brain's own default.
    var model = ""
    /// Where the local model server (Ollama) listens.
    var ollamaHost = "http://localhost:11434"
    var omlxHost = "http://127.0.0.1:8000"
    var omlxModel = ""
    /// What the Nous thinks with. API credentials are stored in the Keychain.
    var brainProvider: BrainProvider = .ollama
    /// The Claude model, when Claude is chosen. Empty = the Brain picks by task.
    var claudeModel = ""
    var openAIModel: OpenAIModel = .gpt54Mini
    static let defaultMapURL = "https://noesiis.com/world/genesis"

    /// The Portal page that shows the map of Grids.
    var mapURL = AppSettings.defaultMapURL
    /// The Grid this app reaches: your account there, and the Grid the Nous may join.
    var gridURL = "https://api.noesiis.com"
    /// Whether the Nous itself joins that Grid. Off = the Nous runs on its own.
    var joinGrid = false
    /// The email of your account on that Grid. The password is in the Keychain, never here.
    var accountEmail = ""
    /// Set by Start, cleared by Stop: the Brain is started with the app and restarted if it exits.
    var keepBrainRunning = false
    /// Quitting the app leaves the Nous running in the background (D-APP-12); the app takes it back when it opens.
    /// Off: quitting the app stops the Brain.
    var keepNousRunningAfterQuit = true
    /// The Brain release this app installed by itself (`brain-vX.Y.Z`); empty when the Brain
    /// directory is your own folder instead.
    var managedBrainVersion = ""
    /// Which Brain runs the Nous: always the Rust Brain built into the app (the default since 2026-12-02;
    /// the Python Brain was switched off 2026-12-06). Loading settings sets it; nothing in the app lets the owner change it.
    var brainEngine: BrainEngine = .rust
    /// Light, dark, or as this Mac is set.
    var appearance: Appearance = .system
    /// The Notification Center message and the email when the Brain or the local AI keeps failing.
    /// Off: neither is sent; the notices in the main window still show.
    var alerts = true
    /// The typeface of every window: the system's, a serif, a rounded or a monospaced design.
    var fontDesign: FontChoice = .system
    /// How large the text of every window is.
    var textSize: TextSize = .standard
    /// Voice input in the chat (D-APP-14): a microphone button whose recording Cohere Transcribe 2.0 turns into
    /// text through the Brain, with the owner's own Cohere key. Off: the chat has no microphone.
    var voiceInput = false

    init() {}

    /// Settings saved by an older version of the app lack newer fields; those keep their defaults.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = AppSettings()
        brainDir = try c.decodeIfPresent(String.self, forKey: .brainDir) ?? d.brainDir
        pythonPath = try c.decodeIfPresent(String.self, forKey: .pythonPath) ?? d.pythonPath
        configPath = try c.decodeIfPresent(String.self, forKey: .configPath) ?? d.configPath
        httpPort = try c.decodeIfPresent(Int.self, forKey: .httpPort) ?? d.httpPort
        extraEnv = Self.withoutCloudKeys(try c.decodeIfPresent(String.self, forKey: .extraEnv) ?? d.extraEnv)
        model = try c.decodeIfPresent(String.self, forKey: .model) ?? d.model
        ollamaHost = try c.decodeIfPresent(String.self, forKey: .ollamaHost) ?? d.ollamaHost
        omlxHost = try c.decodeIfPresent(String.self, forKey: .omlxHost) ?? d.omlxHost
        omlxModel = try c.decodeIfPresent(String.self, forKey: .omlxModel) ?? d.omlxModel
        brainProvider = try c.decodeIfPresent(BrainProvider.self, forKey: .brainProvider) ?? d.brainProvider
        claudeModel = try c.decodeIfPresent(String.self, forKey: .claudeModel) ?? d.claudeModel
        openAIModel = try c.decodeIfPresent(String.self, forKey: .openAIModel)
            .flatMap(OpenAIModel.init(rawValue:)) ?? d.openAIModel
        mapURL = try c.decodeIfPresent(String.self, forKey: .mapURL) ?? d.mapURL
        let grid = try c.decodeIfPresent(String.self, forKey: .gridURL) ?? ""
        gridURL = grid.isEmpty ? d.gridURL : grid
        joinGrid = try c.decodeIfPresent(Bool.self, forKey: .joinGrid) ?? d.joinGrid
        accountEmail = try c.decodeIfPresent(String.self, forKey: .accountEmail) ?? d.accountEmail
        keepBrainRunning = try c.decodeIfPresent(Bool.self, forKey: .keepBrainRunning) ?? d.keepBrainRunning
        keepNousRunningAfterQuit = try c.decodeIfPresent(Bool.self, forKey: .keepNousRunningAfterQuit) ?? d.keepNousRunningAfterQuit
        managedBrainVersion = try c.decodeIfPresent(String.self, forKey: .managedBrainVersion) ?? d.managedBrainVersion
        // The Python Brain is switched off (operator 2026-12-06): whatever an older file saved ("python"
        // included, which still loads), a Nous runs on the Rust Brain.
        brainEngine = .rust
        appearance = try c.decodeIfPresent(Appearance.self, forKey: .appearance) ?? d.appearance
        alerts = try c.decodeIfPresent(Bool.self, forKey: .alerts) ?? d.alerts
        fontDesign = try c.decodeIfPresent(FontChoice.self, forKey: .fontDesign) ?? d.fontDesign
        textSize = try c.decodeIfPresent(TextSize.self, forKey: .textSize) ?? d.textSize
        voiceInput = try c.decodeIfPresent(Bool.self, forKey: .voiceInput) ?? d.voiceInput
    }

    var configuredInference: BrainInference {
        let modelID: String?
        switch brainProvider {
        case .ollama: modelID = model.isEmpty ? nil : model
        case .omlx: modelID = omlxModel.isEmpty ? nil : omlxModel
        case .claude: modelID = !claudeModel.isEmpty && ClaudeModel.known(claudeModel) ? claudeModel : nil
        case .openai: modelID = openAIModel.rawValue
        }
        return BrainInference(provider: brainProvider, model: modelID)
    }

    func localModelServer(keyRevision: Int) -> LocalModels.Server? {
        switch brainProvider {
        case .ollama: return .ollama(ollamaHost)
        case .omlx: return .omlx(omlxHost, keyRevision: keyRevision)
        case .claude, .openai: return nil
        }
    }

    var brainModelLabel: String { configuredInference.label }

    /// Where this configuration's Nous keeps its memory, knowledge and Grid key, across restarts.
    var brainDataDir: URL {
        let stem = ((configPath as NSString).lastPathComponent as NSString).deletingPathExtension
        return AppFiles.directory.appendingPathComponent("brain-data/\(stem)", isDirectory: true)
    }

    /// The Grid address when it is one the Brain and the account can use (https only).
    var grid: URL? {
        guard let url = URL(string: gridURL.trimmingCharacters(in: .whitespaces)), url.scheme == "https", url.host != nil else { return nil }
        return url
    }

    var python: String {
        pythonPath.hasPrefix("/") ? pythonPath : (brainDir as NSString).appendingPathComponent(pythonPath)
    }

    private static func withoutCloudKeys(_ text: String) -> String {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
        let kept = lines.filter { line in
            guard let equal = line.firstIndex(of: "=") else { return true }
            let key = line[..<equal].trimmingCharacters(in: .whitespaces)
            return !BrainAPIKey.appManagedCloudVariables.contains(key)
        }
        return kept.count == lines.count ? text : kept.joined(separator: "\n")
    }

    var environment: [String: String] {
        var env: [String: String] = [:]
        for line in extraEnv.split(whereSeparator: \.isNewline) {
            let parts = line.split(separator: "=", maxSplits: 1)
            let key = parts.first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            if parts.count == 2, !key.isEmpty, !key.hasPrefix("#") {
                env[key] = parts[1].trimmingCharacters(in: .whitespaces)
            }
        }
        return env
    }
}

enum Appearance: String, Codable, CaseIterable, Identifiable {
    case system, light, dark
    var id: String { rawValue }
    var label: String {
        switch self {
        case .system: return "System"
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }
}

enum FontChoice: String, Codable, CaseIterable, Identifiable {
    case system, serif, rounded, monospaced
    var id: String { rawValue }
    var label: String {
        switch self {
        case .system: return "System"
        case .serif: return "Serif"
        case .rounded: return "Rounded"
        case .monospaced: return "Monospaced"
        }
    }
}

enum TextSize: String, Codable, CaseIterable, Identifiable {
    case small, standard, large, extraLarge
    var id: String { rawValue }
    var label: String {
        switch self {
        case .small: return "Small"
        case .standard: return "Default"
        case .large: return "Large"
        case .extraLarge: return "Extra large"
        }
    }
}

enum AppFiles {
    static var directory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Nous", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func loadSettings() -> AppSettings {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent("settings.json")),
              let settings = try? JSONDecoder().decode(AppSettings.self, from: data) else { return AppSettings() }
        return settings
    }

    static func save(_ settings: AppSettings) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try? encoder.encode(settings).write(to: directory.appendingPathComponent("settings.json"), options: .atomic)
    }

    /// The shared secret between this app and the Brain's local HTTP port. Created on first
    /// use, kept in a file only this user can read, and never shown in the settings file.
    static func brainSecret(regenerate: Bool = false) -> String {
        let url = directory.appendingPathComponent("brain-secret")
        if !regenerate, let saved = try? String(contentsOf: url, encoding: .utf8), saved.count >= 32 {
            return saved
        }
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let secret = bytes.map { String(format: "%02x", $0) }.joined()
        FileManager.default.createFile(atPath: url.path, contents: Data(secret.utf8), attributes: [.posixPermissions: 0o600])
        return secret
    }
}
