import SwiftUI

/// Talk with your own Nous. The conversation stays on this machine: the Brain answers through
/// its local port. When the Nous lives in a Grid it may read and act there as itself while
/// answering (D-MIND-16); what it did shows under its reply, and the Grid's law decides each act.
struct ChatPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var draft = ""
    @FocusState private var composing: Bool
    @AppStorage("detailsPanelShown") private var panelShown = true

    var body: some View {
        HStack(spacing: 0) {
            conversation
            if panelShown {
                Divider()
                ChatInspector(draft: draft)
            }
        }
        .toolbar {
            ToolbarItem {
                Button { app.clearChat() } label: { Label("Clear Conversation", systemImage: "trash") }
                    .disabled(app.messages.isEmpty || app.waitingForReply)
                    .help("Start a fresh conversation. The Nous keeps its memories of what was said.")
            }
            ToolbarItem {
                DetailsPanelButton(shown: $panelShown)
            }
        }
        .onAppear { composing = true }
    }

    private var conversation: some View {
        VStack(spacing: 0) {
            if app.messages.isEmpty {
                VStack(spacing: 10) {
                    Text("Talk with \(app.nousName)").font(.system(size: 30, weight: .semibold))
                    Text(brain.isRunning
                         ? "What you say here stays on this Mac. \(app.nousName) answers in character and remembers what you talk about."
                         : "Start the Brain to talk. What you say here stays on this Mac.")
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 460)
                    if !brain.isRunning {
                        Button("Start the Brain") { app.startBrain() }.buttonStyle(.borderedProminent).controlSize(.large)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(40)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 18) {
                            ForEach(app.messages) { MessageRow(message: $0, nousName: app.nousName).id($0.id) }
                            if app.waitingForReply {
                                HStack(spacing: 8) {
                                    ProgressView().controlSize(.small)
                                    Text("\(app.nousName) is thinking…").foregroundStyle(.secondary)
                                }
                                .id("waiting")
                            }
                        }
                        .padding(.horizontal, 28)
                        .padding(.vertical, 20)
                        .frame(maxWidth: 760, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                    .onChange(of: app.messages.count) { _, _ in
                        withAnimation { proxy.scrollTo(app.waitingForReply ? "waiting" : app.messages.last?.id.uuidString ?? "", anchor: .bottom) }
                        if let last = app.messages.last { proxy.scrollTo(last.id, anchor: .bottom) }
                    }
                    .onAppear { if let last = app.messages.last { proxy.scrollTo(last.id, anchor: .bottom) } }
                }
            }
            composer
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField("Message \(app.nousName)", text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...6)
                .focused($composing)
                .onSubmit(send)
                .accessibilityLabel("Message")
            Button(action: send) {
                Image(systemName: "arrow.up.circle.fill").font(.system(size: 24))
            }
            .buttonStyle(.plain)
            .foregroundStyle(canSend ? coral : Color.secondary.opacity(0.4))
            .disabled(!canSend)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.secondary.opacity(0.25)))
        .frame(maxWidth: 760)
        .padding(.horizontal, 28)
        .padding(.bottom, 20)
        .padding(.top, 8)
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !app.waitingForReply
    }

    private func send() {
        guard canSend else { return }
        app.send(draft)
        draft = ""
    }
}

private struct MessageRow: View {
    let message: ChatMessage
    let nousName: String

    var body: some View {
        switch message.role {
        case .human:
            HStack {
                Spacer(minLength: 80)
                Text(message.text)
                    .textSelection(.enabled)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(Color.secondary.opacity(0.16), in: RoundedRectangle(cornerRadius: 14))
            }
        case .nous:
            VStack(alignment: .leading, spacing: 4) {
                Text(nousName).font(.caption.weight(.semibold)).foregroundStyle(coral)
                if let actions = message.actions, !actions.isEmpty {
                    ActionsLine(actions: actions)
                }
                Text(message.text).font(.system(.body)).lineSpacing(3).textSelection(.enabled)
            }
        case .problem:
            Label(message.text, systemImage: "exclamationmark.triangle")
                .font(.callout)
                .foregroundStyle(coral)
                .textSelection(.enabled)
        }
    }
}

/// "Ran 3 tools ›", folded; opened, one line per tool, a refused one in coral. Like the work
/// lines Claude Code shows (owner, 2026-12-03).
private struct ActionsLine: View {
    let actions: [ChatAction]
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(ChatActions.summary(actions))
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).rotationEffect(.degrees(open ? 90 : 0))
                }
                .font(.callout)
                .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ChatActions.summary(actions))
            .accessibilityHint(open ? "Hide the tools" : "Show the tools")
            if open {
                ForEach(Array(actions.enumerated()), id: \.offset) { _, a in
                    HStack(spacing: 6) {
                        Image(systemName: ChatActions.symbol(a)).frame(width: 14)
                        Text(ChatActions.line(a))
                    }
                    .font(.caption)
                    .foregroundStyle(a.refused ? coral : Color.secondary)
                }
                .padding(.leading, 4)
            }
        }
    }
}
