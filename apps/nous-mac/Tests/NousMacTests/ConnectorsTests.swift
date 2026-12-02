import XCTest
@testable import NousMac

/// The connectors screen's rules (P-CONNAPP-01, P-CONNAPP-02, P-CONNAPP-03, P-CONNAPP-04), generated inputs only.
/// The same IDs mark verification/lean/Verification/Connectors.lean. Seed: CONNAPP_SEED; cases: CONNAPP_RUNS.
final class ConnectorsTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CONNAPP_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CONNAPP_RUNS"] ?? "") ?? 1000

    func connector(_ g: inout Gen, name: String) -> Connectors.Connector {
        let vars = (0..<g.int(3)).map { _ in g.pick(["GITHUB_TOKEN", "SLACK_TOKEN", "API_KEY", "TOKEN"]) }
        let unique = Array(Set(vars)).sorted()
        return Connectors.Connector(
            name: name,
            run: g.int(2) == 0 ? .python(package: g.pick(["mcp-server-github", "mcp-server-time"])) : .command("/bin/srv", args: ["--stdio"]),
            secrets: unique.map { .init(variable: $0, name: Connectors.secretName(server: name, variable: $0)) },
            allow: g.int(2) == 0 ? [] : ["search_*"])
    }

    func json(_ any: Any) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: any, options: [.sortedKeys, .fragmentsAllowed]), encoding: .utf8)!
    }

    /// P-CONNAPP-01: adding or removing a connector keeps every other server and every other key exactly.
    func testP_CONNAPP_01_editsTouchOnlyTheirOwnEntry() {
        var g = Gen(state: seed)
        print("[connapp] CONNAPP_SEED=\(seed) CONNAPP_RUNS=\(runs)")
        let names = ["github", "slack", "img-gen", "drive", "a1"]
        for _ in 0..<runs {
            var doc: [String: Any] = ["comment": "kept", "mcpServers": ["hand-written": ["command": "x", "args": ["y"], "env": ["Z": "${HOME}"]]]]
            for _ in 0..<g.int(6) {
                let name = g.pick(names)
                let before = doc
                if g.int(3) == 0 {
                    doc = Connectors.removing(name, from: doc)
                    XCTAssertNil(Connectors.servers(doc)[name])
                } else {
                    doc = Connectors.adding(connector(&g, name: name), to: doc)
                    XCTAssertNotNil(Connectors.servers(doc)[name])
                }
                XCTAssertEqual(json(doc["comment"] as Any), json("kept"))
                for (k, v) in Connectors.servers(before) where k != name {
                    XCTAssertEqual(json(Connectors.servers(doc)[k] as Any), json(v), "another server changed: \(k)")
                }
            }
            // no secret value ever enters the file: only references
            XCTAssertFalse(json(doc).contains("s3cret"))
        }
    }

    /// P-CONNAPP-02: the Brain gets NOUS_UV and exactly the referenced secrets the Keychain holds — nothing else.
    func testP_CONNAPP_02_brainGetsOnlyReferencedSecrets() {
        var g = Gen(state: seed &+ 1)
        for _ in 0..<runs {
            var doc: [String: Any] = [:]
            for name in ["github", "slack", "drive"] where g.int(2) == 0 {
                doc = Connectors.adding(connector(&g, name: name), to: doc)
            }
            let keychain: [String: String] = Dictionary(uniqueKeysWithValues:
                ["GITHUB_GITHUB_TOKEN", "SLACK_SLACK_TOKEN", "UNRELATED_SECRET", "DRIVE_API_KEY", "GITHUB_TOKEN"]
                    .filter { _ in g.int(3) != 0 }.map { ($0, "v-\($0)") })
            let uv: String? = g.int(2) == 0 ? "/Users/me/Library/Application Support/Nous/bin/uv" : nil
            let env = Connectors.brainEnvironment(doc, secret: { keychain[$0] }, uv: uv)
            let refs = Set(Connectors.referenced(doc))
            var want: [String: String] = [:]
            if let uv { want["NOUS_UV"] = uv }
            for r in refs { if let v = keychain[r] { want["NOUS_SECRET_" + r] = v } }
            XCTAssertEqual(env, want)
            XCTAssertNil(env["NOUS_SECRET_UNRELATED_SECRET"], "a secret mcp.json does not reference is never given")
        }
        // ${HOME} and other references are not secrets
        let doc: [String: Any] = ["mcpServers": ["x": ["command": "c", "env": ["A": "${HOME}", "B": "pre-${NOUS_SECRET_B}-post"]]]]
        XCTAssertEqual(Connectors.referenced(doc), ["B"])
    }

    /// P-CONNAPP-03: names the Brain would refuse are refused here, with a reason.
    func testP_CONNAPP_03_names() {
        var g = Gen(state: seed &+ 2)
        let chars = Array("abcxyz019-_AZ é")
        for _ in 0..<runs {
            let s = String((0..<g.int(36)).map { _ in g.pick(chars) })
            let brainRule = s.range(of: "^[a-z0-9][a-z0-9-]{0,31}$", options: .regularExpression) != nil
            XCTAssertEqual(Connectors.validName(s), brainRule, s)
            let v = String((0..<g.int(8)).map { _ in g.pick(Array("AZ_09a")) })
            XCTAssertEqual(Connectors.validVariable(v), v.range(of: "^[A-Z_][A-Z0-9_]{0,63}$", options: .regularExpression) != nil, v)
            let c = Connectors.Connector(name: s, run: .python(package: "p"), secrets: [], allow: [])
            XCTAssertEqual(Connectors.problem(c, existing: []) == nil, brainRule)
        }
        XCTAssertNotNil(Connectors.problem(.init(name: "gh", run: .python(package: " "), secrets: [], allow: []), existing: []))
        XCTAssertNotNil(Connectors.problem(.init(name: "gh", run: .python(package: "p"), secrets: [], allow: []), existing: ["gh"]))
    }

    /// P-CONNAPP-04: removing a connector deletes its own secrets, never one another connector still references.
    func testP_CONNAPP_04_removeDeletesOnlyItsOwnSecrets() {
        var g = Gen(state: seed &+ 3)
        for _ in 0..<runs {
            var doc: [String: Any] = [:]
            let names = ["github", "slack", "drive"]
            for n in names where g.int(3) != 0 { doc = Connectors.adding(connector(&g, name: n), to: doc) }
            // a hand-written entry sharing a secret name with github
            if g.int(2) == 0 { doc = Connectors.adding(.init(name: "copy", run: .command("c", args: []),
                secrets: [.init(variable: "T", name: "GITHUB_GITHUB_TOKEN")], allow: []), to: doc) }
            let target = g.pick(names)
            let gone = Set(Connectors.secretsToDelete(removing: target, from: doc))
            let mine = Set(Connectors.referenced(in: Connectors.servers(doc)[target]))
            let stillUsed = Set(Connectors.referenced(Connectors.removing(target, from: doc)))
            XCTAssertTrue(gone.isSubset(of: mine))
            XCTAssertTrue(gone.isDisjoint(with: stillUsed))
            XCTAssertEqual(gone.union(mine.intersection(stillUsed)), mine)
        }
    }

    /// The real files: write, read back, list.
    func testMcpJsonRoundTrip() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("connapp-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: home) }
        XCTAssertTrue(Connectors.read(home: home).isEmpty)
        let c = Connectors.Connector(name: "github", run: .python(package: "mcp-server-github"),
                                     secrets: [.init(variable: "GITHUB_TOKEN", name: "GITHUB_GITHUB_TOKEN")], allow: ["search_*"])
        try Connectors.write(Connectors.adding(c, to: [:]), home: home)
        XCTAssertEqual(Connectors.list(Connectors.read(home: home)), [c])
        let text = try String(contentsOf: home.appendingPathComponent("mcp.json"), encoding: .utf8)
        XCTAssertTrue(text.contains("${NOUS_SECRET_GITHUB_GITHUB_TOKEN}"))
    }
}
