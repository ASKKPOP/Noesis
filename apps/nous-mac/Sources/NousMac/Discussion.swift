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

    func history(context: String, drafting: Bool, summary: String = "", includeWork: Bool = false) -> [(human: Bool, text: String)] {
        var guidance = "Give advice only. Do not request credentials."
        if drafting {
            guidance += """

            Help me refine the goal and audience. When ready, end with exactly these two plain lines, replacing the brackets:
            Goal: [one sentence, up to 500 characters]
            For whom: [audience, up to 200 characters]
            """
        }
        if includeWork, !summary.isEmpty { guidance += "\nWork details I chose to share:\n" + ChatContext.cut(summary, to: 3000) }
        let earlier = ChatContext.history(Array(messages.dropLast().suffix(ChatContext.historyMax - 2)))
        return [(true, ChatContext.cut(context)), (true, guidance)] + earlier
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
    var workSummary = ""
    var onProposal: ((String, String) -> Void)?
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @Environment(\.dismiss) private var dismiss
    @State private var chat = Discussion()
    @State private var question = ""
    @State private var includeWork = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("Discuss with \(app.nousName)", systemImage: "bubble.left.and.bubble.right")
                    .font(.title2.weight(.semibold))
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            if let inference = brain.runningRecord?.inference {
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
                Button("Use draft") { chat.useDraft(onProposal); dismiss() }
                    .buttonStyle(.borderedProminent).tint(coral)
                Text("You can edit the goal and audience before submitting.").font(.caption)
            }
            composer
        }
        .padding(22)
        .frame(width: 580, height: 560)
        .onAppear { focused = true }
        .onChange(of: brain.runningRecord) { _, _ in
            chat = Discussion()
            includeWork = false
        }
        .task(id: chat.pending?.id) { await answer() }
    }

    private var conversation: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if chat.messages.isEmpty {
                        Text(onProposal == nil
                             ? "Ask how something works or compare options. You decide what to change."
                             : "Tell me what you want to make. We can refine it together and draft a goal and audience.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(chat.messages) { message in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(message.role == .human ? "You" : app.nousName)
                                .font(.headline).foregroundStyle(message.role == .human ? Color.secondary : coral)
                            Text(message.text).textSelection(.enabled)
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
        let disabled = brain.runningRecord?.inference == nil || chat.waiting || text.isEmpty || tooLong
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
        if chat.begin(question) != nil { question = "" }
    }

    private func answer() async {
        guard !Task.isCancelled, let turn = chat.pending, let record = brain.runningRecord, record.inference != nil else { return }
        let api = BrainAPI(port: record.port, secret: app.secret)
        let history = chat.history(context: context, drafting: onProposal != nil, summary: workSummary, includeWork: includeWork)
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
