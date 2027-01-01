import CryptoKit
import Foundation

/// Old filenames flattened path separators into underscores. Only the owner can
/// identify an old chat, since e.g. /a/b_c and /a_b/c shared the same file.
struct ChatArchive {
    let file: URL
    let legacy: URL

    init?(directory: URL, settings: AppSettings) {
        guard !settings.configPath.isEmpty else { return nil }
        let path = BrainLaunch.configFile(settings)
        let key = SHA256.hash(data: Data(path.utf8)).map { String(format: "%02x", $0) }.joined()
        let chats = directory.appendingPathComponent("chats", isDirectory: true)
        file = chats.appendingPathComponent("by-profile", isDirectory: true).appendingPathComponent(key + ".json")
        legacy = chats.appendingPathComponent(settings.configPath.replacingOccurrences(of: "/", with: "_") + ".json")
    }

    var needsChoice: Bool {
        !FileManager.default.fileExists(atPath: file.path) && FileManager.default.fileExists(atPath: legacy.path)
    }

    func load() throws -> [ChatMessage] {
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        return try JSONDecoder().decode([ChatMessage].self, from: Data(contentsOf: file))
    }

    func resolve(importing: Bool) throws {
        guard needsChoice else { return }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if importing {
            _ = try JSONDecoder().decode([ChatMessage].self, from: Data(contentsOf: legacy))
            try FileManager.default.moveItem(at: legacy, to: file)
        } else {
            try Data("[]".utf8).write(to: file, options: .withoutOverwriting)
        }
    }
}

/// P-RECALL-01. All evidence comes directly from the open transcript.
struct ChatRecall: Identifiable, Equatable {
    struct Line: Identifiable, Equatable {
        let id: UUID
        let date: Date
        let role: ChatMessage.Role
        let text: String
    }

    let id: UUID
    let lines: [Line]

    static func search(_ query: String, in messages: [ChatMessage]) -> [Self] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty, term.unicodeScalars.count <= 128 else { return [] }
        let rows = messages.filter { $0.role != .problem && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        var hits = [Self]()
        for index in rows.indices.reversed() {
            guard let match = rows[index].text.range(of: term, options: .caseInsensitive) else { continue }
            let lines = (max(0, index - 1)...min(rows.count - 1, index + 1)).map { i in
                let m = rows[i]
                let scalars = m.text.unicodeScalars
                let offset = i == index ? scalars.distance(from: scalars.startIndex, to: match.lowerBound) : 0
                let start = max(0, offset - 64)
                let excerpt = String(scalars.dropFirst(start).prefix(254))
                let text = (start > 0 ? "…" : "") + excerpt + (start + excerpt.unicodeScalars.count < scalars.count ? "…" : "")
                return Line(id: m.id, date: m.date, role: m.role, text: text)
            }
            hits.append(Self(id: rows[index].id, lines: lines))
            if hits.count == 5 { break }
        }
        return hits
    }

    func evidence(for query: String, in messages: [ChatMessage]) -> String? {
        guard Self.search(query, in: messages).contains(self) else { return nil }
        return lines.map { line in
            "[\(line.date.ISO8601Format()) · \(line.role.rawValue)] \(line.text)"
        }.joined(separator: "\n")
    }
}
