import Darwin
import XCTest
@testable import NousMac

/// The Nous keeps running when the app quits (P-BGRUN-01). Generated inputs: BGRUN_SEED / BGRUN_RUNS repeat a run.
final class BrainRecordTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["BGRUN_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["BGRUN_RUNS"] ?? "") ?? 2000

    // P-BGRUN-01: adopt only a recorded Brain that is alive, the same process, on the settings' port, answering this app;
    // stop only a process that is alive and the same process; a port held by anything else is reported, never taken.
    func testDecide() {
        print("[P-BGRUN-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var counts: [String: Int] = [:]
        for _ in 0..<runs {
            let record: BrainRecord? = g.int(5) == 0 ? nil
                : BrainRecord(pid: Int32(100 + g.int(900)), port: g.pick([8090, 8091]), executable: "/x", startedAt: 1, engine: "python", version: "")
            let seen: BrainRecord.Seen? = record == nil || g.int(6) == 0 ? nil
                : .init(alive: g.int(3) != 0, sameProgram: g.int(3) != 0, answers: g.int(2) == 0)
            let port = g.pick([8090, 8091]), portAnswers = g.int(2) == 0
            let d = BrainRecord.decide(record: record, seen: seen, port: port, portAnswers: portAnswers)
            switch d {
            case .adopt:
                counts["adopt", default: 0] += 1
                XCTAssertTrue(record != nil && seen?.alive == true && seen?.sameProgram == true && seen?.answers == true && record?.port == port)
            case .replace(let pid):
                counts["replace", default: 0] += 1
                XCTAssertEqual(pid, record?.pid)
                XCTAssertTrue(seen?.alive == true && seen?.sameProgram == true, "never stop a process that is not this Brain")
                XCTAssertFalse(seen?.answers == true && record?.port == port)
            case .portTaken:
                counts["portTaken", default: 0] += 1
                XCTAssertTrue(portAnswers)
                XCTAssertFalse(seen?.alive == true && seen?.sameProgram == true)
            case .start:
                counts["start", default: 0] += 1
                XCTAssertFalse(portAnswers)
                XCTAssertFalse(seen?.alive == true && seen?.sameProgram == true)
            }
        }
        print("[P-BGRUN-01] \(counts.sorted { $0.key < $1.key })")
        for k in ["adopt", "replace", "portTaken", "start"] { XCTAssertGreaterThan(counts[k] ?? 0, runs / 50, k) }
    }

    // P-BGRUN-01: the identity check on a real process — the same program and start time is this Brain; another
    // program, another start time, or a process that has ended is not.
    func testLookAtARealProcess() throws {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sleep")
        p.arguments = ["30"]
        try p.run()
        let started = Date().timeIntervalSince1970
        defer { if p.isRunning { p.terminate() } }
        let pid = p.processIdentifier
        let rec = BrainRecord(pid: pid, port: 8090, executable: "/bin/sleep", startedAt: started, engine: "python", version: "")
        var look = BrainRecord.look(rec)
        XCTAssertTrue(look.alive)
        XCTAssertTrue(look.sameProgram)
        var other = rec
        other.executable = "/bin/cat"
        XCTAssertFalse(BrainRecord.look(other).sameProgram, "another program is not this Brain")
        other = rec
        other.startedAt = started - 600
        XCTAssertFalse(BrainRecord.look(other).sameProgram, "a process started at another time is not this Brain")
        p.terminate()
        p.waitUntilExit()
        look = BrainRecord.look(rec)
        XCTAssertFalse(look.alive)
        XCTAssertFalse(BrainRecord.look(BrainRecord(pid: 1, port: 1, executable: "/sbin/launchd", startedAt: 0, engine: "", version: "")).alive,
                       "pid 1 is never looked at")
    }

    // P-BGRUN-01: a Brain without a record counts as the app's own only when it runs the app's program or Python with
    // `noesis_brain` from an installed release; anything else listening on the port is never recorded.
    func testOwnBrainOnly() throws {
        var g = Gen(state: seed &+ 3)
        let brains = "/Users/me/Library/Application Support/Nous/brains"
        let bundled = "/Applications/Nous.app/Contents/MacOS/noesis-brain"
        var own = 0
        for _ in 0..<runs {
            let path = g.pick([bundled, "/usr/bin/python3", "/opt/homebrew/bin/node", brains + "/brain-v0.1.20/brain/.venv/bin/python"])
            let args = (0..<g.int(4)).map { _ in g.pick(["-m", "noesis_brain", "http.server", brains + "/brain-v0.1.20/brain/x.py", "/tmp/brains-fake/y", "noesis_brainx"]) }
            let got = BrainRecord.isOwnBrain(path: path, arguments: args, brainsDir: brains, bundledProgram: bundled)
            let want = path == bundled || (args.contains("noesis_brain") && args.contains { $0.hasPrefix(brains + "/") })
            XCTAssertEqual(got, want, "\(path) \(args)")
            if got { own += 1 }
        }
        XCTAssertGreaterThan(own, runs / 20)
        XCTAssertFalse(BrainRecord.isOwnBrain(path: "/x", arguments: ["noesis_brain", brains + "-evil/a"], brainsDir: brains, bundledProgram: nil))
    }

    // P-BGRUN-01: a real program listening on a port that is not a Brain gets no record.
    func testAnotherListenerIsNotOurs() throws {
        let port = 39_000 + Int.random(in: 0..<500)
        let nc = Process()
        nc.executableURL = URL(fileURLWithPath: "/usr/bin/nc")
        nc.arguments = ["-l", "127.0.0.1", String(port)]
        nc.standardOutput = FileHandle.nullDevice
        try nc.run()
        defer { nc.terminate() }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertNil(BrainRecord.listener(port: port, brainsDir: "/nonexistent/brains", bundledProgram: "/nonexistent/noesis-brain"))
        XCTAssertNil(BrainRecord.listener(port: port + 1, brainsDir: "/nonexistent/brains", bundledProgram: nil), "nothing listening: no record")
    }

    func testRecordFileAndLogRotation() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bgrun-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        XCTAssertNil(BrainRecord.read(dir))
        let r = BrainRecord(pid: 42, port: 8090, executable: "/x/python", startedAt: 1.5, engine: "rust", version: "brain-v0.1.20")
        r.write(dir)
        XCTAssertEqual(BrainRecord.read(dir), r)
        BrainRecord.forget(dir)
        XCTAssertNil(BrainRecord.read(dir))
        try Data(repeating: 65, count: BrainRecord.maxLogBytes + 1).write(to: BrainRecord.log(dir))
        BrainRecord.rotate(dir)
        XCTAssertFalse(FileManager.default.fileExists(atPath: BrainRecord.log(dir).path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("brain.log.1").path))
        try Data("small".utf8).write(to: BrainRecord.log(dir))
        BrainRecord.rotate(dir)
        XCTAssertTrue(FileManager.default.fileExists(atPath: BrainRecord.log(dir).path), "a short log stays")
    }
}
