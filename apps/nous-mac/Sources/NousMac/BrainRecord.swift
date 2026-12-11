import Darwin
import Foundation

/// The Nous keeps running when the app closes (D-APP-12). The app writes down the Brain it started — its process,
/// port and program — in the Nous's data folder (`brain.run.json`); the next time the app opens it takes that Brain
/// back instead of starting a second one, but only when every check agrees (`decide`, P-BGRUN-01).
struct BrainRecord: Codable, Equatable {
    var pid: Int32
    var port: Int
    /// The program the app ran (Python or the Rust Brain).
    var executable: String
    var startedAt: Double
    var engine: String
    var version: String
    /// How it was started (`BrainLaunch.stamp`, P-BGRUN-03); nil in a record an older app wrote.
    var launch: String? = nil
    /// Provider and model from the launched environment, before any later Settings edits.
    var inference: BrainInference? = nil

    static let fileName = "brain.run.json"
    static let logName = "brain.log"
    /// A log longer than this is moved to `brain.log.1` when a Brain starts.
    static let maxLogBytes = 5_000_000

    /// What the app found about a recorded Brain.
    struct Seen: Equatable {
        /// The process is alive.
        var alive: Bool
        /// Its program is the one the record names (so the pid was not reused by something else).
        var sameProgram: Bool
        /// It answers on the port with this app's secret.
        var answers: Bool
    }

    enum Decision: Equatable {
        /// Use the running Brain: it is this Nous's, alive, and answers this app.
        case adopt
        /// Start a new Brain (and forget the record).
        case start
        /// The recorded Brain is ours but does not answer this app: stop that process, then start a new one.
        case replace(Int32)
        /// Something else holds the port: say so; never kill what the app did not start.
        case portTaken
    }

    /// P-BGRUN-01: adopt only a recorded Brain that is alive, still runs the recorded program, is on the port the
    /// settings name, and answers with this app's secret. Stop only a process that is alive and runs the recorded
    /// program. A port held by anything else is reported, never taken over or killed.
    /// P-BGRUN-03: `launch` is how the app would start the Brain now (nil when it could not start one). A recorded
    /// Brain started another way (other settings, or the program replaced by an update) is replaced, never adopted.
    static func decide(record: BrainRecord?, seen: Seen?, port: Int, portAnswers: Bool, launch: String?) -> Decision {
        guard let record, let seen, seen.alive, seen.sameProgram else {
            return portAnswers ? .portTaken : .start
        }
        if record.port == port, seen.answers, launch == nil || record.launch == launch { return .adopt }
        return .replace(record.pid)
    }

    // MARK: Files

    static func file(_ dataDir: URL) -> URL { dataDir.appendingPathComponent(fileName) }
    static func log(_ dataDir: URL) -> URL { dataDir.appendingPathComponent(logName) }

    static func read(_ dataDir: URL) -> BrainRecord? {
        guard let data = try? Data(contentsOf: file(dataDir)) else { return nil }
        return try? JSONDecoder().decode(BrainRecord.self, from: data)
    }

    func write(_ dataDir: URL) {
        try? JSONEncoder().encode(self).write(to: Self.file(dataDir), options: .atomic)
    }

    static func forget(_ dataDir: URL) { try? FileManager.default.removeItem(at: file(dataDir)) }

    /// Alive, and the same process the record names: the program it runs (`proc_pidpath`) and the moment it started
    /// (`proc_pidinfo`), so a process id the system has since given to something else never counts as this Brain.
    static func look(_ r: BrainRecord) -> (alive: Bool, sameProgram: Bool) {
        let pid = r.pid
        guard pid > 1, kill(pid, 0) == 0 || errno == EPERM else { return (false, false) }
        var buf = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
        let n = proc_pidpath(pid, &buf, UInt32(buf.count))
        var info = proc_bsdinfo()
        let got = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size))
        guard n > 0, got == Int32(MemoryLayout<proc_bsdinfo>.size) else { return (true, false) }
        let path = String(decoding: buf.prefix(Int(n)).map { UInt8(bitPattern: $0) }, as: UTF8.self)
        let started = Double(info.pbi_start_tvsec) + Double(info.pbi_start_tvusec) / 1_000_000
        return (true, sameProgram(running: path, recorded: r.executable) && sameStart(started, r.startedAt))
    }

    /// A Brain this app started before it kept records (older versions): the process listening on `port`, recorded
    /// as it is now — but only when its program is one of the app's own Brains (an installed release under
    /// `brainsDir`, or the program inside the app). Anything else listening there is not ours and gets no record.
    static func listener(port: Int, brainsDir: String, bundledProgram: String?) -> BrainRecord? {
        let lsof = Process()
        lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        lsof.arguments = ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"]
        let out = Pipe()
        lsof.standardOutput = out
        lsof.standardError = FileHandle.nullDevice
        guard (try? lsof.run()) != nil else { return nil }
        lsof.waitUntilExit()
        let pids = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            .split(whereSeparator: \.isNewline).compactMap { Int32($0) }
        guard pids.count == 1, let pid = pids.first else { return nil }
        var buf = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
        var info = proc_bsdinfo()
        guard proc_pidpath(pid, &buf, UInt32(buf.count)) > 0,
              proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size)) == Int32(MemoryLayout<proc_bsdinfo>.size)
        else { return nil }
        let path = String(cString: buf)
        let args = arguments(pid)
        guard isOwnBrain(path: path, arguments: args, brainsDir: brainsDir, bundledProgram: bundledProgram) else { return nil }
        return BrainRecord(pid: pid, port: port, executable: path,
                           startedAt: Double(info.pbi_start_tvsec) + Double(info.pbi_start_tvusec) / 1_000_000,
                           engine: path.hasSuffix("noesis-brain") ? "rust" : "python", version: "")
    }

    /// One of the app's own Brains: the program inside the app, or Python running `noesis_brain` from an installed
    /// release (its interpreter path is the uv-managed one; its command line names the module and the release).
    static func isOwnBrain(path: String, arguments: [String], brainsDir: String, bundledProgram: String?) -> Bool {
        if let bundledProgram, sameProgram(running: path, recorded: bundledProgram) { return true }
        return arguments.contains("noesis_brain") && arguments.contains { $0.hasPrefix(brainsDir + "/") }
    }

    /// The process's command line (`KERN_PROCARGS2`), or [] when it cannot be read.
    static func arguments(_ pid: Int32) -> [String] {
        var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        var size = 0
        guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > 0 else { return [] }
        var buf = [UInt8](repeating: 0, count: size)
        guard sysctl(&mib, 3, &buf, &size, nil, 0) == 0, size > 4 else { return [] }
        let argc = Int(buf.withUnsafeBytes { $0.load(as: Int32.self) })
        var parts = buf[4..<size].split(separator: 0, omittingEmptySubsequences: true).map { String(decoding: $0, as: UTF8.self) }
        // first the executable path, then argc arguments
        guard !parts.isEmpty else { return [] }
        parts.removeFirst()
        return Array(parts.prefix(argc))
    }

    /// The process started when the record says (the app writes the record right after it starts the Brain).
    static func sameStart(_ process: Double, _ recorded: Double) -> Bool { abs(process - recorded) <= 2 }

    /// The running program is the recorded one. A Python Brain runs through its virtualenv's `python`, which the
    /// kernel reports as the real interpreter it links to, so both paths are resolved before they are compared.
    static func sameProgram(running: String, recorded: String) -> Bool {
        let a = URL(fileURLWithPath: running).resolvingSymlinksInPath().path
        let b = URL(fileURLWithPath: recorded).resolvingSymlinksInPath().path
        return a == b
    }

    /// Moves a long log aside so it never grows without end.
    static func rotate(_ dataDir: URL) {
        let log = log(dataDir)
        guard let size = (try? FileManager.default.attributesOfItem(atPath: log.path))?[.size] as? Int, size > maxLogBytes else { return }
        let old = dataDir.appendingPathComponent(logName + ".1")
        try? FileManager.default.removeItem(at: old)
        try? FileManager.default.moveItem(at: log, to: old)
    }
}
