import XCTest
@testable import NousMac

/// The Dashboard's task lists (P-DASH-01…03). Generated inputs: DASH_SEED / DASH_RUNS repeat a run; the seed is printed.
final class DashboardTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["DASH_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["DASH_RUNS"] ?? "") ?? 1000
    static let repo = NousHomeTests.repo

    // P-DASH-01: every task shows once, under its goal; active goals first in their order; tasks oldest first; the
    // counts add up; "next" is the oldest pending task.
    func testP01GroupingRules() {
        print("[P-DASH-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let goals = ["Learn the Grid", "Meet Nous", "Build", "Earn a name", "Help", "Old goal"]
        let statuses = ["pending", "done", "failed"]
        for _ in 0..<runs {
            var ids = Array(1...40).shuffled(using: &g)
            let tasks = (0..<g.int(25)).map { _ in
                Dashboard.Task(id: ids.removeLast(), goal: g.pick(goals), description: "t", status: g.pick(statuses),
                               attempts: g.int(4), createdTick: g.int(100), updatedTick: g.int(100))
            }
            let active = Array(goals.shuffled(using: &g).prefix(g.int(6)))
            let out = Dashboard.group(tasks, activeGoals: active)
            XCTAssertEqual(out.flatMap(\.tasks).map(\.id).sorted(), tasks.map(\.id).sorted())
            XCTAssertEqual(Set(out.map(\.goal)).count, out.count)
            let ranks = out.map(\.rank)
            let firstNil = ranks.firstIndex(where: { $0 == nil }) ?? ranks.count
            XCTAssertTrue(ranks[firstNil...].allSatisfy { $0 == nil })
            XCTAssertEqual(ranks[..<firstNil].map { $0! }, ranks[..<firstNil].map { $0! }.sorted())
            let rest = out[firstNil...].map { $0.tasks.map(\.id).min()! }
            XCTAssertEqual(rest, rest.sorted())
            for grp in out {
                XCTAssertTrue(grp.tasks.allSatisfy { $0.goal == grp.goal })
                XCTAssertEqual(grp.tasks.map(\.id), grp.tasks.map(\.id).sorted())
                XCTAssertEqual(grp.done + grp.failed + grp.pending, grp.tasks.count)
                XCTAssertEqual(grp.rank, active.firstIndex(of: grp.goal))
                XCTAssertEqual(grp.next?.id, grp.tasks.filter { $0.status == "pending" }.map(\.id).min())
            }
        }
    }

    // P-DASH-01: against the Brain's own GoalLedger (brain/src/noesis_brain/telos/ledger.py). Python writes ledgers
    // with generated add/attempt/done steps; the app reads each file and must agree with next_task, pending_count,
    // total_count and done_tasks for every goal.
    func testP01MatchesTheBrainsLedger() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("dash-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let script = """
        import json, random, sys
        sys.path.insert(0, sys.argv[1])
        from noesis_brain.telos.ledger import GoalLedger
        rng = random.Random(int(sys.argv[3])); out = []
        goals = ["Learn how the Genesis Grid works", "Meet other Nous", "Build something", "Earn a good name"]
        for i in range(int(sys.argv[4])):
            did = f"did:noesis:nous:n{i}"
            led = GoalLedger(db_dir=sys.argv[2], did=did); tick = 0
            for _ in range(rng.randrange(30)):
                tick += 1; op = rng.randrange(4); g = rng.choice(goals)
                if op == 0: led.add_tasks(g, [f"task {rng.randrange(99)}" for _ in range(rng.randrange(1, 5))], tick)
                else:
                    t = led.next_task(g)
                    if t is None: continue
                    if op == 3: led.mark_done(t.task_id, tick)
                    else: led.mark_attempt(t.task_id, tick)
            out.append({"did": did, "goals": {g: {"next": (led.next_task(g).task_id if led.next_task(g) else None),
                "pending": led.pending_count(g), "total": led.total_count(g), "done": [t.task_id for t in led.done_tasks(g)]}
                for g in goals if led.total_count(g)}})
            led.close()
        print(json.dumps(out))
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        p.arguments = ["python3", "-I", "-c", script, Self.repo.appendingPathComponent("brain/src").path, dir.path, String(seed % 1_000_000_007), String(runs)]
        let pipe = Pipe()
        p.standardOutput = pipe
        try p.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        XCTAssertEqual(p.terminationStatus, 0, "the Python ledger did not run")
        let ledgers = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        XCTAssertEqual(ledgers.count, runs)
        var goalsSeen = 0, withFailed = 0
        for l in ledgers {
            let did = l["did"] as! String, expect = l["goals"] as! [String: [String: Any]]
            let out = Dashboard.group(DashboardFiles.tasks(dataDir: dir, did: did), activeGoals: [])
            XCTAssertEqual(Set(out.map(\.goal)), Set(expect.keys), did)
            for grp in out {
                let e = expect[grp.goal]!
                goalsSeen += 1
                if grp.failed > 0 { withFailed += 1 }
                XCTAssertEqual(grp.next?.id, e["next"] as? Int, did)
                XCTAssertEqual(grp.pending, e["pending"] as? Int, did)
                XCTAssertEqual(grp.tasks.count, e["total"] as? Int, did)
                XCTAssertEqual(grp.tasks.filter { $0.status == "done" }.map(\.id), e["done"] as? [Int], did)
            }
        }
        print("[P-DASH-01] ledgers=\(runs) goals=\(goalsSeen) with_failed=\(withFailed) seed=\(seed % 1_000_000_007)")
        XCTAssertGreaterThan(withFailed, runs / 10, "the generator must reach failed tasks")
    }

    // P-DASH-02: every board the Rust Brain's rules made (brain-rs/tests/fixtures/board-subtasks.json) reads with each
    // subtask where that board has it — also with unreadable lines mixed in.
    func testP02BoardSubtasksMatchTheBrain() throws {
        print("[P-DASH-02] seed=\(seed)")
        let data = try Data(contentsOf: Self.repo.appendingPathComponent("brain-rs/tests/fixtures/board-subtasks.json"))
        let doc = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let boards = try XCTUnwrap(doc["boards"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(boards.count, 1000)
        var g = Gen(state: seed)
        let junk = ["", "{", "[1]", "{\"kind\":\"take\"}", "{\"kind\":\"land\",\"by\":\"lead\",\"subtask\":1,\"seq\":9}", "null"]
        var checked = 0
        for b in boards {
            var lines = b["lines"] as! [String]
            for _ in 0..<g.int(3) { lines.insert(g.pick(junk), at: g.int(lines.count + 1)) }
            // Lines the board's rules refuse, written at the end: another helper taking a taken subtask, another
            // helper finishing it, landing a subtask that is not finished. None may move a subtask.
            func refused(_ kind: String, _ by: String, _ id: Int) -> String {
                "{\"seq\":\(9000 + lines.count),\"by\":\"helper:\(by)\",\"text\":\"x\",\"subtask\":\(id),\"passed\":true,\"kind\":\"\(kind)\"}"
            }
            for e in b["subtasks"] as! [[String: Any]] {
                let x = e["expect"] as! [String: Any], id = e["id"] as! Int
                guard let owner = x["by"] as? String else { continue }
                let other = ["researcher", "writer", "checker"].first { $0 != owner }!
                lines.append(refused("take", other, id))
                lines.append(refused("finish", other, id))
                if x["state"] as? String == "taken" { lines.append(refused("land", owner, id)) }
            }
            let got = Dashboard.subtasks(boardLines: lines)
            let expect = b["subtasks"] as! [[String: Any]]
            XCTAssertEqual(got.map(\.id), expect.map { $0["id"] as! Int })
            for (s, e) in zip(got, expect) {
                checked += 1
                XCTAssertEqual(s.text, e["text"] as? String)
                let x = e["expect"] as! [String: Any], by = x["by"] as? String ?? ""
                let want: Dashboard.SubtaskState = switch x["state"] as! String {
                case "open": .open
                case "taken": .taken(by: by)
                case "finished": .finished(by: by)
                default: .landed(by: by, passed: x["passed"] as? Bool == true)
                }
                XCTAssertEqual(s.state, want, "subtask \(s.id)")
            }
        }
        print("[P-DASH-02] subtasks=\(checked)")
    }

    // P-DASH-03: ticking while the last tick is at most three periods old, late after, unknown with no clock file;
    // clock.json reads only with a whole tick and a finite time.
    func testP03ClockHealth() {
        print("[P-DASH-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 7)
        for _ in 0..<runs {
            let period = Double(5 + g.int(3596))
            let at = Date(timeIntervalSince1970: 1_796_000_000 + Double(g.int(100_000)))
            let age = Double(g.int(Int(period * 6))) + (g.int(2) == 0 ? 0 : 0.5)
            let h = Dashboard.health(.init(tick: g.int(9999), at: at), now: at.addingTimeInterval(age), period: period)
            XCTAssertEqual(h, age <= 3 * period ? .ticking : .late)
            XCTAssertEqual(Dashboard.health(.init(tick: 1, at: at), now: at.addingTimeInterval(3 * period), period: period), .ticking)
        }
        XCTAssertEqual(Dashboard.health(nil, now: Date(), period: 30), .unknown)
        XCTAssertEqual(Dashboard.clock(Data(#"{"tick": 394, "at": 1796275710.5}"#.utf8)), .init(tick: 394, at: Date(timeIntervalSince1970: 1796275710.5)))
        for bad in [#"{"tick": 1}"#, #"{"at": 5}"#, "[]", "x", #"{"tick": "1", "at": 2}"#] {
            XCTAssertNil(Dashboard.clock(Data(bad.utf8)), bad)
        }
        XCTAssertNil(Dashboard.clock(nil))
    }
}
extension NousHomeTests.Gen: RandomNumberGenerator {}
