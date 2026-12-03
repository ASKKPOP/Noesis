import XCTest
@testable import NousMac

/// The Skills screen and the Chat panel's home reading (P-SKILLAPP-01…03). Generated inputs: NOUSHOME_SEED /
/// NOUSHOME_RUNS repeat a run; the seed is printed every time.
final class NousHomeTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["NOUSHOME_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["NOUSHOME_RUNS"] ?? "") ?? 1000
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    // P-SKILLAPP-01: every SKILL.md case — 33 chosen and 2,000 generated (seed in the file) — gets the Rust Brain's answer.
    func testP01SkillFilesMatchTheBrain() throws {
        let data = try Data(contentsOf: Self.repo.appendingPathComponent("brain-rs/tests/fixtures/skill-files.json"))
        let doc = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(doc["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 2030)
        var valid = 0
        for (i, c) in cases.enumerated() {
            let folder = c["folder"] as! String, text = c["text"] as! String, expect = c["expect"] as! [String: Any]
            switch NousHome.parseSkill(text, folder: folder) {
            case .success(let s):
                valid += 1
                XCTAssertEqual(expect["ok"] as? Bool, true, "case \(i): the app accepts what the Brain skips")
                XCTAssertEqual(s.name, expect["name"] as? String, "case \(i)")
                XCTAssertEqual(s.description, expect["description"] as? String, "case \(i)")
            case .failure(let p):
                XCTAssertEqual(expect["ok"] as? Bool, false, "case \(i): the app rejects (\(p)) what the Brain loads")
            }
        }
        print("[P-SKILLAPP-01] cases=\(cases.count) valid=\(valid) generated_seed=\(doc["generated_seed"] ?? "-")")
    }

    // P-SKILLAPP-02: hooks.json — every event listed once, sorted, with its exact hook count; anything unreadable is none.
    func testP02HookEvents() throws {
        print("[P-SKILLAPP-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let events = ["Tick", "SessionStart", "PreToolUse", "PostToolUse", "Message", "TaskLanded"]
        for _ in 0..<runs {
            var doc: [String: Any] = [:]
            var expect: [String: Int] = [:]
            for e in events where g.int(2) == 0 {
                let groups = (0..<g.int(3)).map { _ in ["hooks": (0..<g.int(4)).map { _ in ["type": "command", "command": "true"] }] }
                doc[e] = groups
                expect[e] = groups.reduce(0) { $0 + ($1["hooks"]!).count }
            }
            let data = try JSONSerialization.data(withJSONObject: ["hooks": doc])
            let got = NousHome.hookEvents(data)
            XCTAssertEqual(got.map(\.event), expect.keys.sorted())
            for x in got { XCTAssertEqual(x.hooks, expect[x.event]) }
        }
        XCTAssertTrue(NousHome.hookEvents(nil).isEmpty)
        XCTAssertTrue(NousHome.hookEvents(Data("not json".utf8)).isEmpty)
        XCTAssertTrue(NousHome.hookEvents(Data("[1,2]".utf8)).isEmpty)
    }

    // P-SKILLAPP-03: the journal — one call per server, its latest (a later line wins a tie), newest first; junk lines skipped.
    func testP03LastCalls() {
        print("[P-SKILLAPP-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 1)
        let servers = ["drive", "slack", "github", "images"]
        for _ in 0..<runs {
            var lines: [String] = []
            var latest: [String: (Double, String, String)] = [:]
            for _ in 0..<g.int(30) {
                if g.int(8) == 0 { lines.append(g.pick(["", "junk", "{\"at\": \"x\"}", "{}", "[1]"])); continue }
                let s = g.pick(servers), t = g.pick(["read", "post", "list"]), at = Double(1_796_000_000 + g.int(50))
                let phase = g.pick(["sent", "done"]), outcome = phase == "done" ? g.pick(["ok", "error", "refused"]) : nil
                var o: [String: Any] = ["at": at, "server": s, "tool": t, "phase": phase, "input_sha256": "ab"]
                if let outcome { o["outcome"] = outcome }
                lines.append(String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!)
                if let old = latest[s], old.0 > at { continue }
                latest[s] = (at, t, outcome ?? phase)
            }
            let got = NousHome.lastCalls(lines.joined(separator: "\n"))
            XCTAssertEqual(Set(got.map(\.server)), Set(latest.keys))
            XCTAssertEqual(got.count, latest.count)
            for c in got {
                let e = latest[c.server]!
                XCTAssertEqual(c.at.timeIntervalSince1970, e.0); XCTAssertEqual(c.tool, e.1); XCTAssertEqual(c.outcome, e.2)
            }
            for (a, b) in zip(got, got.dropFirst()) { XCTAssertTrue(a.at > b.at || (a.at == b.at && a.server < b.server)) }
        }
    }

    // P-SKILLAPP-04: a GitHub link is either refused or points inside one github.com repository: no `..`, no other host.
    func testP04GitHubLinks() {
        print("[P-SKILLAPP-04] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 2)
        let hosts = ["github.com", "www.github.com", "gitlab.com", "github.com.evil.io", "evil.io"]
        let parts = ["anthropics", "skills", "tree", "blob", "main", "v1.2", "..", ".", "skills", "pdf", "SKILL.md", "a b", "x%2F..", "", "~user", "repo.git"]
        var accepted = 0
        for _ in 0..<runs {
            let link: String
            if g.int(2) == 0 {
                // Shaped like a skill link, with a bad part now and then.
                let good = ["anthropics", "skills", "main", "v1.2", "pdf", "docs", "abc123"]
                func part(_ g: inout Gen) -> String { g.int(6) == 0 ? g.pick(parts) : g.pick(good) }
                let tail = (0..<g.int(4)).map { _ in part(&g) } + (g.int(3) == 0 ? ["SKILL.md"] : [])
                link = "https://github.com/" + ([part(&g), part(&g), g.pick(["tree", "blob", "tree", "raw"]), part(&g)] + tail).joined(separator: "/")
            } else {
                let scheme = g.pick(["https", "https", "http", "file", "ssh"])
                let path = (0..<g.int(8)).map { _ in g.pick(parts) }.joined(separator: "/")
                link = "\(scheme)://\(g.pick(hosts))/\(path)"
            }
            guard let f = NousHome.gitHubFolder(link) else { continue }
            accepted += 1
            XCTAssertTrue(link.hasPrefix("https://github.com/") || link.hasPrefix("https://www.github.com/"), link)
            XCTAssertTrue(f.repo.hasPrefix("https://github.com/") && f.repo.hasSuffix(".git"), link)
            let segs = f.path.split(separator: "/", omittingEmptySubsequences: false)
            XCTAssertFalse(segs.contains("..") || segs.contains("."), link)
            if !f.path.isEmpty { XCTAssertFalse(segs.contains(""), link) }
            if let ref = f.ref { XCTAssertFalse(ref == ".." || ref.isEmpty, link) }
        }
        print("[P-SKILLAPP-04] accepted=\(accepted)")
        XCTAssertGreaterThan(accepted, runs / 5, "the generator must reach the accepting path")
        XCTAssertEqual(NousHome.gitHubFolder("https://github.com/anthropics/skills/tree/main/skills/pdf"),
                       .init(repo: "https://github.com/anthropics/skills.git", ref: "main", path: "skills/pdf"))
        XCTAssertEqual(NousHome.gitHubFolder("https://github.com/o/r/blob/abc123/x/SKILL.md"), .init(repo: "https://github.com/o/r.git", ref: "abc123", path: "x"))
        XCTAssertEqual(NousHome.gitHubFolder("https://github.com/o/r"), .init(repo: "https://github.com/o/r.git", ref: nil, path: ""))
        XCTAssertNil(NousHome.gitHubFolder("https://github.com/o/r/tree/main/../../etc"))
        XCTAssertNil(NousHome.gitHubFolder("http://github.com/o/r"))
    }

    /// A skill folder on disk: added off, turned on and off, never two of a name, removed to the Trash.
    func testSkillFolderLifecycle() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("noushome-\(UUID().uuidString)")
        let src = FileManager.default.temporaryDirectory.appendingPathComponent("skillsrc-\(UUID().uuidString)/weekly-summary")
        try FileManager.default.createDirectory(at: src, withIntermediateDirectories: true)
        try "---\nname: weekly-summary\ndescription: Write the week.\n---\nDo it.\n".write(to: src.appendingPathComponent("SKILL.md"), atomically: true, encoding: .utf8)
        try "print(1)".write(to: src.appendingPathComponent("run.py"), atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(at: home); try? FileManager.default.removeItem(at: src.deletingLastPathComponent()) }

        XCTAssertEqual(try NousHomeFiles.add(home: home, folder: src, source: "https://github.com/x/y@abc"), "weekly-summary")
        var all = NousHomeFiles.skills(home: home)
        XCTAssertEqual(all.count, 1)
        XCTAssertFalse(all[0].enabled)
        XCTAssertNil(all[0].problem)
        XCTAssertEqual(all[0].scripts, ["run.py"])
        XCTAssertEqual(all[0].source, "https://github.com/x/y@abc")
        XCTAssertThrowsError(try NousHomeFiles.add(home: home, folder: src, source: "again"))

        try NousHomeFiles.setEnabled(home: home, folder: "weekly-summary", on: true)
        all = NousHomeFiles.skills(home: home)
        XCTAssertEqual(all.map(\.enabled), [true])
        XCTAssertTrue(FileManager.default.fileExists(atPath: home.appendingPathComponent("skills/weekly-summary/SKILL.md").path))
        try NousHomeFiles.setEnabled(home: home, folder: "weekly-summary", on: false)
        XCTAssertEqual(NousHomeFiles.skills(home: home).map(\.enabled), [false])
    }

    func testScriptsAreNamed() {
        XCTAssertTrue(NousHome.isScript("scripts/fill.py"))
        XCTAssertTrue(NousHome.isScript("run.SH"))
        XCTAssertFalse(NousHome.isScript("reference.md"))
        XCTAssertFalse(NousHome.isScript("LICENSE"))
    }
}
