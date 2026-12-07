import XCTest
@testable import NousMac

/// P-CHATCONN-03 (D-MIND-16): the Mac app applies a confirmed connector change only to a connector its own screen
/// could save (a valid new name, a package or a command; for a removal a listed name); an add with secrets is
/// written only once the owner has typed every value in the app; a removal deletes exactly that connector's own
/// secrets (P-CONNAPP-04); otherwise nothing changes and the app says why.
/// Generated inputs: CHATCTL_SEED / CHATCTL_RUNS (default 1000); the seed is printed.
final class ChatConnectorTests: XCTestCase {
    typealias Gen = ChatActionsTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATCTL_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATCTL_RUNS"] ?? "") ?? 1000

    static let servers = ["github", "slack", "drive", "x-1"]

    /// One `mcpServers` entry: usually a server whose env references secrets (some shared with other servers),
    /// sometimes an entry the app cannot run or read.
    func entry(_ g: inout Gen, server: String) -> Any {
        switch g.int(7) {
        case 0: return g.pick(["odd", 5, NSNull()] as [Any])
        case 1: return ["args": ["x"]]
        default:
            var e: [String: Any] = ["command": g.pick(["uvx", "/usr/local/bin/x"]), "args": ["pkg"]]
            if g.int(4) > 0 {
                var env: [String: Any] = [:]
                for i in 0..<(1 + g.int(3)) {
                    let ref = g.pick(["SHARED_TOKEN", "SHARED_TOKEN", "SHARED_TOKEN", server.uppercased().replacingOccurrences(of: "-", with: "_") + "_TOKEN", "OTHER_KEY"])
                    env["V\(i)"] = g.int(6) == 0 ? "plain" : "${\(Connectors.secretPrefix)\(ref)}"
                }
                e["env"] = env
            }
            if g.int(3) == 0 { e["allow"] = ["get_*"] }
            return e
        }
    }

    func doc(_ g: inout Gen) -> [String: Any] {
        if g.int(12) == 0 { return g.pick([[:], ["mcpServers": "odd"], ["other": 1]] as [[String: Any]]) }
        var servers: [String: Any] = [:]
        for _ in 0..<g.int(5) { let n = g.pick(Self.servers); servers[n] = entry(&g, server: n) }
        var d: [String: Any] = ["mcpServers": servers]
        if g.int(2) == 0 { d["version"] = 1 }
        return d
    }

    /// A `connector` stream line, valid or not; often about a connector the file lists.
    func line(_ g: inout Gen, listed: [String]) -> String {
        var o: [String: Any] = ["type": "connector"]
        o["action"] = g.pick(["add", "add", "add", "add", "remove", "remove", "remove", "delete", ""])
        o["name"] = g.int(3) == 0
            ? g.pick(["", "Bad", "-x", "a b", String(repeating: "a", count: 33)])
            : g.pick(Self.servers + ["new-one", "new-two", "new-three"] + listed + listed)
        let package: Any = g.int(5) == 0 ? g.pick([" ", ""]) : "mcp-server-github"
        let command: Any = g.int(5) == 0 ? "  " : "/usr/local/bin/x"
        switch g.int(4) {
        case 0: o["package"] = package; o["command"] = NSNull()
        case 1: o["package"] = NSNull(); o["command"] = command
        case 2: o["package"] = package; o["command"] = command
        default: o["package"] = NSNull(); o["command"] = NSNull()
        }
        o["args"] = (0..<g.int(3)).map { _ in g.pick(["--stdio", "two words"]) }
        switch g.int(3) {
        case 0: o["secrets"] = [String]()
        case 1: o["secrets"] = Array(["GITHUB_TOKEN", "API_KEY", "_X2"].prefix(1 + g.int(3)))
        default: o["secrets"] = (0..<(1 + g.int(3))).map { _ in g.pick(["GITHUB_TOKEN", "API_KEY", "GITHUB_TOKEN", "bad", "1X", ""]) }
        }
        o["allow"] = (0..<g.int(3)).map { _ in g.pick(["get_*", "search"]) }
        let data = try! JSONSerialization.data(withJSONObject: o)
        return String(decoding: data, as: UTF8.self)
    }

    func same(_ a: Any?, _ b: Any?) -> Bool {
        switch (a, b) {
        case (nil, nil): return true
        case let (x?, y?): return NSArray(object: x).isEqual(NSArray(object: y))
        default: return false
        }
    }

    func testP03AppliesOnlyWhatItsScreenCouldSave() {
        print("[P-CHATCONN-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var addWritten = 0, needsSecrets = 0, removed = 0, sharedKept = 0, refused = 0, ignored = 0
        for _ in 0..<runs {
            let d = doc(&g)
            let text = line(&g, listed: Connectors.servers(d).keys.sorted())
            let action = (try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any])["action"] as! String
            guard case .connector(let change)? = ChatEvent.parse(text) else {
                XCTAssertFalse(["add", "remove"].contains(action), text)
                ignored += 1
                continue
            }
            let listed = Set(Connectors.servers(d).keys)
            switch (change, ChatConnector.apply(d, change)) {
            case (.add(let name, let run, let secrets, let allow), let result):
                let c = Connectors.Connector(
                    name: name, run: run,
                    secrets: secrets.map { Connectors.Secret(variable: $0, name: Connectors.secretName(server: name, variable: $0)) },
                    allow: allow)
                switch result {
                case .failure(let r):
                    refused += 1
                    // the app says why, in the words its own screen uses
                    XCTAssertEqual(r.why, Connectors.problem(c, existing: Array(listed)), text)
                case .success(let outcome):
                    // only a connector the screen could save: a valid new name, a package or a command
                    XCTAssertTrue(Connectors.validName(name), text)
                    XCTAssertFalse(listed.contains(name), text)
                    switch run {
                    case .python(let p): XCTAssertFalse(p.trimmingCharacters(in: .whitespaces).isEmpty, text)
                    case .command(let cmd, _): XCTAssertFalse(cmd.trimmingCharacters(in: .whitespaces).isEmpty, text)
                    }
                    XCTAssertTrue(secrets.allSatisfy(Connectors.validVariable), text)
                    XCTAssertEqual(Set(secrets).count, secrets.count, text)
                    switch outcome {
                    case .written(let next, let gone):
                        addWritten += 1
                        // never written while the owner still has secret values to type
                        XCTAssertTrue(secrets.isEmpty, text)
                        XCTAssertEqual(gone, [], text)
                        XCTAssertTrue(same(next, Connectors.adding(c, to: d)), text)
                        let after = Connectors.servers(next)
                        XCTAssertEqual(Set(after.keys), listed.union([name]), text)
                        for k in listed { XCTAssertTrue(same(after[k], Connectors.servers(d)[k]), "\(k) changed: \(text)") }
                        for (k, v) in d where k != "mcpServers" { XCTAssertTrue(same(next[k], v), text) }
                    case .needsSecrets(let asked):
                        needsSecrets += 1
                        XCTAssertFalse(secrets.isEmpty, text)
                        XCTAssertEqual(asked, c, text)
                    }
                }
            case (.remove(let name), .failure(let r)):
                refused += 1
                XCTAssertFalse(listed.contains(name), text)
                XCTAssertEqual(r.why, "You have no connector named “\(name)”.")
            case (.remove(let name), .success(.written(let next, let gone))):
                removed += 1
                XCTAssertTrue(listed.contains(name), text)
                let after = Connectors.servers(next)
                XCTAssertEqual(Set(after.keys), listed.subtracting([name]), text)
                for k in after.keys { XCTAssertTrue(same(after[k], Connectors.servers(d)[k]), "\(k) changed: \(text)") }
                XCTAssertEqual(gone, Connectors.secretsToDelete(removing: name, from: d), text)
                // exactly its own secrets: each one it referenced, unless another connector still does
                let mine = Set(Connectors.referenced(in: Connectors.servers(d)[name]))
                let stillUsed = Set(Connectors.referenced(next))
                XCTAssertEqual(Set(gone), mine.subtracting(stillUsed), text)
                if !mine.intersection(stillUsed).isEmpty { sharedKept += 1 }
            case (.remove, .success(.needsSecrets)):
                XCTFail("a removal asked for secrets: \(text)")
            }
        }
        print("[P-CHATCONN-03] written adds=\(addWritten) needs secrets=\(needsSecrets) removals=\(removed) (shared kept \(sharedKept)) refused=\(refused) ignored=\(ignored)")
        if runs >= 1000 {
            XCTAssertTrue(addWritten > 0 && needsSecrets > 0 && removed > 0 && sharedKept > 0 && refused > 0 && ignored > 0)
        }
    }

    func testTheSpecLinesAreRead() {
        XCTAssertEqual(
            ChatEvent.parse(#"{"type": "connector", "action": "add", "name": "github", "package": "mcp-server-github", "command": null, "args": [], "secrets": ["GITHUB_TOKEN"], "allow": []}"#),
            .connector(.add(name: "github", run: .python(package: "mcp-server-github"), secrets: ["GITHUB_TOKEN"], allow: [])))
        XCTAssertEqual(
            ChatEvent.parse(#"{"type": "connector", "action": "add", "name": "github", "package": null, "command": "/usr/local/bin/x", "args": ["--stdio"], "secrets": [], "allow": []}"#),
            .connector(.add(name: "github", run: .command("/usr/local/bin/x", args: ["--stdio"]), secrets: [], allow: [])))
        XCTAssertEqual(ChatEvent.parse(#"{"type": "connector", "action": "remove", "name": "github"}"#), .connector(.remove(name: "github")))
        XCTAssertNil(ChatEvent.parse(#"{"type": "connector", "action": "rename", "name": "github"}"#))
    }

    func testAnAddWithASecretWaitsForTheSheet() {
        let change = ChatConnector.Change.add(name: "github", run: .python(package: "mcp-server-github"), secrets: ["GITHUB_TOKEN"], allow: [])
        guard case .success(.needsSecrets(let c)) = ChatConnector.apply([:], change) else { return XCTFail("expected needsSecrets") }
        XCTAssertEqual(c.secrets, [Connectors.Secret(variable: "GITHUB_TOKEN", name: "GITHUB_GITHUB_TOKEN")])
    }

    func testARemovalKeepsASecretAnotherConnectorUses() {
        let d: [String: Any] = ["mcpServers": [
            "a": ["command": "x", "env": ["T": "${NOUS_SECRET_SHARED}", "U": "${NOUS_SECRET_A_U}"]],
            "b": ["command": "y", "env": ["T": "${NOUS_SECRET_SHARED}"]],
        ]]
        guard case .success(.written(let next, let gone)) = ChatConnector.apply(d, .remove(name: "a")) else { return XCTFail("expected written") }
        XCTAssertEqual(gone, ["A_U"])
        XCTAssertEqual(Array(Connectors.servers(next).keys), ["b"])
    }
}
