import Darwin
import Foundation

/// Starts and stops the Nous's Brain process and keeps its recent output.
///
/// The Brain lives apart from the app (D-APP-12): its output goes to `brain.log` in its data folder, not to the app,
/// so it keeps running when the app quits; the app follows the log and, when it opens again, takes the same Brain
/// back (`adopt`) through its record (BrainRecord).
final class BrainProcess: ObservableObject {
    private static let maxLogLines = 2000
    /// How long a stopped Brain gets to finish before it is ended by force.
    static let stopGrace: TimeInterval = 5

    @Published private(set) var isRunning = false
    @Published private(set) var runningRecord: BrainRecord?
    @Published private(set) var pid: Int32?
    @Published private(set) var logs: [String] = []
    /// True when this Brain was already running when the app opened.
    @Published private(set) var adopted = false
    /// How the last Brain process ended (its exit code); nil before the first exit or when it was not the app's child.
    private(set) var lastExitStatus: Int32?

    private var process: Process?
    private var exitWatch: DispatchSourceProcess?
    private var tail: Timer?
    private var tailFile: URL?
    private var tailOffset: UInt64 = 0
    private var dataDir: URL?
    /// Called on the main queue each time the Brain process ends, however it ended.
    var onExit: (() -> Void)?

    /// Launch the Brain the settings choose (`BrainLaunch`). Returns why it could not start, or nil.
    func start(settings: AppSettings, secret: String, nousName: String, credential: BrainCredential? = nil,
               rustProgram: String? = BrainLaunch.bundledRustProgram()) -> String? {
        if isRunning { return "The Brain is already running." }
        let command: BrainCommand
        switch BrainLaunch.command(settings, secret: secret, nousName: nousName, credential: credential,
                                   rustProgram: rustProgram, base: ProcessInfo.processInfo.environment,
                                   isExecutable: { FileManager.default.isExecutableFile(atPath: $0) }) {
        case .failure(let why): return why.message
        case .success(let c): command = c
        }
        let dir = settings.brainDataDir
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

        let process = Process()
        process.executableURL = URL(fileURLWithPath: command.executable)
        process.arguments = command.arguments
        process.currentDirectoryURL = URL(fileURLWithPath: command.directory)
        var environment = command.environment
        // The Brain reads its skill catalog once at startup.
        if let home = command.environment["NOUS_HOME"] {
            do { try BaseSkills.install(home: URL(fileURLWithPath: home)) }
            catch { append("[app] Could not install base skills: \(error.localizedDescription)") }
            if !settings.brainProvider.simulationToolsOnly {
                // Provide only the connector secrets referenced by mcp.json (P-CONNAPP-02).
                let service = Connectors.keychainService(nous: nousName)
                let uv = AppFiles.directory.appendingPathComponent("bin/uv").path
                environment.merge(Connectors.brainEnvironment(
                    Connectors.read(home: URL(fileURLWithPath: home)),
                    secret: { Keychain.read(account: $0, service: service) },
                    uv: FileManager.default.isExecutableFile(atPath: uv) ? uv : nil)) { _, connector in connector }
            }
        }
        // Inherited or configured paths never supply measured release authority.
        environment.removeValue(forKey: Stage0RuntimeProvenance.environmentKey)
        environment.removeValue(forKey: Stage0RuntimeProvenance.stateEnvironmentKey)
        let provenance = Stage0RuntimeProvenance.rustProof(
            program: command.executable, appExecutable: Bundle.main.executableURL,
            resources: Bundle.main.resourceURL, publicKey: BrainRelease.publicKey)
        if let provenance {
            environment[Stage0RuntimeProvenance.environmentKey] = provenance.manifestFile.path
            if let key = BrainRelease.publicKey,
               let state = Stage0RuntimeProvenance.activationState(provenance,directory:AppFiles.directory,publicKey:key) {
                environment[Stage0RuntimeProvenance.stateEnvironmentKey] = state.path
            }
        }
        process.environment = environment

        // Output to the log file, so the Brain never writes into a closed pipe once the app has quit.
        BrainRecord.rotate(dir)
        let log = BrainRecord.log(dir)
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        guard let out = FileHandle(forWritingAtPath: log.path) else { return "The Brain's log could not be opened at \(log.path)." }
        out.seekToEndOfFile()
        process.standardOutput = out
        process.standardError = out
        process.standardInput = FileHandle.nullDevice
        follow(log, from: out.offsetInFile)

        process.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                self?.lastExitStatus = finished.terminationStatus
                self?.ended("[app] Brain exited with code \(finished.terminationStatus)")
            }
        }

        append("[app] starting the \(settings.brainEngine.label) Brain: \(([command.executable] + command.arguments).joined(separator: " ")) in \(command.directory)")
        do {
            try process.run()
        } catch {
            try? out.close()
            stopFollowing()
            return "The Brain could not be started: \(error.localizedDescription)"
        }
        if let provenance, !Stage0RuntimeProvenance.runningMatches(provenance,pid:process.processIdentifier) {
            process.terminate()
            try? out.close()
            stopFollowing()
            return "The launched Brain no longer matches its verified release bytes."
        }
        try? out.close() // the Brain holds its own copy
        self.process = process
        dataDir = dir
        adopted = false
        pid = process.processIdentifier
        let record = BrainRecord(pid: process.processIdentifier, port: settings.httpPort, executable: command.executable,
                                 startedAt: Date().timeIntervalSince1970, engine: settings.brainEngine.rawValue,
                                 version: settings.managedBrainVersion,
                                 launch: BrainLaunch.stamp(settings, secret: secret, nousName: nousName, credential: credential,
                                                           rustProgram: rustProgram,
                                                           isExecutable: { FileManager.default.isExecutableFile(atPath: $0) },
                                                           program: BrainLaunch.programFile),
                                 inference: BrainInference(environment: environment))
        runningRecord = record
        isRunning = true
        record.write(dir)
        return nil
    }

    /// Take back a Brain that was already running when the app opened (BrainRecord.decide said `adopt`).
    func adopt(_ record: BrainRecord, dataDir dir: URL) {
        guard !isRunning else { return }
        dataDir = dir
        runningRecord = record
        isRunning = true
        adopted = true
        pid = record.pid
        lastExitStatus = nil
        let log = BrainRecord.log(dir)
        let size = (try? FileManager.default.attributesOfItem(atPath: log.path))?[.size] as? UInt64 ?? 0
        // Show the end of what it wrote while the app was closed, then follow it.
        follow(log, from: size > 64_000 ? size - 64_000 : 0)
        append("[app] the Brain was still running (pid \(record.pid)); the app is following it again")
        watchExit(record.pid)
    }

    /// Settings label the next launch. Only the current process record identifies a running model.
    func displayedInference(configured: BrainInference) -> BrainInference? {
        isRunning ? runningRecord?.inference : configured
    }

    /// Stop the Brain: asked first, then ended by force if it has not gone after `stopGrace`.
    func stop() {
        guard isRunning, let pid else { return }
        append("[app] stopping the Brain…")
        if let process, process.isRunning { process.terminate() } else { kill(pid, SIGTERM) }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.stopGrace) { [weak self] in
            guard let self, self.pid == pid, kill(pid, 0) == 0 else { return }
            self.append("[app] the Brain did not stop within \(Int(Self.stopGrace)) seconds; ending it")
            kill(pid, SIGKILL)
        }
    }

    /// Let the app go while the Brain keeps running (quitting with "keep the Nous running" on).
    func detach() {
        stopFollowing()
        exitWatch?.cancel()
        exitWatch = nil
        process?.terminationHandler = nil
    }

    /// A line from the app itself in the Brain's log view.
    func note(_ line: String) { append(line) }

    // MARK: Private

    private func watchExit(_ pid: Int32) {
        exitWatch?.cancel()
        let source = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
        source.setEventHandler { [weak self] in self?.ended("[app] the Brain (pid \(pid)) stopped") }
        source.resume()
        exitWatch = source
    }

    private func ended(_ line: String) {
        guard isRunning else { return }
        readNew()
        append(line)
        stopFollowing()
        exitWatch?.cancel()
        exitWatch = nil
        if let dataDir { BrainRecord.forget(dataDir) }
        isRunning = false
        runningRecord = nil
        adopted = false
        pid = nil
        process = nil
        onExit?()
    }

    private func follow(_ file: URL, from offset: UInt64) {
        stopFollowing()
        tailFile = file
        tailOffset = offset
        readNew()
        let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in self?.readNew() }
        RunLoop.main.add(timer, forMode: .common)
        tail = timer
    }

    private func stopFollowing() {
        tail?.invalidate()
        tail = nil
    }

    private func readNew() {
        guard let tailFile, let h = try? FileHandle(forReadingFrom: tailFile) else { return }
        defer { try? h.close() }
        let end = h.seekToEndOfFile()
        if end < tailOffset { tailOffset = 0 } // the log was moved aside and started again
        guard end > tailOffset else { return }
        h.seek(toFileOffset: tailOffset)
        let data = h.readData(ofLength: Int(min(end - tailOffset, 1_000_000)))
        tailOffset += UInt64(data.count)
        append(String(decoding: data, as: UTF8.self))
    }

    private func append(_ text: String) {
        logs.append(contentsOf: text.split(whereSeparator: \.isNewline).map(String.init))
        if logs.count > Self.maxLogLines { logs.removeFirst(logs.count - Self.maxLogLines) }
    }
}
