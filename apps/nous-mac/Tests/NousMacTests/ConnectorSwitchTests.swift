import XCTest
@testable import NousMac

/// P-CONNSET-03: switching a connector from chat changes only that entry's `disabled`; no connector is ever
/// added or removed, an unknown name changes nothing, and the Brain's reading of the result is the one asked.
/// Generated inputs: CHATCTL_SEED / CHATCTL_RUNS (default 1000); the seed is printed.
final class ConnectorSwitchTests: XCTestCase {
    func testP03OnlyThatConnectorsSwitchChanges() {
        let seed = UInt64(ProcessInfo.processInfo.environment["CHATCTL_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
        let runs = Int(ProcessInfo.processInfo.environment["CHATCTL_RUNS"] ?? "") ?? 1000
        print("[P-CONNSET-03] seed=\(seed) runs=\(runs)")
        var g = ChatActionsTests.Gen(state: seed)
        let names = ["github", "slack", "g-2"]
        var switched = 0, unknown = 0
        for _ in 0..<runs {
            var servers: [String: Any] = [:]
            for name in names where g.int(4) != 0 {
                var entry: [String: Any] = ["command": "uvx", "args": [g.pick(["a", "b"])], "env": ["T": "${NOUS_SECRET_X}"]]
                switch g.int(5) {
                case 1: entry["disabled"] = true
                case 2: entry["disabled"] = false
                case 3: entry["disabled"] = "no"
                case 4: entry["disabled"] = 0
                default: break
                }
                servers[name] = entry
            }
            let doc: [String: Any] = ["mcpServers": servers, "other": g.int(10)]
            let name = g.pick(names + ["nope", ""])
            let on = g.int(2) == 0
            guard let out = Connectors.switching(name, on: on, in: doc) else {
                XCTAssertNil(servers[name])
                unknown += 1
                continue
            }
            switched += 1
            XCTAssertNotNil(servers[name])
            let after = Connectors.servers(out)
            XCTAssertEqual(Set(after.keys), Set(servers.keys))
            XCTAssertEqual(out["other"] as? Int, doc["other"] as? Int)
            XCTAssertEqual(Connectors.isOn(after[name]), on)
            for (n, before) in servers {
                var a = after[n] as! [String: Any], b = before as! [String: Any]
                if n == name { a["disabled"] = nil; b["disabled"] = nil }
                XCTAssertEqual(a as NSDictionary, b as NSDictionary)
            }
        }
        XCTAssertTrue(runs < 100 || (switched > 0 && unknown > 0))
    }

    /// `isOn` reads a file as the Brain does: only no key or `false` is on (0 and "false" are not).
    func testP03ReadsTheFileAsTheBrainDoes() throws {
        for (json, on) in [("{}", true), (#"{"disabled":false}"#, true), (#"{"disabled":true}"#, false),
                           (#"{"disabled":0}"#, false), (#"{"disabled":"false"}"#, false), (#"{"disabled":null}"#, false)] {
            let entry = try JSONSerialization.jsonObject(with: Data(json.utf8))
            XCTAssertEqual(Connectors.isOn(entry), on, json)
        }
    }
}
