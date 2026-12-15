import Foundation

struct ActivityDay {
    enum Topic: String, CaseIterable {
        case all = "All", work = "Work", messages = "Messages", travel = "Travel"
        case research = "Research", chat = "Chat", other = "Other"

        // Match the Brain's own event templates. Never infer intent from the text.
        static func memory(_ text: String) -> Self {
            if text.hasPrefix("Grid roster confirmed location ") || text.hasPrefix("Walked from ") { return .travel }
            if text.contains(" wrote to me privately: \"") { return .messages }
            if text.hasPrefix("Saved public reference ") || text.hasPrefix("Public reference unavailable") { return .research }
            if ["Planned '", "Worked on '", "Completed task '", "Lesson: failed '", "Local deliverable: ",
                "Grid acknowledged "].contains(where: text.hasPrefix) { return .work }
            return .other
        }
    }

    struct Entry {
        let topic: Topic
        let date: Date
        let title: String
        let detail: String
    }

    private(set) var hours = Array(repeating: 0, count: 24)
    private(set) var entries: [Entry] = []
    private(set) var inputTokens = 0
    private(set) var outputTokens = 0

    // P-PULSE-01. Elapsed hours, even across daylight-saving changes.
    static func bucket(_ date: Date, now: Date) -> Int? {
        let age = now.timeIntervalSince(date)
        guard age >= 0, age < 86400 else { return nil }
        return 23 - Int(age / 3600)
    }

    init(now: Date, messages: [ChatMessage], memories: [JSON]) {
        for message in messages where message.role != .problem {
            guard let hour = Self.bucket(message.date, now: now) else { continue }
            let tokens = ChatContext.tokens(ChatContext.length(message.text))
            if message.role == .human {
                inputTokens += tokens
                continue
            }
            outputTokens += tokens
            let plan = message.plan?.map { "\($0.state.rawValue) · \($0.text)" } ?? []
            let actions = message.actions?.map { $0.tool + ($0.refused ? " · refused" : "") } ?? []
            let detail = (plan + actions + [message.text]).joined(separator: "\n")
            entries.append(Entry(topic: .chat, date: message.date, title: "Chat reply", detail: detail))
            hours[hour] += 1
        }

        let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        for row in memories {
            let stamp = row["created_at"].text
            guard let date = (try? fractional.parse(stamp)) ?? (try? Date.ISO8601FormatStyle().parse(stamp)),
                  let hour = Self.bucket(date, now: now) else { continue }
            let fields = [row["memory_type"].text, row["source_did"].text, row["location"].text]
            let title = fields.filter { !$0.isEmpty }.joined(separator: " · ")
            let detail = row["content"].text
            entries.append(Entry(topic: Topic.memory(detail), date: date, title: title, detail: detail))
            hours[hour] += 1
        }
        entries.sort { $0.date > $1.date }
    }
}
