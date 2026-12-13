import SwiftUI

struct WikiDraft: Codable, Equatable {
    let title: String
    let content: String
}

enum DiscussionAction: Equatable {
    case pages([WikiDraft])
    case open(Pane)
    case appearance(Appearance)
    case font(FontChoice)
    case size(TextSize)
    case panel(Bool)
    case section(GridSection)
    case search(String)
    case draft(String)
    case model(String)
    case skill(String)
    case goal(String)
    case definition([String])
    case plan([PlanDraft])

    var preview: String {
        switch self {
        case .pages(let pages):
            return "Create \(pages.count) Personal Wiki page(s) without replacing existing pages\n\n" +
                pages.map { "\($0.title)\n\($0.content)" }.joined(separator: "\n\n")
        case .open(let pane): return "Open \(pane.title)"
        case .appearance(let value): return "App appearance → \(value.label)"
        case .font(let value): return "App font → \(value.label)"
        case .size(let value): return "App text size → \(value.label)"
        case .panel(let show): return show ? "Show details panel" : "Hide details panel"
        case .section(let section): return "Open Genesis → \(section.title)"
        case .search(let text): return "Search this page for “\(text)”"
        case .draft(let text): return "Append to the unsent draft\n\(text)"
        case .model(let text): return "Select installed local model → \(text). Restart the Brain to use it."
        case .skill(let text): return "Show installed skill → \(text)"
        case .goal(let text): return "Add a short-term goal to the configuration draft\n\(text)"
        case .definition(let fields): return "Replace Work definition draft\n" + zip(["For what", "How", "Which", "Checks"], fields).map { "\($0): \($1)" }.joined(separator: "\n")
        case .plan(let rows): return "Replace Work plan draft\n" + rows.map { "\($0.todo) · tick \($0.dueBy)" }.joined(separator: "\n")
        }
    }
}

extension DiscussionTopic {
    var instructions: String {
        var examples = [
            #"{"pages":[{"title":"Home","content":"See [[Inbox]]"},{"title":"Inbox","content":"First note"}]} (create 1–10 new Personal Wiki pages, title ≤100, content ≤4000 characters each)"#,
            #"{"appearance":"dark"} (system/light/dark)"#,
            #"{"font":"rounded"} (system/serif/rounded/monospaced)"#,
            #"{"size":"large"} (small/standard/large/extraLarge)"#
        ]
        if case .pane = self {
            examples.append(#"{"open":"wiki"} (open a pane: "# + Pane.allCases.map(\.rawValue).joined(separator: ", ") + ")")
        }
        switch self {
        case .pane(.chat), .pane(.support): examples.append(#"{"draft":"message"} (append without sending)"#)
        case .pane(.localAI): examples.append(#"{"model":"installed model name"} (select only, no restart)"#)
        case .pane(.skills): examples.append(#"{"skill":"installed skill name"} (select only)"#)
        case .pane(.config): examples.append(#"{"goal":"short-term goal"} (add to form for review)"#)
        case .pane(.map), .pane(.dashboard): examples.append(#"{"panel":"show"} (show/hide details)"#)
        case .pane(.gridExplorer): examples.append(#"{"section":"library"} (genesis/civic-map/polis/marketplace/library/projects)"#)
        case .pane(.memory), .pane(.wiki), .pane(.faq), .pane(.glossary), .pane(.helpCenter), .settings:
            examples.append(#"{"search":"words"} (filter this screen)"#)
        case .pane(.works):
            examples.append(#"{"definition":["purpose","method","tools","checks"]} or {"plan":[{"todo":"step","tick":10}]} (existing Work drafts only)"#)
        default: break
        }
        return """
        Discuss normally. When asked to do or apply something, including a follow-up like “do it”, prepare the actual change. The app shows it for the user to Apply. Never claim it ran. If unsupported, explain the limit. Never request credentials. For a supported change only, end with one JSON object in a final fenced block starting with ```nous-apply and ending with ``` on separate lines. Choose exactly one supported format and replace the examples:
        """ + "\n" + examples.joined(separator: "\n")
    }

    func parse(_ reply: String) -> (prose: String, action: DiscussionAction)? {
        let parts = reply.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "```nous-apply\n")
        guard parts.count == 2, parts[0].isEmpty || parts[0].hasSuffix("\n"),
              parts[1].hasSuffix("\n```"), let action = decode(Data(parts[1].dropLast(4).utf8)) else { return nil }
        return (parts[0].trimmingCharacters(in: .whitespacesAndNewlines), action)
    }

    private func decode(_ data: Data) -> DiscussionAction? {
        guard let object = try? JSONDecoder().decode(JSON.self, from: data),
              object.fields.count == 1, let (key, field) = object.fields.first else { return nil }
        func valid(_ text: String, _ max: Int) -> Bool {
            !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.unicodeScalars.count <= max
        }
        if key == "pages" {
            guard (1...10).contains(field.items.count) else { return nil }
            var pages = [WikiDraft]()
            var titles = Set<String>()
            for page in field.items {
                guard page.fields.count == 2, case .string(let title) = page["title"],
                      case .string(let content) = page["content"], valid(title, 100), valid(content, 4000), !content.contains("\0"),
                      title == title.trimmingCharacters(in: .whitespacesAndNewlines),
                      title.rangeOfCharacter(from: .controlCharacters) == nil, titles.insert(title).inserted else { return nil }
                pages.append(WikiDraft(title: title, content: content))
            }
            return .pages(pages)
        }
        if self == .pane(.works), key == "definition" {
            let fields = field.items.compactMap { if case .string(let s) = $0 { return s }; return nil }
            guard field.items.count == 4, fields.count == 4, fields.allSatisfy({ valid($0, 2000) }) else { return nil }
            return .definition(fields)
        }
        if self == .pane(.works), key == "plan", (1...30).contains(field.items.count) {
            var rows = [PlanDraft]()
            for step in field.items {
                guard step.fields.count == 2, case .string(let todo) = step["todo"], valid(todo, 500),
                      case .number(let n) = step["tick"], let tick = Int(exactly: n), tick >= 0 else { return nil }
                rows.append(PlanDraft(todo: todo, dueBy: String(tick)))
            }
            return .plan(rows)
        }
        guard case .string(let value) = field, valid(value, 4000) else { return nil }
        switch (self, key) {
        case (_, "appearance"): return Appearance(rawValue: value).map(DiscussionAction.appearance)
        case (_, "font"): return FontChoice(rawValue: value).map(DiscussionAction.font)
        case (_, "size"): return TextSize(rawValue: value).map(DiscussionAction.size)
        case (.pane, "open"): return Pane(rawValue: value).map(DiscussionAction.open)
        case (.pane(.dashboard), "panel"), (.pane(.map), "panel"):
            return ["show", "hide"].contains(value) ? .panel(value == "show") : nil
        case (.pane(.gridExplorer), "section"): return GridSection(rawValue: value).map(DiscussionAction.section)
        case (.pane(.localAI), "model"): return valid(value, 200) ? .model(value) : nil
        case (.pane(.skills), "skill"): return valid(value, 200) ? .skill(value) : nil
        case (.pane(.config), "goal"): return valid(value, 500) ? .goal(value) : nil
        case (.pane(.chat), "draft"), (.pane(.support), "draft"): return .draft(value)
        case (.settings, "search"), (.pane(.helpCenter), "search"), (.pane(.faq), "search"),
             (.pane(.glossary), "search"), (.pane(.memory), "search"), (.pane(.wiki), "search"):
            return valid(value, 200) ? .search(value) : nil
        default: return nil
        }
    }
}

// A mounted form can accept an edit synchronously. Never queue it for another screen.
final class DiscussionEdit {
    let topic: DiscussionTopic
    let action: DiscussionAction
    var accepted = false
    init(_ topic: DiscussionTopic, _ action: DiscussionAction) {
        self.topic = topic
        self.action = action
    }
}

private struct DiscussionReceiver: ViewModifier {
    @EnvironmentObject var app: AppModel
    let topic: DiscussionTopic
    let apply: (DiscussionAction) -> Bool

    func body(content: Content) -> some View {
        content.onReceive(app.discussionEdits) { edit in
            if edit.topic == topic && !edit.accepted { edit.accepted = apply(edit.action) }
        }
    }
}

extension View {
    func discussionEdit(_ topic: DiscussionTopic, apply: @escaping (DiscussionAction) -> Bool) -> some View {
        modifier(DiscussionReceiver(topic: topic, apply: apply))
    }

    func discussionSearch(_ topic: DiscussionTopic, _ query: Binding<String>) -> some View {
        discussionEdit(topic) {
            guard case .search(let text) = $0 else { return false }
            query.wrappedValue = text
            return true
        }
    }
}
