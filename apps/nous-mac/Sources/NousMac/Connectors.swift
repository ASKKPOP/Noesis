import Foundation

/// A Nous's connectors (D-MIND-13, D-APP-07): the MCP servers in its `NOUS_HOME/mcp.json`, set up here by its owner on this
/// Mac (operator: "any connective set Nous, not prod … each Nous use theyself"). Secret values never go into
/// `mcp.json` or the settings file: they live in this Mac's Keychain, one item per secret, and `mcp.json` holds only
/// the reference `${NOUS_SECRET_<NAME>}`. The Brain is given exactly the secrets its `mcp.json` references.
///
/// Pure: everything here takes values in and gives values out (P-CONNAPP-01…04); the pane does the I/O.
enum Connectors {
    /// What runs: a Python package through the app's own uv (`uvx <package>`), or a command.
    enum Run: Equatable {
        case python(package: String)
        case command(String, args: [String])
    }

    struct Secret: Equatable {
        /// The variable the connector reads (`GITHUB_TOKEN`).
        var variable: String
        /// The Keychain name, `<SERVER>_<VARIABLE>` (`GITHUB_GITHUB_TOKEN`).
        var name: String
    }

    struct Connector: Equatable, Identifiable {
        var name: String
        var run: Run
        var secrets: [Secret]
        /// Tool-name patterns the Nous may call (empty = all).
        var allow: [String]
        var id: String { name }
    }

    static let secretPrefix = "NOUS_SECRET_"

    /// A connector name, as the Brain accepts it: `[a-z0-9][a-z0-9-]{0,31}`.
    static func validName(_ s: String) -> Bool {
        guard let first = s.unicodeScalars.first, s.unicodeScalars.count <= 32 else { return false }
        func ok(_ c: Unicode.Scalar, dash: Bool) -> Bool { ("a"..."z").contains(c) || ("0"..."9").contains(c) || (dash && c == "-") }
        return ok(first, dash: false) && s.unicodeScalars.allSatisfy { ok($0, dash: true) }
    }

    /// A variable name for a secret: `[A-Z_][A-Z0-9_]{0,63}`.
    static func validVariable(_ s: String) -> Bool {
        guard let first = s.unicodeScalars.first, s.unicodeScalars.count <= 64 else { return false }
        func ok(_ c: Unicode.Scalar, digit: Bool) -> Bool { ("A"..."Z").contains(c) || c == "_" || (digit && ("0"..."9").contains(c)) }
        return ok(first, digit: false) && s.unicodeScalars.allSatisfy { ok($0, digit: true) }
    }

    /// The Keychain name of a connector's secret.
    static func secretName(server: String, variable: String) -> String {
        server.uppercased().replacingOccurrences(of: "-", with: "_") + "_" + variable
    }

    /// Why a connector cannot be saved, or nil.
    static func problem(_ c: Connector, existing: [String]) -> String? {
        if !validName(c.name) { return "A name is lowercase letters, digits and dashes, starting with a letter or digit (up to 32)." }
        if existing.contains(c.name) { return "There is already a connector named \(c.name)." }
        switch c.run {
        case .python(let p) where p.trimmingCharacters(in: .whitespaces).isEmpty: return "Name the Python package to run."
        case .command(let cmd, _) where cmd.trimmingCharacters(in: .whitespaces).isEmpty: return "Name the command to run."
        default: break
        }
        if let bad = c.secrets.first(where: { !validVariable($0.variable) }) {
            return "\(bad.variable.isEmpty ? "A secret" : bad.variable) is not a variable name: capitals, digits and _ only."
        }
        if Set(c.secrets.map(\.variable)).count != c.secrets.count { return "Each secret variable can appear once." }
        return nil
    }

    // MARK: mcp.json

    /// The servers object of an `mcp.json` (empty when the file is missing or not `{"mcpServers": {…}}`).
    static func servers(_ doc: [String: Any]) -> [String: Any] {
        doc["mcpServers"] as? [String: Any] ?? [:]
    }

    /// `mcp.json` with `c` added (P-CONNAPP-01: every other key and server is kept exactly).
    static func adding(_ c: Connector, to doc: [String: Any]) -> [String: Any] {
        var entry: [String: Any] = [:]
        switch c.run {
        case .python(let p): entry["command"] = "uvx"; entry["args"] = [p.trimmingCharacters(in: .whitespaces)]
        case .command(let cmd, let args): entry["command"] = cmd; entry["args"] = args
        }
        if !c.secrets.isEmpty {
            entry["env"] = Dictionary(uniqueKeysWithValues: c.secrets.map { ($0.variable, "${\(secretPrefix)\($0.name)}") })
        }
        if !c.allow.isEmpty { entry["allow"] = c.allow }
        var out = doc
        var s = servers(doc)
        s[c.name] = entry
        out["mcpServers"] = s
        return out
    }

    /// `mcp.json` without the server `name` (P-CONNAPP-01).
    static func removing(_ name: String, from doc: [String: Any]) -> [String: Any] {
        var out = doc
        var s = servers(doc)
        s[name] = nil
        out["mcpServers"] = s
        return out
    }

    /// Whether an entry runs: no `disabled` key, or `false` (as the Brain reads it).
    static func isOn(_ entry: Any?) -> Bool {
        guard let value = (entry as? [String: Any])?["disabled"] else { return true }
        guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return false }
        return !n.boolValue
    }

    /// `mcp.json` with the connector `name` switched on or off (P-CONNSET-03): only that entry's
    /// `disabled` changes. nil when the file has no such connector: nothing is ever added or removed.
    static func switching(_ name: String, on: Bool, in doc: [String: Any]) -> [String: Any]? {
        var s = servers(doc)
        guard var entry = s[name] as? [String: Any] else { return nil }
        if on { entry["disabled"] = nil } else { entry["disabled"] = true }
        s[name] = entry
        var out = doc
        out["mcpServers"] = s
        return out
    }

    /// The secret names a server's `env` references (`${NOUS_SECRET_<NAME>}` and nothing else counts).
    static func referenced(in entry: Any?) -> [String] {
        guard let env = (entry as? [String: Any])?["env"] as? [String: Any] else { return [] }
        var names: [String] = []
        for value in env.values.compactMap({ $0 as? String }) {
            var rest = Substring(value)
            while let open = rest.range(of: "${") {
                let after = rest[open.upperBound...]
                guard let close = after.firstIndex(of: "}") else { break }
                let ref = after[..<close]
                if ref.hasPrefix(secretPrefix) { names.append(String(ref.dropFirst(secretPrefix.count))) }
                rest = after[after.index(after: close)...]
            }
        }
        return names
    }

    /// Every secret name the whole file references, sorted, unique.
    static func referenced(_ doc: [String: Any]) -> [String] {
        Array(Set(servers(doc).values.flatMap { referenced(in: $0) })).sorted()
    }

    /// The connectors the file lists, for the pane (entries it cannot show are listed as commands).
    static func list(_ doc: [String: Any]) -> [Connector] {
        servers(doc).keys.sorted().map { name in
            let e = servers(doc)[name] as? [String: Any] ?? [:]
            let cmd = e["command"] as? String ?? ""
            let args = (e["args"] as? [Any])?.compactMap { $0 as? String } ?? []
            let run: Run = cmd == "uvx" && args.count == 1 ? .python(package: args[0]) : .command(cmd, args: args)
            let env = e["env"] as? [String: Any] ?? [:]
            let secrets = env.keys.sorted().compactMap { v -> Secret? in
                guard let ref = referenced(in: ["env": [v: env[v] as Any]]).first else { return nil }
                return Secret(variable: v, name: ref)
            }
            let allow = (e["allow"] as? [Any])?.compactMap { $0 as? String } ?? []
            return Connector(name: name, run: run, secrets: secrets, allow: allow)
        }
    }

    /// Secrets to delete when a connector goes: its own, unless another connector still references the same name
    /// (P-CONNAPP-04).
    static func secretsToDelete(removing name: String, from doc: [String: Any]) -> [String] {
        let mine = Set(referenced(in: servers(doc)[name]))
        let others = Set(referenced(removing(name, from: doc)))
        return mine.subtracting(others).sorted()
    }

    // MARK: the Brain's environment

    /// What the Brain is given (P-CONNAPP-02): `NOUS_UV` (the app's own uv, if installed) and
    /// `NOUS_SECRET_<NAME>` for exactly the names `mcp.json` references that the Keychain holds.
    static func brainEnvironment(_ doc: [String: Any], secret: (String) -> String?, uv: String?) -> [String: String] {
        var env: [String: String] = [:]
        if let uv { env["NOUS_UV"] = uv }
        for name in referenced(doc) {
            if let value = secret(name) { env[secretPrefix + name] = value }
        }
        return env
    }

    // MARK: files and the Keychain

    static func keychainService(nous: String) -> String { "com.noesiis.nous.connector.\(nous.lowercased())" }

    static func read(home: URL) -> [String: Any] {
        guard let data = try? Data(contentsOf: home.appendingPathComponent("mcp.json")),
              let doc = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return doc
    }

    static func write(_ doc: [String: Any], home: URL) throws {
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: doc, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: home.appendingPathComponent("mcp.json"), options: .atomic)
    }
}
