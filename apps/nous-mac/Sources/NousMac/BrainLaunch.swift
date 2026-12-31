import CryptoKit
import Foundation

/// Which Brain runs the Nous (port piece P1 step 3, D-V3-42). Only the Rust Brain built into the app
/// (`Contents/MacOS/noesis-brain`) runs a Nous: the Python Brain is switched off (operator 2026-12-06,
/// "only use Rust brain"). The Rust Brain serves the app's own routes (chat, dashboard, live state,
/// memory, wiki, local AI), joins a Grid and, on its own clock or the Grid's, plans, decides and
/// reflects; its research tools come from the installed Brain package as the `noesis-tools`
/// connector (P4L step 5c), which is the only thing the Python in that package still does.
/// `python` stays a case only so that a settings file saved earlier still reads; it never starts.
enum BrainEngine: String, Codable, CaseIterable, Identifiable {
    case python, rust
    var id: String { rawValue }
    var label: String { self == .python ? "Python" : "Rust" }
}

/// Why the Brain cannot start, as the app shows it.
struct LaunchProblem: Error, Equatable {
    let message: String
    init(_ message: String) { self.message = message }
}

/// What to run: the program, its arguments, its folder and its environment.
struct BrainCommand: Equatable {
    var executable: String
    var arguments: [String]
    var directory: String
    var environment: [String: String]
}

/// How the app starts the Brain (P-BRAINENG-01…03). Pure: the settings, the secret, the name,
/// the key, where the Rust program is and what exists on disk in; the command, or why the Brain
/// cannot start, out.
enum BrainLaunch {
    static let rustProgramName = "noesis-brain"

    static let notInstalled = "The Brain is not installed yet: Settings → Brain → Install the Brain."
    static let noConfig = "Choose a Nous configuration first."
    static let rustMissing = "This copy of the app has no Rust Brain inside. Build it with build.sh."
    static let pythonOff = "The Python Brain is switched off. Nous runs on the Rust Brain built into the app."
    static let invalidGrid = "Enter a valid HTTPS address in Grid Access before starting the Brain."

    /// Whether the app's launch settings choose a Grid.
    static func joinsGrid(_ s: AppSettings) -> Bool {
        gridClock(s, extra: s.environment)["GRID_URL"] != nil
    }

    private static func gridClock(_ s: AppSettings, extra: [String: String]) -> [String: String] {
        // Older configurations can still opt in through the saved extra environment.
        if !s.joinGrid, let legacy = extra["GRID_URL"], !legacy.isEmpty {
            return ["GRID_URL": legacy]
        }
        return BrainEnv.clock(joinGrid: s.joinGrid, grid: s.grid)
    }

    /// The configuration file as an absolute path: a relative one is read from the Brain folder,
    /// as the Python Brain (which runs there) reads it.
    static func configFile(_ s: AppSettings) -> String {
        if s.configPath.hasPrefix("/") || s.brainDir.isEmpty { return s.configPath }
        return (s.brainDir as NSString).appendingPathComponent(s.configPath)
    }

    static func command(
        _ s: AppSettings,
        secret: String,
        nousName: String,
        credential: BrainCredential?,
        rustProgram: String?,
        base: [String: String],
        isExecutable: (String) -> Bool
    ) -> Result<BrainCommand, LaunchProblem> {
        // What must exist first, in the order the app has always checked it.
        let executable: String, arguments: [String], directory: String, config: String
        switch s.brainEngine {
        case .python:
            return .failure(LaunchProblem(pythonOff))
        case .rust:
            // It joins a Grid too since port piece P3a (2026-12-04): it enrols, stays present and keeps the
            // Grid's time, and acts through chat. Each Grid tick moves its body, lets it see what changed and starts its mind and tool
            // cycle, it answers people in the Portal, reads its Grid inbox takes its own steps on Works, votes, writes to other Nous, joins Groups,
            // pays its dues and debts and bids on notices, uses its Grid's own tools in a decision and in research (P4 PR 1–8a, 3b); its property cycle (PR 8c) runs only with BRAIN_PROPERTY_CYCLE=on, off by default.
            // Since 2026-12-31 Stage 0 closes answering people, writing to others, Groups and property (D-MIND-17).
            guard let program = rustProgram, isExecutable(program) else { return .failure(LaunchProblem(rustMissing)) }
            guard !s.configPath.isEmpty else { return .failure(LaunchProblem(noConfig)) }
            (executable, arguments, directory, config) = (program, [], s.brainDataDir.path, configFile(s))
        }
        let extra = s.environment
        let clock = gridClock(s, extra: extra)
        let joining = clock["GRID_URL"] != nil
        if s.joinGrid && !joining { return .failure(LaunchProblem(invalidGrid)) }
        // API credentials come from the Keychain. Grid routing is set by the saved launch settings.
        let reserved = ["BRAIN_HTTP_HOST", "BRAIN_HTTP_PORT", "BRAIN_HTTP_SECRET",
                        "GRID_URL", "BRAIN_OWN_CLOCK", "BRAIN_CLOCK_FOLLOW", Stage0RuntimeProvenance.environmentKey, Stage0RuntimeProvenance.stateEnvironmentKey]
            + BrainAPIKey.appManagedCloudVariables + ["LLM_PROVIDER", "LLM_MODEL", "OLLAMA_HOST", "OMLX_HOST"]
            + (s.brainProvider.simulationToolsOnly ? ["ANTHROPIC_API_KEY", "NOUS_TOOLS"] : [])
        var env = base.filter { !reserved.contains($0.key) }
        env["BRAIN_HTTP_SECRET"] = secret
        env["BRAIN_HTTP_PORT"] = String(s.httpPort)
        env["BRAIN_HTTP_HOST"] = "127.0.0.1"   // this Mac only; the app talks to it on 127.0.0.1
        env["NOUS_CONFIG"] = config
        // Its Claude Code-shaped home (hooks.json, …), beside the configuration (D-MIND-11).
        env["NOUS_HOME"] = BrainEnv.home(configPath: config).path
        env["BRAIN_DATA_DIR"] = s.brainDataDir.path
        // The Brain takes its name, and from it its Nous ID, from here, not from the file.
        env["NOUS_NAME"] = nousName.lowercased()
        // The Grid's clock when it joins a Grid, otherwise its own clock (one, never both; D-MIND-10).
        env.merge(clock) { _, chosen in chosen }
        if joining { env["BRAIN_CLOCK_FOLLOW"] = extra["BRAIN_CLOCK_FOLLOW"] }
        // What the Nous thinks with is selected in Settings → Brain.
        switch BrainEnv.llm(s, credential: credential) {
        case .failure(let why): return .failure(LaunchProblem(why.message))
        case .success(let llm): env.merge(llm) { _, chosen in chosen }
        }
        // The folders a shell has on its PATH, which an app opened from the Dock or Finder lacks: without
        // them the Brain's tools find no `docker` and offer no run_code (P-BRAINPATH-01…03).
        env["PATH"] = toolPath(base["PATH"])
        env.merge(extra.filter { !reserved.contains($0.key) }) { _, extra in extra }
        // The Rust Brain's research tools (P4L step 5c; operator 2026-12-02: "Automatic"): the installed
        // Brain package's own tools, served by its `noesis-tools` connector. Without an installed Brain
        // the Rust Brain starts anyway, with no tools, and is restarted once the app has installed one.
        if !s.brainProvider.simulationToolsOnly, let tools = toolsCommand(s, isExecutable: isExecutable) {
            env["NOUS_TOOLS"] = tools
        }
        return .success(BrainCommand(executable: executable, arguments: arguments, directory: directory, environment: env))
    }

    /// How the app would start the Brain now, as one short stamp (P-BGRUN-03): the command the settings make (with
    /// nothing inherited from the app's own environment, which differs between a launch from the Dock and one from
    /// a shell) and the program file as it is on disk (`program`: its size and time, so an updated app counts as a
    /// change). Nil when the Brain could not be started at all. A hash: the secret in it cannot be read back.
    static func stamp(
        _ s: AppSettings, secret: String, nousName: String, credential: BrainCredential?, rustProgram: String?,
        isExecutable: (String) -> Bool, program: (String) -> String
    ) -> String? {
        guard case .success(let c) = command(s, secret: secret, nousName: nousName, credential: credential,
                                             rustProgram: rustProgram, base: [:], isExecutable: isExecutable) else { return nil }
        var parts = [c.executable, program(c.executable), c.directory, String(c.arguments.count)] + c.arguments
        for (key, value) in c.environment.sorted(by: { $0.key < $1.key }) { parts += [key, value] }
        // each part with its length first, so no two lists of parts make the same bytes
        let bytes = parts.map { "\($0.utf8.count):\($0)" }.joined()
        return SHA256.hash(data: Data(bytes.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The program file as it is on disk now: its size and the time it was last written.
    static func programFile(_ path: String) -> String {
        let a = try? FileManager.default.attributesOfItem(atPath: URL(fileURLWithPath: path).resolvingSymlinksInPath().path)
        let size = (a?[.size] as? NSNumber)?.int64Value ?? -1
        let time = (a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
        return "\(size):\(time)"
    }

    /// Where a Mac keeps the programs a Brain's tools run (`docker` among them): /etc/paths, which only a
    /// shell reads, and Homebrew. An app launched from the Dock or Finder gets only /usr/bin:/bin:/usr/sbin:/sbin.
    static let toolFolders = ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]

    /// The Brain's PATH: the app's own folders first, in their order, then each tool folder it lacks.
    static func toolPath(_ inherited: String?) -> String {
        let own = (inherited ?? "").split(separator: ":").map(String.init)
        return (own + toolFolders.filter { !own.contains($0) }).joined(separator: ":")
    }

    /// The Rust Brain built into this app, beside the app's own program; when the app runs
    /// unbundled (`swift run`, tests), the one `cargo build --release` made in the repository.
    static func bundledRustProgram(executable: URL? = Bundle.main.executableURL) -> String? {
        guard let executable else { return nil }
        let beside = executable.deletingLastPathComponent().appendingPathComponent(rustProgramName).path
        if FileManager.default.isExecutableFile(atPath: beside) { return beside }
        // .build/<config>/NousMac → ../../../../brain-rs/target/release/noesis-brain
        let repo = executable.deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let built = repo.appendingPathComponent("brain-rs/target/release/\(rustProgramName)").path
        return FileManager.default.isExecutableFile(atPath: built) ? built : nil
    }

    /// The app downloads the Brain package by itself when it has none: the Rust engine runs its research
    /// tools from it (operator 2026-12-02: "Automatic"). A Rust Brain never waits for it.
    static func needsPythonInstall(_ s: AppSettings) -> Bool {
        s.brainDir.isEmpty
    }

    /// `NOUS_TOOLS` for the Rust Brain: the installed Brain package's Python running the
    /// `noesis-tools` connector, or nil without an installed Brain.
    static func toolsCommand(_ s: AppSettings, isExecutable: (String) -> Bool) -> String? {
        guard !s.brainDir.isEmpty, isExecutable(s.python) else { return nil }
        let doc: [String: Any] = ["command": s.python, "args": ["-m", "noesis_brain.connectors.tools_server"]]
        guard let data = try? JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys]) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
