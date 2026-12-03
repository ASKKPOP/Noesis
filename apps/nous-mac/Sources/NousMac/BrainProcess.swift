import Foundation

/// Starts and stops the Nous's Brain process and keeps its recent output.
final class BrainProcess: ObservableObject {
    private static let maxLogLines = 2000

    @Published private(set) var isRunning = false
    @Published private(set) var pid: Int32?
    @Published private(set) var logs: [String] = []
    /// How the last Brain process ended (its exit code); nil before the first exit.
    private(set) var lastExitStatus: Int32?

    private var process: Process?
    /// Called on the main queue each time the Brain process ends, however it ended.
    var onExit: (() -> Void)?

    /// Launch the Brain the settings choose (`BrainLaunch`). Returns why it could not start, or nil.
    func start(settings: AppSettings, secret: String, nousName: String, anthropicKey: String? = nil,
               rustProgram: String? = BrainLaunch.bundledRustProgram()) -> String? {
        if isRunning { return "The Brain is already running." }
        let command: BrainCommand
        switch BrainLaunch.command(settings, secret: secret, nousName: nousName, anthropicKey: anthropicKey,
                                   rustProgram: rustProgram, base: ProcessInfo.processInfo.environment,
                                   isExecutable: { FileManager.default.isExecutableFile(atPath: $0) }) {
        case .failure(let why): return why.message
        case .success(let c): command = c
        }
        try? FileManager.default.createDirectory(at: settings.brainDataDir, withIntermediateDirectories: true)

        let process = Process()
        process.executableURL = URL(fileURLWithPath: command.executable)
        process.arguments = command.arguments
        process.currentDirectoryURL = URL(fileURLWithPath: command.directory)
        var environment = command.environment
        // The Nous's home folder exists before the Brain looks in it (an empty one turns nothing on).
        if let home = command.environment["NOUS_HOME"] {
            try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
            // Its connectors (D-MIND-13): the app's own uv and exactly the secrets its mcp.json references, read
            // from this Mac's Keychain (P-CONNAPP-02). Never written to a file.
            let service = Connectors.keychainService(nous: nousName)
            let uv = AppFiles.directory.appendingPathComponent("bin/uv").path
            environment.merge(Connectors.brainEnvironment(
                Connectors.read(home: URL(fileURLWithPath: home)),
                secret: { Keychain.read(account: $0, service: service) },
                uv: FileManager.default.isExecutableFile(atPath: uv) ? uv : nil)) { _, connector in connector }
        }
        process.environment = environment

        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            guard !text.isEmpty else { return }
            DispatchQueue.main.async { self?.append(text) }
        }
        process.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                pipe.fileHandleForReading.readabilityHandler = nil
                self?.append("[app] Brain exited with code \(finished.terminationStatus)")
                self?.lastExitStatus = finished.terminationStatus
                self?.isRunning = false
                self?.pid = nil
                self?.process = nil
                self?.onExit?()
            }
        }

        append("[app] starting the \(settings.brainEngine.label) Brain: \(([command.executable] + command.arguments).joined(separator: " ")) in \(command.directory)")
        do {
            try process.run()
        } catch {
            return "The Brain could not be started: \(error.localizedDescription)"
        }
        self.process = process
        isRunning = true
        pid = process.processIdentifier
        return nil
    }

    func stop() {
        guard let process, process.isRunning else { return }
        append("[app] stopping the Brain…")
        process.terminate()
    }

    private func append(_ text: String) {
        logs.append(contentsOf: text.split(whereSeparator: \.isNewline).map(String.init))
        if logs.count > Self.maxLogLines { logs.removeFirst(logs.count - Self.maxLogLines) }
    }
}
