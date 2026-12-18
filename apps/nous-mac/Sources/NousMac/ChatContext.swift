import Foundation

/// What one Chat reply is built from, as the Brain builds it (P-CHATCTX-01..03).
///
/// The bundled Rust Brain’s plain chat sends the model two texts:
/// the Nous's system prompt (who it is, its mood, its goals) and a request holding the
/// conversation so far plus your new message. This mirrors that wording so the Chat panel can
/// show what each reply carries. Characters are counted as Python counts them (Unicode scalars);
/// tokens are only an estimate (about 4 characters each) — the model's own tokenizer decides.
enum ChatContext {
    /// Earlier messages the Brain shows the model (`CHAT_HISTORY_MAX`).
    static let historyMax = 20
    /// Longest message the Brain accepts, in characters (`CHAT_TEXT_MAX`).
    static let textMax = 4000
    /// The longest reply the Brain asks for, in tokens.
    static let replyMaxTokens = 1024

    /// The conversation the app sends with a new message: the newest `historyMax` messages that
    /// are part of the conversation (problems are not), oldest first, each within `textMax`.
    static func history(_ messages: [ChatMessage]) -> [(human: Bool, text: String)] {
        messages.filter { $0.role != .problem }.suffix(historyMax)
            .map { (human: $0.role == .human, text: historyText($0)) }
    }

    /// Keep the discussion context available when the next human turn is only a chosen label.
    private static func historyText(_ message: ChatMessage) -> String {
        guard length(message.text) > textMax else { return message.text }
        guard message.role == .nous else { return cut(message.text) }
        let reply = ChatVisual.parse(message.text)
        guard case let .discussion(title, question, choices) = reply.visual else { return cut(message.text) }
        let suffix = "\n\n\(title)\nDiscussion question: \(question)\nChoices:\n"
            + choices.map { "- \($0)" }.joined(separator: "\n")
        return cut(reply.prose, to: textMax - length(suffix)) + suffix
    }

    /// `text` cut to a scalar limit as Python counts it, defaulting to `textMax`.
    static func cut(_ text: String, to limit: Int = textMax) -> String {
        let scalars = text.unicodeScalars
        guard scalars.count > limit else { return text }
        var s = String.UnicodeScalarView()
        s.append(contentsOf: scalars.prefix(limit))
        return String(s)
    }

    /// Characters as Python's `len` counts them.
    static func length(_ text: String) -> Int { text.unicodeScalars.count }

    /// Estimated tokens for `chars` characters: about 4 characters each, rounded up.
    static func tokens(_ chars: Int) -> Int { chars <= 0 ? 0 : (chars + 3) / 4 }

    static let requestHead = "Your human is talking with you privately, on their own machine. The conversation so far:\n\n"
    static let replyStyle = "Lead with the answer. Use one or two sentences per paragraph and put a blank line between paragraphs. State each point once. Use lists for explanatory points or steps that belong together. For explanations, tradeoffs, or multi-part questions, give enough detail to cover the reasoning, relevant evidence, and all requested parts. Summarize tool results in plain language and include exact fields when they matter. Wrap exact identifiers, paths, and status codes in backticks."
    static let visualReplyNote = """
    If the human explicitly asks for a visual, start with an explanation. Use short Markdown headings, emphasis, or lists when useful.
    When including a visual or discussion card, append one final block with ```nous-visual and ``` on their own lines and one JSON object between them. Put nothing after the closing fence.
    For a process or diagram, use {"kind":"flow","title":"Review","steps":["Complaint","Review","Decision"]} with 2 to 8 steps in order.
    For a Grid parcel location or request to show one, use {"kind":"parcel","title":"B-01-d1","ring":2,"sector":0,"level":0,"details":["Genesis Business","Open venue"]}.
    Ring and level are integers from 0 to 99. Sector is a number in degrees, at least 0 and less than 360. Details are 0 to 6 labels.
    A parcel map is a schematic. Read civic_parcel when available and draw only coordinates confirmed by the Grid. If you cannot verify the location, explain in prose.
    Always use an interactive discussion card whenever you ask the human to choose between answers, options, topics, or next steps, including casual conversations and follow-up questions, even if the human did not request a card. Discuss one decision at a time. Explain any tradeoffs in prose. Place the selectable answers in the card, using {"kind":"discussion","title":"Workshop access","question":"How should access work?","choices":["Keep it open","Make it invite-only","Compare the tradeoffs"]}.
    The question is plain text, 1 to 400 UTF-8 bytes. Offer 2 to 4 distinct choices. Trim each choice and avoid choices beginning with __. Continue from their chosen label as their next message.
    Treat the discussion as planning until the human asks you to act. Keep using ask_owner for settings and other tool confirmations when offered.
    Use plain text for card titles, labels, and choices, 1 to 120 UTF-8 bytes each. For an ordinary reply without a choice or a requested visual, use prose only.
    """
    static func requestTail(_ name: String) -> String {
        "\n\nReply to their last message in character as \(name). \(replyStyle)\n\n\(visualReplyNote)"
    }
    static func line(human: Bool, text: String, name: String) -> String {
        "\(human ? "Your human" : name): \(text)"
    }

    /// The request text the Brain sends the model for `text` after `history`.
    static func request(name: String, history: [(human: Bool, text: String)], text: String) -> String {
        let lines = history.map { line(human: $0.human, text: $0.text, name: name) } + [line(human: true, text: text, name: name)]
        return requestHead + lines.joined(separator: "\n") + requestTail(name)
    }

    static let moodHeading = "## Current Emotional State\n"
    static let goalsHeading = "## Your Goals\n"

    /// `prompt` with its mood section's text replaced by `mood` (the running Brain's mood).
    static func withMood(_ prompt: String, mood: String) -> String {
        guard let head = prompt.range(of: "\n\n" + moodHeading) else { return prompt }
        let rest = prompt[head.upperBound...]
        let end = rest.range(of: "\n\n## ")?.lowerBound ?? rest.endIndex
        return String(prompt[..<head.upperBound]) + mood + String(prompt[end...])
    }

    /// `prompt` (the Rust core's system prompt, which shows the Nous its body) as Chat sends it:
    /// the Brain's `local_chat` gives the model no body state, so its "Your body (Bios)" section
    /// and the time lines of the context section are left out.
    static func asLocalChat(_ prompt: String) -> String {
        let timeLines = ["- ticks since your birth:", "- subjective time sense:"]
        var parts = prompt.components(separatedBy: "\n\n## ")
        guard let head = parts.first else { return prompt }
        parts = [head] + parts.dropFirst().compactMap { section in
            if section.hasPrefix("Your body (Bios)\n") || section == "Your body (Bios)" { return nil }
            guard section.hasPrefix("Current Context\n") else { return section }
            return section.components(separatedBy: "\n").filter { line in !timeLines.contains { line.hasPrefix($0) } }
                .joined(separator: "\n")
        }
        return parts.joined(separator: "\n\n## ")
    }

    /// One part of what a reply carries.
    struct Part: Identifiable, Equatable {
        enum Kind: String, CaseIterable { case character, mood, goals, instructions, conversation, message }
        let kind: Kind
        let chars: Int
        var id: Kind { kind }
        var tokens: Int { ChatContext.tokens(chars) }
        var title: String {
            switch kind {
            case .character: return "Character"
            case .mood: return "Mood"
            case .goals: return "Goals"
            case .instructions: return "Instructions"
            case .conversation: return "Conversation"
            case .message: return "Your message"
            }
        }
    }

    /// The parts of the next reply: `systemPrompt` split into character / mood / goals, and
    /// the request split into instructions / conversation / your message. Their characters add
    /// up to exactly the characters the model is sent.
    static func parts(systemPrompt: String, name: String, messages: [ChatMessage], draft: String) -> [Part] {
        let sections = systemPrompt.components(separatedBy: "\n\n## ")
        let moodChars = sections.dropFirst().first { $0.hasPrefix("Current Emotional State\n") }.map { length("\n\n## " + $0) } ?? 0
        let goalsChars = sections.dropFirst().first { $0.hasPrefix("Your Goals\n") }.map { length("\n\n## " + $0) } ?? 0
        let hist = history(messages)
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let conversation = hist.map { length(line(human: $0.human, text: $0.text, name: name)) + 1 }.reduce(0, +)
        let message = length(line(human: true, text: text, name: name))
        let instructions = length(requestHead) + length(requestTail(name))
        return [
            Part(kind: .character, chars: length(systemPrompt) - moodChars - goalsChars),
            Part(kind: .mood, chars: moodChars),
            Part(kind: .goals, chars: goalsChars),
            Part(kind: .instructions, chars: instructions),
            Part(kind: .conversation, chars: conversation),
            Part(kind: .message, chars: message),
        ]
    }
}
