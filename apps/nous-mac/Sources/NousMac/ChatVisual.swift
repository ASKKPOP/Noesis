import Foundation

enum ChatVisual: Equatable, Decodable {
    case flow(title: String, steps: [String])
    case parcel(title: String, ring: Int, sector: Double, level: Int, details: [String])
    case discussion(title: String, question: String, choices: [String])

    var discussionChoices: [String]? {
        guard case let .discussion(_, _, choices) = self else { return nil }
        return choices
    }

    /// P-CHATDISCUSS-02: Resolve a click against the current conversation before sending it.
    static func selectedAnswer(_ choice: String, from message: UUID, latest: UUID?, waiting: Bool, offered: [String]) -> String? {
        guard !waiting, message == latest else { return nil }
        return offered.first { $0.utf8.elementsEqual(choice.utf8) }
    }

    /// P-CHATVIZ-01, P-CHATVIZ-02: interpret one terminal diagram outside Markdown code fences.
    static func parse(_ reply: String) -> (prose: String, visual: ChatVisual?) {
        guard reply.contains("```nous-visual") else { return (reply, nil) }
        var ordinaryFence: (marker: Character, width: Int)?
        var opener: Substring?

        for line in reply.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            if let opener {
                guard line.hasPrefix("```"), line.dropFirst(3).allSatisfy(\.isWhitespace) else { continue }
                let start = reply.index(after: opener.endIndex)
                let end = reply.index(before: line.startIndex)
                guard start <= end, reply[line.endIndex...].allSatisfy(\.isWhitespace) else { break }
                let payload = reply[start..<end].utf8
                guard payload.prefix(8_193).count <= 8_192,
                      let visual = try? JSONDecoder().decode(ChatVisual.self, from: Data(payload)) else { break }

                var separator = opener.startIndex
                while separator > reply.startIndex {
                    let previous = reply.index(before: separator)
                    guard reply[previous].isNewline else { break }
                    separator = previous
                }
                return (String(reply[..<separator]), visual)
            }

            let content = line.drop(while: { $0 == " " })
            guard line.distance(from: line.startIndex, to: content.startIndex) <= 3,
                  let marker = content.first, marker == "`" || marker == "~" else { continue }
            let width = content.prefix(while: { $0 == marker }).count
            guard width >= 3 else { continue }
            let info = content.dropFirst(width)
            if let fence = ordinaryFence {
                if marker == fence.marker, width >= fence.width, info.allSatisfy(\.isWhitespace) {
                    ordinaryFence = nil
                }
            } else if line == "```nous-visual" {
                opener = line
            } else if marker != "`" || !info.contains("`") {
                ordinaryFence = (marker, width)
            }
        }
        return (reply, nil)
    }

    private enum Kind: String, Decodable { case flow, parcel, discussion }
    private enum Key: String, CodingKey { case kind, title, steps, ring, sector, level, details, question, choices }

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: Key.self)
        let kind = try fields.decode(Kind.self, forKey: .kind)
        let title = try fields.decode(String.self, forKey: .title)
        guard Self.validLabel(title) else {
            throw DecodingError.dataCorruptedError(forKey: .title, in: fields, debugDescription: "Invalid diagram title")
        }
        switch kind {
        case .flow:
            let steps = try fields.decode([String].self, forKey: .steps)
            guard (2...8).contains(steps.count), steps.allSatisfy(Self.validLabel) else {
                throw DecodingError.dataCorruptedError(forKey: .steps, in: fields, debugDescription: "Invalid flow steps")
            }
            self = .flow(title: title, steps: steps)
        case .parcel:
            let ring = try fields.decode(Int.self, forKey: .ring)
            let sector = try fields.decode(Double.self, forKey: .sector)
            let level = try fields.decode(Int.self, forKey: .level)
            let details = try fields.decode([String].self, forKey: .details)
            guard (0...99).contains(ring), (0..<360).contains(sector), (0...99).contains(level),
                  details.count <= 6, details.allSatisfy(Self.validLabel) else {
                throw DecodingError.dataCorruptedError(forKey: .details, in: fields, debugDescription: "Invalid parcel data")
            }
            self = .parcel(title: title, ring: ring, sector: sector, level: level, details: details)
        case .discussion:
            let question = try fields.decode(String.self, forKey: .question)
            let choices = try fields.decode([String].self, forKey: .choices)
            guard question.utf8.count <= 400, question.contains(where: { !$0.isWhitespace }),
                  (2...4).contains(choices.count), Set(choices).count == choices.count,
                  choices.allSatisfy(Self.validChoice) else {
                throw DecodingError.dataCorruptedError(forKey: .choices, in: fields, debugDescription: "Invalid discussion")
            }
            self = .discussion(title: title, question: question, choices: choices)
        }
    }

    private static func validLabel(_ label: String) -> Bool {
        label.utf8.count <= 120 && label.contains { !$0.isWhitespace }
    }

    private static func validChoice(_ choice: String) -> Bool {
        validLabel(choice) && !choice.hasPrefix("__") && choice == choice.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
