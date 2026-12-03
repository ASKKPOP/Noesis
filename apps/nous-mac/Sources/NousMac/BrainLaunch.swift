import Foundation

/// Which Brain runs the Nous (port piece P1 step 3, D-V3-42): the Python Brain the app installs,
/// or the Rust Brain built into the app (`Contents/MacOS/noesis-brain`), which needs no Python.
/// The Rust Brain serves the app's own routes (chat, dashboard, live state, memory, wiki, local
/// AI) and, on the Nous's own clock, plans, decides and reflects (P4L step 2); it has no tools yet
/// (they come as MCP connectors), and joining a Grid still needs the Python Brain.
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
    static let rustOnGrid = "The Rust Brain cannot join a Grid yet. Choose the Python Brain in Settings → Brain, or turn off “This Nous joins the Grid” in Grid Access."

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
            // It would refuse GRID_URL and exit, and the app would start it again and again.
            guard !joinsGrid(s) else { return .failure(LaunchProblem(rustOnGrid)) }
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
        env.merge(s.environment) { _, extra in extra }
        return .success(BrainCommand(executable: executable, arguments: arguments, directory: directory, environment: env))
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

    /// The app downloads the Python Brain by itself only when that is the Brain it will run.
    static func needsPythonInstall(_ s: AppSettings) -> Bool {
        s.brainEngine == .python && s.brainDir.isEmpty
    }
}
