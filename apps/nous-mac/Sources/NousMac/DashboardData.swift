import Foundation
import SQLite3

/// What the Dashboard shows beyond `/local/state`, read straight from the Brain's own files in its data folder
/// (read-only; the Brain's routes stay as they are, D-V3-42):
///   ledger_<did>.db      the goal → task list (brain/src/noesis_brain/telos/ledger.py, brain-rs/server/src/store.rs)
///   scheduler_<did>.db   jobs the Brain set for later ticks (brain/src/noesis_brain/scheduler/queue.py)
///   board.jsonl          the team board, Rust Brain only (brain-rs/server/src/board.rs)
///   clock.json           its own clock (brain/src/noesis_brain/own_clock.py)
/// The grouping rules are pure (P-DASH-01…03) and tested on generated inputs.
enum Dashboard {
    // MARK: Goal tasks (P-DASH-01)

    struct Task: Equatable {
        let id: Int
        let goal: String
        let description: String
        let status: String // pending · done · failed
        let attempts: Int
        let createdTick: Int
        let updatedTick: Int
    }

    struct GoalTasks: Equatable {
        let goal: String
        /// The goal's place among the active goals; nil for a goal no longer active.
        let rank: Int?
        let tasks: [Task]
        /// The task the Brain works next: the oldest pending one (GoalLedger.next_task).
        let next: Task?
        let done: Int
        let failed: Int
        let pending: Int
    }

    /// The ledger by goal: active goals first in their order, then the rest by their first task; tasks oldest first.
    static func group(_ tasks: [Task], activeGoals: [String]) -> [GoalTasks] {
        var byGoal: [String: [Task]] = [:]
        for t in tasks { byGoal[t.goal, default: []].append(t) }
        let keys = byGoal.keys.sorted { a, b in
            let ra = activeGoals.firstIndex(of: a), rb = activeGoals.firstIndex(of: b)
            switch (ra, rb) {
            case let (x?, y?): return x < y
            case (_?, nil): return true
            case (nil, _?): return false
            default: return (byGoal[a]!.map(\.id).min()!, a) < (byGoal[b]!.map(\.id).min()!, b)
            }
        }
        return keys.map { k in
            let ts = byGoal[k]!.sorted { $0.id < $1.id }
            return GoalTasks(goal: k, rank: activeGoals.firstIndex(of: k), tasks: ts,
                             next: ts.first { $0.status == "pending" },
                             done: ts.filter { $0.status == "done" }.count,
                             failed: ts.filter { $0.status == "failed" }.count,
                             pending: ts.filter { $0.status == "pending" }.count)
        }
    }

    // MARK: Team board subtasks (P-DASH-02)

    enum SubtaskState: Equatable {
        case open
        case taken(by: String)
        case finished(by: String)
        case landed(by: String, passed: Bool)
    }

    struct Subtask: Equatable {
        let id: Int
        let text: String
        let state: SubtaskState
    }

    /// The board's subtasks and where each stands. Only what the board's rules allow counts (the first helper to take
    /// a subtask owns it; only the owner finishes it, once; it lands once, after finishing); a line that cannot be read
    /// or that the rules would refuse is skipped.
    static func subtasks(boardLines: [String]) -> [Subtask] {
        var order: [Int] = []
        var text: [Int: String] = [:]
        var state: [Int: SubtaskState] = [:]
        for line in boardLines {
            guard let d = line.data(using: .utf8),
                  let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let kind = o["kind"] as? String, let by = o["by"] as? String else { continue }
            let helper = by.hasPrefix("helper:") && by.count > 7 ? String(by.dropFirst(7)) : nil
            let sub = (o["subtask"] as? NSNumber).flatMap { CFGetTypeID($0) == CFBooleanGetTypeID() ? nil : $0.intValue }
            switch kind {
            case "subtask":
                guard let seq = (o["seq"] as? NSNumber)?.intValue, let t = o["text"] as? String, text[seq] == nil else { continue }
                order.append(seq); text[seq] = t; state[seq] = .open
            case "take":
                guard let h = helper, let s = sub, state[s] == .open else { continue }
                state[s] = .taken(by: h)
            case "finish":
                guard let h = helper, let s = sub, state[s] == .taken(by: h) else { continue }
                state[s] = .finished(by: h)
            case "land":
                guard let h = helper, let s = sub, state[s] == .finished(by: h) else { continue }
                state[s] = .landed(by: h, passed: (o["passed"] as? Bool) == true)
            default: continue
            }
        }
        return order.map { Subtask(id: $0, text: text[$0]!, state: state[$0]!) }
    }

    // MARK: Own clock (P-DASH-03)

    struct Clock: Equatable {
        let tick: Int
        let at: Date
    }

    enum ClockHealth: Equatable { case ticking, late, unknown }

    /// Ticking while the last tick is at most three periods old (the clock looks every quarter period); late after.
    static func health(_ clock: Clock?, now: Date, period: TimeInterval) -> ClockHealth {
        guard let clock else { return .unknown }
        let age = now.timeIntervalSince(clock.at)
        return age <= 3 * period ? .ticking : .late
    }

    static func clock(_ data: Data?) -> Clock? {
        guard let data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tick = (o["tick"] as? NSNumber)?.intValue, let at = (o["at"] as? NSNumber)?.doubleValue, at.isFinite else { return nil }
        return Clock(tick: tick, at: Date(timeIntervalSince1970: at))
    }
}

/// The files themselves. Every read is read-only and returns nothing rather than failing the screen.
enum DashboardFiles {
    struct Scheduled: Equatable {
        let id: Int
        let kind: String
        let dueTick: Int
        let status: String
        let reason: String
    }

    static func didFileName(_ did: String) -> String { did.replacingOccurrences(of: ":", with: "_") }

    static func tasks(dataDir: URL, did: String) -> [Dashboard.Task] {
        rows(dataDir.appendingPathComponent("ledger_\(didFileName(did)).db"),
             "SELECT task_id, goal_key, description, status, attempts, created_tick, updated_tick FROM goal_tasks ORDER BY task_id") { s in
            Dashboard.Task(id: Int(sqlite3_column_int64(s, 0)), goal: text(s, 1), description: text(s, 2), status: text(s, 3),
                           attempts: Int(sqlite3_column_int64(s, 4)), createdTick: Int(sqlite3_column_int64(s, 5)),
                           updatedTick: Int(sqlite3_column_int64(s, 6)))
        }
    }

    /// Private, read-only profile from the exact same local ledger as its tasks.
    static func telos(dataDir: URL, did: String) -> TelosProfile? {
        let found: [TelosProfile?] = rows(dataDir.appendingPathComponent("ledger_\(didFileName(did)).db"),
                                         "SELECT did,revision,goals_json FROM durable_telos WHERE singleton=1") { s in
            guard text(s, 0) == did,
                  let goals = try? JSONDecoder().decode([TelosProfile.Goal].self, from: Data(text(s, 2).utf8)) else { return nil }
            return TelosProfile(did: did, revision: Int(sqlite3_column_int64(s, 1)), goals: goals)
        }
        return found.first ?? nil
    }

    static func scheduled(dataDir: URL, did: String) -> [Scheduled] {
        rows(dataDir.appendingPathComponent("scheduler_\(didFileName(did)).db"),
             "SELECT id, kind, due_tick, status, reason FROM scheduled_tasks ORDER BY id DESC LIMIT 50") { s in
            Scheduled(id: Int(sqlite3_column_int64(s, 0)), kind: text(s, 1), dueTick: Int(sqlite3_column_int64(s, 2)),
                      status: text(s, 3), reason: text(s, 4))
        }
    }

    static func boardLines(dataDir: URL) -> [String]? {
        guard let t = try? String(contentsOf: dataDir.appendingPathComponent("board.jsonl"), encoding: .utf8) else { return nil }
        return t.split(separator: "\n").map(String.init)
    }

    static func clock(dataDir: URL) -> Dashboard.Clock? {
        Dashboard.clock(try? Data(contentsOf: dataDir.appendingPathComponent("clock.json")))
    }

    private static func text(_ s: OpaquePointer, _ i: Int32) -> String {
        sqlite3_column_text(s, i).map { String(cString: $0) } ?? ""
    }

    private static func rows<T>(_ file: URL, _ sql: String, _ make: (OpaquePointer) -> T) -> [T] {
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(file.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else { return [] }
        sqlite3_busy_timeout(db, 500)
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return [] }
        var out: [T] = []
        while sqlite3_step(stmt) == SQLITE_ROW { out.append(make(stmt)) }
        return out
    }
}
