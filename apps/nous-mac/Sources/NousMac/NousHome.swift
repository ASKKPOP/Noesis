import Foundation

/// What the app reads from a Nous's home folder (`NOUS_HOME`) for the Skills screen and the Chat panel
/// (D-APP-08): its skills, its hooks and its connectors' recent calls. Pure: text in, values out
/// (P-SKILLAPP-01…03); `NousHomeFiles` does the reading.
///
/// The skill rules are the Brain's own (`brain-rs/src/skills.rs` `parse_skill`, `valid_name`): a skill the app
/// calls valid is exactly one the Brain loads. `brain-rs/tests/fixtures/skill-files.json` pins both.
enum NousHome {
    static let descriptionMax = 500
    static let skillsMax = 100

    /// A skill name, as the Brain accepts it: `[a-z0-9][a-z0-9-]{0,63}` (ASCII).
    static func validName(_ s: String) -> Bool {
        let b = Array(s.utf8)
        func lower(_ c: UInt8) -> Bool { c >= 97 && c <= 122 }
        func digit(_ c: UInt8) -> Bool { c >= 48 && c <= 57 }
        return !b.isEmpty && b.count <= 64 && (lower(b[0]) || digit(b[0])) && b.allSatisfy { lower($0) || digit($0) || $0 == 45 }
    }

    /// Python's `str.strip()` whitespace (what the Brain's `pytext::strip` removes).
    private static let pyspace: Set<Unicode.Scalar> = Set("\u{09}\u{0A}\u{0B}\u{0C}\u{0D}\u{1C}\u{1D}\u{1E}\u{1F}\u{20}\u{85}\u{A0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}".unicodeScalars)

    static func strip(_ s: Substring) -> String {
        var u = Array(s.unicodeScalars)
        while let f = u.first, pyspace.contains(f) { u.removeFirst() }
        while let l = u.last, pyspace.contains(l) { u.removeLast() }
        var v = String.UnicodeScalarView(); v.append(contentsOf: u); return String(v)
    }

    /// `(name, description)` of a SKILL.md in the folder `folder`, or why it is not a skill the Brain loads.
    /// Worked on UTF-8 bytes, as the Brain does (Swift's own `String` would treat "\r\n" as one character).
    static func parseSkill(_ text: String, folder: String) -> Result<(name: String, description: String), SkillProblem> {
        let b = Array(text.utf8)
        let open = Array("---\n".utf8), close = Array("\n---".utf8)
        guard b.starts(with: open) else { return .failure(.noFrontmatter) }
        let rest0 = Array(b[open.count...])
        guard let end = find(close, in: rest0) else { return .failure(.noFrontmatter) }
        let head = Array(rest0[..<end]), rest = Array(rest0[(end + close.count)...])
        if !rest.isEmpty && rest[0] != 10 { return .failure(.noFrontmatter) }
        var name: String?, description: String?
        for raw in head.split(separator: 10, omittingEmptySubsequences: false) {
            let line = String(decoding: raw, as: UTF8.self)
            if strip(Substring(line)).isEmpty { continue }
            guard let colon = raw.firstIndex(of: 58) else { return .failure(.badLine) }
            let key = strip(Substring(String(decoding: raw[raw.startIndex..<colon], as: UTF8.self)))
            let value = strip(Substring(String(decoding: raw[(colon + 1)...], as: UTF8.self)))
            if key == "name" { name = value } else if key == "description" { description = value }
        }
        let n = name ?? "", d = description ?? ""
        if Array(n.utf8) != Array(folder.utf8) { return .failure(.nameNotFolder) }
        if !validName(n) { return .failure(.badName) }
        if d.isEmpty || d.unicodeScalars.count > descriptionMax { return .failure(.badDescription) }
        return .success((n, d))
    }

    private static func find(_ needle: [UInt8], in hay: [UInt8]) -> Int? {
        guard needle.count <= hay.count else { return nil }
        for i in 0...(hay.count - needle.count) where hay[i] == needle[0] && Array(hay[i..<(i + needle.count)]) == needle { return i }
        return nil
    }

    enum SkillProblem: Error, Equatable {
        case noFrontmatter, badLine, nameNotFolder, badName, badDescription, noFile
        var text: String {
            switch self {
            case .noFrontmatter: return "SKILL.md must start with a --- block holding name and description."
            case .badLine: return "A line in the --- block has no 'key: value'."
            case .nameNotFolder: return "Its name must equal its folder's name."
            case .badName: return "A name is lowercase letters, digits and dashes (up to 64), starting with a letter or digit."
            case .badDescription: return "It needs a one-line description of 1–500 characters."
            case .noFile: return "The folder has no SKILL.md."
            }
        }
    }

    /// Files in a skill folder that are programs, not text: the app shows them before a skill is turned on.
    static func isScript(_ path: String) -> Bool {
        let ext = (path as NSString).pathExtension.lowercased()
        return ["py", "sh", "bash", "zsh", "js", "mjs", "ts", "rb", "pl", "php", "exe", "bin", "command", "applescript", "scpt"].contains(ext)
    }

    /// The events a `hooks.json` hooks, each with how many hooks it runs (empty when there is none or it is unreadable).
    static func hookEvents(_ data: Data?) -> [(event: String, hooks: Int)] {
        guard let data, let top = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let events = top["hooks"] as? [String: Any] else { return [] }
        return events.keys.sorted().map { e in
            let groups = events[e] as? [[String: Any]] ?? []
            return (e, groups.reduce(0) { $0 + (($1["hooks"] as? [Any])?.count ?? 0) })
        }
    }

    struct Call: Equatable {
        let at: Date
        let server: String
        let tool: String
        let outcome: String
    }

    /// The last call of each server in an `mcp-journal.jsonl` (lines the Brain writes; anything else is skipped),
    /// newest first. A call's outcome is its "done" line's, or "sent" while none has come.
    static func lastCalls(_ journal: String) -> [Call] {
        var last: [String: Call] = [:]
        for line in journal.split(separator: "\n") {
            guard let o = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
                  let at = (o["at"] as? NSNumber)?.doubleValue, let server = o["server"] as? String, let tool = o["tool"] as? String
            else { continue }
            let outcome = o["outcome"] as? String ?? (o["phase"] as? String ?? "")
            let call = Call(at: Date(timeIntervalSince1970: at), server: server, tool: tool, outcome: outcome)
            if let old = last[server], old.at > call.at { continue }
            last[server] = call
        }
        return last.values.sorted { $0.at != $1.at ? $0.at > $1.at : $0.server < $1.server }
    }
}

/// A skill as the Skills screen shows it.
struct SkillEntry: Identifiable, Equatable {
    let folder: String
    let name: String
    let description: String
    let problem: NousHome.SkillProblem?
    let files: [String]
    let enabled: Bool
    let source: String
    var id: String { (enabled ? "on/" : "off/") + folder }
    var scripts: [String] { files.filter(NousHome.isScript) }
}

/// Reading and changing a Nous's home on disk. Skills that are turned off live in `skills-off/`, which the Brain
/// never reads; turning one on moves it back to `skills/`.
enum NousHomeFiles {
    static func skills(home: URL) -> [SkillEntry] {
        read(home.appendingPathComponent("skills"), enabled: true) + read(home.appendingPathComponent("skills-off"), enabled: false)
    }

    private static func read(_ dir: URL, enabled: Bool) -> [SkillEntry] {
        let fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(atPath: dir.path) else { return [] }
        return names.sorted().compactMap { folder in
            var isDir: ObjCBool = false
            let url = dir.appendingPathComponent(folder)
            guard !folder.hasPrefix("."), fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else { return nil }
            let files = (fm.enumerator(atPath: url.path)?.allObjects as? [String] ?? [])
                .filter { !$0.hasPrefix(".") && $0 != "SKILL.md" && $0 != ".source" }
                .filter { var d: ObjCBool = false; return fm.fileExists(atPath: url.appendingPathComponent($0).path, isDirectory: &d) && !d.boolValue }
                .sorted()
            let source = (try? String(contentsOf: url.appendingPathComponent(".source"), encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "local"
            guard let text = try? String(contentsOf: url.appendingPathComponent("SKILL.md"), encoding: .utf8) else {
                return SkillEntry(folder: folder, name: folder, description: "", problem: .noFile, files: files, enabled: enabled, source: source)
            }
            switch NousHome.parseSkill(text, folder: folder) {
            case .success(let s): return SkillEntry(folder: folder, name: s.name, description: s.description, problem: nil, files: files, enabled: enabled, source: source)
            case .failure(let p): return SkillEntry(folder: folder, name: folder, description: "", problem: p, files: files, enabled: enabled, source: source)
            }
        }
    }

    static func skillText(home: URL, entry: SkillEntry) -> String {
        let dir = entry.enabled ? "skills" : "skills-off"
        return (try? String(contentsOf: home.appendingPathComponent(dir).appendingPathComponent(entry.folder).appendingPathComponent("SKILL.md"), encoding: .utf8)) ?? ""
    }

    /// Turn a skill on (into `skills/`) or off (into `skills-off/`).
    static func setEnabled(home: URL, folder: String, on: Bool) throws {
        let fm = FileManager.default
        let from = home.appendingPathComponent(on ? "skills-off" : "skills").appendingPathComponent(folder)
        let toDir = home.appendingPathComponent(on ? "skills" : "skills-off")
        try fm.createDirectory(at: toDir, withIntermediateDirectories: true)
        let to = toDir.appendingPathComponent(folder)
        guard !fm.fileExists(atPath: to.path) else { throw NSError(domain: "Skills", code: 1, userInfo: [NSLocalizedDescriptionKey: "A skill named \(folder) is already there."]) }
        try fm.moveItem(at: from, to: to)
    }

    static func remove(home: URL, entry: SkillEntry) throws {
        let url = home.appendingPathComponent(entry.enabled ? "skills" : "skills-off").appendingPathComponent(entry.folder)
        try FileManager.default.trashItem(at: url, resultingItemURL: nil)
    }

    /// Copy a skill folder into `skills-off/` (a new skill starts turned off, for review), recording where it came from.
    static func add(home: URL, folder: URL, source: String) throws -> String {
        let fm = FileManager.default
        let name = folder.lastPathComponent
        for dir in ["skills", "skills-off"] where fm.fileExists(atPath: home.appendingPathComponent(dir).appendingPathComponent(name).path) {
            throw NSError(domain: "Skills", code: 2, userInfo: [NSLocalizedDescriptionKey: "There is already a skill named \(name)."])
        }
        let off = home.appendingPathComponent("skills-off")
        try fm.createDirectory(at: off, withIntermediateDirectories: true)
        let dest = off.appendingPathComponent(name)
        try fm.copyItem(at: folder, to: dest)
        try? fm.removeItem(at: dest.appendingPathComponent(".git"))
        try source.write(to: dest.appendingPathComponent(".source"), atomically: true, encoding: .utf8)
        return name
    }

    static func hooks(home: URL) -> [(event: String, hooks: Int)] {
        NousHome.hookEvents(try? Data(contentsOf: home.appendingPathComponent("hooks.json")))
    }

    /// The connectors' last calls, from the Brain's journal in its data folder (fingerprints only).
    static func lastCalls(dataDir: URL?) -> [NousHome.Call] {
        guard let dataDir, let text = try? String(contentsOf: dataDir.appendingPathComponent("mcp-journal.jsonl"), encoding: .utf8) else { return [] }
        return NousHome.lastCalls(String(text.suffix(200_000)))
    }
}

extension NousHome {
    /// Where a GitHub folder link points: the repository to clone, the branch, tag or commit (nil = the default
    /// branch), and the folder inside it. Accepts `https://github.com/o/r`, `…/tree/<ref>/<path>` and
    /// `…/blob/<ref>/<path>/SKILL.md`; anything else is nil (P-SKILLAPP-04).
    struct GitHubFolder: Equatable {
        let repo: String
        let ref: String?
        let path: String
    }

    static func gitHubFolder(_ link: String) -> GitHubFolder? {
        guard let url = URL(string: link.trimmingCharacters(in: .whitespacesAndNewlines)), url.scheme == "https",
              url.host == "github.com" || url.host == "www.github.com" else { return nil }
        var parts = url.path.split(separator: "/").map(String.init)
        guard parts.count >= 2 else { return nil }
        let owner = parts[0], repo = parts[1].hasSuffix(".git") ? String(parts[1].dropLast(4)) : parts[1]
        let okPart: (String) -> Bool = { p in !p.isEmpty && p != "." && p != ".." && p.allSatisfy { $0.isLetter || $0.isNumber || "-_.".contains($0) } }
        guard okPart(owner), okPart(repo) else { return nil }
        let base = "https://github.com/\(owner)/\(repo).git"
        if parts.count == 2 { return GitHubFolder(repo: base, ref: nil, path: "") }
        guard parts.count >= 4, parts[2] == "tree" || parts[2] == "blob" else { return nil }
        let ref = parts[3]
        parts = Array(parts.dropFirst(4))
        if parts.last == "SKILL.md" { parts.removeLast() }
        guard okPart(ref), parts.allSatisfy(okPart) else { return nil }
        return GitHubFolder(repo: base, ref: ref, path: parts.joined(separator: "/"))
    }
}
