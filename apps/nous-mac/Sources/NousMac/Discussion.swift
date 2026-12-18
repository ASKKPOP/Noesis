import SwiftUI

/// P-DISCUSS-02. Each sheet owns its turns. Only the current question can add a reply.
struct Discussion {
    private(set) var messages: [ChatMessage] = []
    private(set) var problem: String?
    var pending: ChatMessage? { messages.last?.role == .human ? messages.last : nil }
    var waiting: Bool { pending != nil }

    mutating func begin(_ question: String) -> UUID? {
        let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !waiting, !text.isEmpty, ChatContext.length(text) <= ChatContext.textMax else { return nil }
        problem = nil
        let message = ChatMessage(role: .human, text: text)
        messages.append(message)
        return message.id
    }

    func history(context: String, drafting: Bool, summary: String = "", includeWork: Bool = false, topic: DiscussionTopic = .pane(.works)) -> [(human: Bool, text: String)] {
        var guidance = topic.instructions
        if drafting {
            guidance += """

            For a new Work use these lines instead of JSON. Help me refine the goal and audience. When ready, end with exactly these two plain lines, replacing the brackets:
            Goal: [one sentence, up to 500 characters]
            For whom: [audience, up to 200 characters]
            """
        }
        if includeWork, !summary.isEmpty { guidance += "\nWork details I chose to share:\n" + ChatContext.cut(summary, to: 3000) }
        let earlier = ChatContext.history(Array(messages.dropLast().suffix(ChatContext.historyMax - 2)))
        return [(true, ChatContext.cut(context)), (true, ChatContext.cut(guidance))] + earlier
    }

    mutating func finish(_ id: UUID, _ result: Result<String, Error>) {
        guard id == pending?.id else { return }
        switch result {
        case .success(let text) where !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty:
            messages.append(ChatMessage(role: .nous, text: text))
            return
        case .success: problem = "The Brain returned an empty reply. Try again."
        case .failure(let error): problem = error.localizedDescription
        }
        messages.removeLast()
    }

    // P-DISCAPPLY-01. Never use a model reply as permission.
    private var consumed: UUID?

    func offer(_ topic: DiscussionTopic) -> (id: UUID, action: DiscussionAction)? {
        guard problem == nil, let reply = messages.last, reply.role == .nous,
              reply.id != consumed, let parsed = topic.parse(reply.text) else { return nil }
        return (reply.id, parsed.action)
    }

    mutating func consume(_ id: UUID, topic: DiscussionTopic) -> DiscussionAction? {
        guard let current = offer(topic), current.id == id else { return nil }
        consumed = id
        return current.action
    }

    var proposal: (goal: String, audience: String)? {
        guard problem == nil, let reply = messages.last, reply.role == .nous else { return nil }
        let lines = reply.text.split(whereSeparator: \.isNewline).suffix(2)
        func field(_ line: Substring?, prefix: String, limit: Int) -> String? {
            guard let line, line.hasPrefix(prefix) else { return nil }
            let value = line.dropFirst(prefix.count).trimmingCharacters(in: .whitespacesAndNewlines)
            return (1...limit).contains(value.utf16.count) ? value : nil
        }
        guard let goal = field(lines.first, prefix: "Goal:", limit: 500),
              let audience = field(lines.last, prefix: "For whom:", limit: 200) else { return nil }
        return (goal, audience)
    }

    func useDraft(_ apply: (String, String) -> Void) {
        if let proposal { apply(proposal.goal, proposal.audience) }
    }
}

struct DiscussionView: View {
    let context: String
    var topic: DiscussionTopic = .pane(.works)
    var workSummary = ""
    var onProposal: ((String, String) -> Void)?
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @Environment(\.dismiss) private var dismiss
    @State private var chat = Discussion()
    @State private var question = ""
    @State private var includeWork = false
    @State private var applying = false
    @State private var result: String?
    @AppStorage("detailsPanelShown") private var panelShown = true
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("Discuss with \(app.nousName)", systemImage: "bubble.left.and.bubble.right")
                    .font(.title2.weight(.semibold))
                Spacer()
                Button("Done") { dismiss() }.disabled(applying).keyboardShortcut(.cancelAction)
            }
            if app.localModelSettingsPending {
                Label(app.chatInferenceProblem, systemImage: "cpu").foregroundStyle(coral)
            } else if let inference = brain.runningRecord?.inference {
                Text("\(inference.provider.label) receives this conversation and screen guidance. Don’t share secrets. Closing clears this chat from the app.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            } else {
                Label("Start or restart the Brain to confirm its model before sending.", systemImage: "cpu")
                    .foregroundStyle(coral)
            }
            if !workSummary.isEmpty {
                DisclosureGroup {
                    ScrollView { Text(ChatContext.cut(workSummary, to: 3000)).textSelection(.enabled) }
                        .frame(maxHeight: 72)
                } label: {
                    Toggle("Include goal and audience", isOn: $includeWork).disabled(!chat.messages.isEmpty)
                }
            }
            Divider()
            conversation
            if let problem = chat.problem {
                Text(problem).foregroundStyle(coral).textSelection(.enabled)
            }
            if let onProposal, chat.proposal != nil {
                Button("Apply to Work draft") { chat.useDraft(onProposal); dismiss() }
                    .buttonStyle(.borderedProminent).tint(coral)
                Text("You can edit the goal and audience before submitting.").font(.caption)
            }
            if let offer = chat.offer(topic) {
                Button("Apply") { apply(offer.id) }
                    .buttonStyle(.borderedProminent).tint(coral)
                    .disabled(applying || brain.runningRecord == nil)
            }
            if !chat.waiting, chat.problem == nil, let reply = chat.messages.last,
               topic.parse(reply.text) == nil, chat.proposal == nil {
                Button("Prepare change for review") {
                    question = "Prepare the change we discussed for me to review and apply. If it is unclear, ask what to change."
                    send()
                }
                .disabled(!question.isEmpty || !app.chatInferenceReady)
            }
            if applying { ProgressView("Creating pages…") }
            if let result { Text(result).foregroundStyle(.secondary).lineLimit(3).textSelection(.enabled) }
            composer
        }
        .padding(22)
        .discussionWindowSize()
        .interactiveDismissDisabled(applying)
        .onAppear { focused = true }
        .onChange(of: brain.runningRecord) { _, _ in
            chat = Discussion()
            includeWork = false
            result = nil
            question = ""
        }
        .task(id: chat.pending?.id) { await answer() }
    }

    private var conversation: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if chat.messages.isEmpty {
                        Text(onProposal == nil
                             ? "Ask a question or request a change. Review the proposal, then choose Apply. You can also ask to save notes as Personal Wiki pages."
                             : "Tell me what you want to make. We can refine it together and draft a goal and audience.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(chat.messages) { message in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(message.role == .human ? "You" : app.nousName)
                                .font(.headline).foregroundStyle(message.role == .human ? Color.secondary : coral)
                            if message.role == .nous, let parsed = topic.parse(message.text) {
                                if !parsed.prose.isEmpty { Text(parsed.prose).textSelection(.enabled) }
                                Text(parsed.action.preview).textSelection(.enabled)
                                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
                            } else {
                                Text(message.text).textSelection(.enabled)
                            }
                        }
                    }
                    if chat.waiting { ProgressView("Thinking…").controlSize(.small) }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .onChange(of: chat.messages.last?.id) { _, _ in scroll.scrollTo("end") }
        }
    }

    private var composer: some View {
        let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
        let tooLong = ChatContext.length(text) > ChatContext.textMax
        let disabled = applying || !app.chatInferenceReady || chat.waiting || text.isEmpty || tooLong
        return VStack(alignment: .leading) {
            if tooLong { Text("Limit your message to 4,000 characters.").foregroundStyle(coral) }
            HStack(alignment: .bottom) {
                TextField("Ask \(app.nousName)…", text: $question, axis: .vertical)
                    .lineLimit(1...5).focused($focused).disabled(chat.waiting)
                    .onSubmit { if !disabled { send() } }
                Button("Send", action: send).buttonStyle(.borderedProminent).tint(coral).disabled(disabled)
            }
            .controlSize(.large)
        }
    }

    private func send() {
        guard app.chatInferenceReady else { return }
        if chat.begin(question) != nil { question = ""; result = nil }
    }

    private func apply(_ id: UUID) {
        guard !applying, let record = brain.runningRecord,
              let action = chat.consume(id, topic: topic) else { return }
        switch action {
        case .pages(let pages):
            applying = true
            let api = BrainAPI(port: record.port, secret: app.secret)
            Task {
                defer { applying = false }
                do {
                    try await api.createWikiPages(pages)
                    if brain.runningRecord == record { result = "Created \(pages.count) page(s) in Personal Wiki." }
                } catch {
                    if brain.runningRecord == record { result = error.localizedDescription }
                }
            }
            return
        case .open(let pane):
            dismiss()
            app.detail = nil
            app.pane = pane
            return
        case .appearance(let value): app.settings.appearance = value
        case .size(let value): app.settings.textSize = value
        case .font(let value): app.settings.fontDesign = value
        case .panel(let value): panelShown = value
        default:
            let edit = DiscussionEdit(topic, action)
            app.discussionEdits.send(edit)
            guard edit.accepted else {
                result = "This form is unavailable or has changed. Reopen it and request a new proposal."
                return
            }
            dismiss()
            return
        }
        result = "Applied."
    }

    private func answer() async {
        guard !Task.isCancelled, let turn = chat.pending else { return }
        guard app.chatInferenceReady, let record = brain.runningRecord else {
            chat.finish(turn.id, .failure(BrainAPIError(message: app.chatInferenceProblem)))
            question = turn.text
            return
        }
        let api = BrainAPI(port: record.port, secret: app.secret)
        let history = chat.history(context: context, drafting: onProposal != nil, summary: workSummary, includeWork: includeWork, topic: topic)
        do {
            let reply = try await api.discuss(turn.text, history: history)
            chat.finish(turn.id, .success(reply))
        } catch {
            chat.finish(turn.id, .failure(error))
        }
        guard !Task.isCancelled else { return }
        if chat.problem != nil { question = turn.text }
        focused = true
    }
}
