import Foundation

/// Which Brain runs the Nous (port piece P1 step 3, D-V3-42): the Python Brain the app installs,
/// or the Rust Brain built into the app (`Contents/MacOS/noesis-brain`), which needs no Python.
/// The Rust Brain serves the app's own routes (chat, dashboard, live state, memory, wiki, local
/// AI) and, on the Nous's own clock, plans, decides and reflects (P4L step 2); its research tools come
/// from the installed Brain package as the `noesis-tools` connector (P4L step 5c), and joining a Grid
/// still needs the Python Brain.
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
    static let rustMissing = "This copy of the app has no Rust Brain inside. Build it with build.sh, or choose the Python Brain in Settings → Brain."

    static func pythonMissing(_ path: String) -> String { "Python was not found at \(path). Check Settings." }

    /// Whether the Nous is set to join a Grid: the switch in Grid Access, or GRID_URL in the
    /// extra environment.
    static func joinsGrid(_ s: AppSettings) -> Bool {
        (s.joinGrid && s.grid != nil) || !(s.environment["GRID_URL"] ?? "").isEmpty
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
        anthropicKey: String?,
        rustProgram: String?,
        base: [String: String],
        isExecutable: (String) -> Bool
    ) -> Result<BrainCommand, LaunchProblem> {
        // What must exist first, in the order the app has always checked it.
        let executable: String, arguments: [String], directory: String, config: String
        switch s.brainEngine {
        case .python:
            guard !s.brainDir.isEmpty else { return .failure(LaunchProblem(notInstalled)) }
            guard isExecutable(s.python) else { return .failure(LaunchProblem(pythonMissing(s.python))) }
            guard !s.configPath.isEmpty else { return .failure(LaunchProblem(noConfig)) }
            (executable, arguments, directory, config) = (s.python, ["-m", "noesis_brain"], s.brainDir, s.configPath)
        case .rust:
            // It joins a Grid too since port piece P3a (2026-12-04): it enrols, stays present and keeps the
            // Grid's time, and acts through chat. Each Grid tick moves its body, lets it see what changed and starts its mind and tool
            // cycle, it answers people in the Portal, reads its Grid inbox takes its own steps on Works, votes, writes to other Nous, joins Groups,
            // pays its dues and debts and bids on notices, uses its Grid's own tools in a decision and in research (P4 PR 1–8a, 3b); its property cycle (PR 8c) runs only with BRAIN_PROPERTY_CYCLE=on, off by default.
            guard let program = rustProgram, isExecutable(program) else { return .failure(LaunchProblem(rustMissing)) }
            guard !s.configPath.isEmpty else { return .failure(LaunchProblem(noConfig)) }
            (executable, arguments, directory, config) = (program, [], s.brainDataDir.path, configFile(s))
        }
        var env = base
        env["BRAIN_HTTP_SECRET"] = secret
        env["BRAIN_HTTP_PORT"] = String(s.httpPort)
        env["BRAIN_HTTP_HOST"] = "127.0.0.1"   // this Mac only; the app talks to it on 127.0.0.1
        env["NOUS_CONFIG"] = config
        // Its Claude Code-shaped home (hooks.json, …), beside the configuration (D-MIND-11).
        env["NOUS_HOME"] = BrainEnv.home(configPath: config).path
        if s.brainEngine == .python { env["PYTHONUNBUFFERED"] = "1" }
        env["BRAIN_DATA_DIR"] = s.brainDataDir.path
        // The Brain takes its name, and from it its Nous ID, from here, not from the file.
        env["NOUS_NAME"] = nousName.lowercased()
        // The Grid's clock when it joins a Grid, otherwise its own clock (one, never both; D-MIND-10).
        env.merge(BrainEnv.clock(joinGrid: s.joinGrid, grid: s.grid)) { _, clock in clock }
        // what the Nous thinks with (Settings → Brain): Ollama here, or Claude with the owner's own key
        switch BrainEnv.llm(s, anthropicKey: anthropicKey) {
        case .failure(let why): return .failure(LaunchProblem(why.message))
        case .success(let llm): env.merge(llm) { _, chosen in chosen }
        }
        // The folders a shell has on its PATH, which an app opened from the Dock or Finder lacks: without
        // them the Brain's tools find no `docker` and offer no run_code (P-BRAINPATH-01…03).
        env["PATH"] = toolPath(base["PATH"])
        env.merge(s.environment) { _, extra in extra }
        // The Rust Brain's research tools (P4L step 5c; operator 2026-12-02: "Automatic"): the installed
        // Brain package's own tools, served by its `noesis-tools` connector. Without an installed Brain
        // the Rust Brain starts anyway, with no tools, and is restarted once the app has installed one.
        if s.brainEngine == .rust, let tools = toolsCommand(s, isExecutable: isExecutable) {
            env["NOUS_TOOLS"] = tools
        }
        return .success(BrainCommand(executable: executable, arguments: arguments, directory: directory, environment: env))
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

    /// The app downloads the Brain package by itself when it has none: the Python engine runs it, and
    /// the Rust engine runs its research tools from it (operator 2026-12-02: "Automatic"). A Rust Brain
    /// never waits for it.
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
