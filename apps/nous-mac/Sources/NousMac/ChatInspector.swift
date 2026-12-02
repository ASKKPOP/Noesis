import SwiftUI

/// The panel beside Chat: where the Nous runs, what it thinks with, what each reply carries,
/// what it keeps, and what it is connected to. Reads only this Mac: the running Brain's local
/// routes, the Rust core's reading of the configuration, and this app's settings.
struct ChatInspector: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var viewer: ViewerModel
    /// The message being typed: it is part of the next reply.
    let draft: String

    @StateObject private var state = LiveData()
    @StateObject private var memory = LiveData()
    @StateObject private var wiki = LiveData()
    @State private var models: [LocalModels.Model]?
    @State private var hasClaudeKey = false

    private static let colors: [ChatContext.Part.Kind: Color] = [
        .character: .blue, .mood: coral, .goals: .green,
        .instructions: .gray, .conversation: .purple, .message: .teal,
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                environment
                Divider()
                modelSection
                Divider()
                context
                Divider()
                kept
                Divider()
                connections
            }
            .padding(18)
        }
        .frame(width: 300)
        .background(Color(nsColor: .windowBackgroundColor))
        .task(id: brain.isRunning) {
            guard brain.isRunning else { state.clear(); memory.clear(); wiki.clear(); return }
            async let a: Void = state.poll("/local/state", every: 3) { app.api }
            async let b: Void = memory.poll("/local/memory/recent?limit=1", every: 5) { app.api }
            async let c: Void = wiki.poll("/local/wiki/pages", every: 10) { app.api }
            _ = await (a, b, c)
        }
        .task(id: app.settings.ollamaHost) { models = try? await LocalModels.installed(host: app.settings.ollamaHost) }
        .task(id: app.settings.brainProvider) { hasClaudeKey = AnthropicKey.read() != nil }
    }

    // MARK: Sections

    private var environment: some View {
        InspectorSection("Environment") {
            Row(symbol: "laptopcomputer", title: "This Mac", detail: brain.isRunning ? "127.0.0.1:\(app.settings.httpPort)" : "Brain stopped",
                dot: brain.isRunning ? .green : .secondary)
            Row(symbol: "brain", title: "Brain", detail: app.settings.managedBrainVersion.isEmpty ? "your folder" : app.settings.managedBrainVersion)
            Row(symbol: "person.text.rectangle", title: NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) ?? "—", detail: "")
            Row(symbol: "globe", title: "Grid", detail: app.settings.joinGrid ? host(app.settings.gridURL) : "not joined",
                dot: app.settings.joinGrid ? .green : .secondary)
        }
    }

    private var modelSection: some View {
        InspectorSection("Model") {
            if app.settings.brainProvider == .claude {
                let label = ClaudeModel.all.first { $0.id == app.settings.claudeModel }?.label ?? app.settings.claudeModel
                Row(symbol: "sparkles", title: "Claude · \(label)", detail: hasClaudeKey ? "your key" : "no key",
                    dot: hasClaudeKey ? .green : coral)
                Text("Each reply goes to Anthropic with your key.").font(.caption).foregroundStyle(.secondary)
            } else {
                let model = app.settings.model.isEmpty ? "qwen3:4b" : app.settings.model
                let installed = models?.contains { $0.name == model } ?? false
                Row(symbol: "cpu", title: model, detail: installed ? "on this Mac" : "not installed", dot: installed ? .green : coral)
                Text("Replies are made on this Mac by Ollama.").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var parts: [ChatContext.Part] {
        var prompt = ChatContext.asLocalChat(viewer.view?.systemPrompt ?? "")
        let mood = state.value?["emotions"].text ?? ""
        if brain.isRunning, !mood.isEmpty { prompt = ChatContext.withMood(prompt, mood: mood) }
        return ChatContext.parts(systemPrompt: prompt, name: app.nousName, messages: app.messages, draft: draft)
    }

    private var context: some View {
        let parts = self.parts
        let total = parts.map(\.tokens).reduce(0, +)
        return InspectorSection("Next reply") {
            HStack(alignment: .firstTextBaseline) {
                Text("≈\(format(total)) tokens sent").font(.title3.weight(.medium))
                Spacer()
                Text("reply ≤ \(format(ChatContext.replyMaxTokens))").font(.caption).foregroundStyle(.secondary)
            }
            GeometryReader { geo in
                HStack(spacing: 2) {
                    ForEach(parts.filter { $0.tokens > 0 }) { part in
                        Self.colors[part.kind]
                            .frame(width: max(3, (geo.size.width - 12) * CGFloat(part.tokens) / CGFloat(max(total, 1))))
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 3))
            }
            .frame(height: 6)
            ForEach(parts) { part in
                HStack {
                    RoundedRectangle(cornerRadius: 2).fill(Self.colors[part.kind] ?? .gray).frame(width: 10, height: 10)
                    Text(part.title).help(help(part.kind))
                    Spacer()
                    Text(format(part.tokens)).monospacedDigit().foregroundStyle(.secondary)
                    Text(percent(part.tokens, of: total)).monospacedDigit().foregroundStyle(.secondary).frame(width: 46, alignment: .trailing)
                }
                .font(.callout)
            }
            let shown = ChatContext.history(app.messages).count
            Text("Conversation: the last \(shown) of \(app.messages.filter { $0.role != .problem }.count) messages (the Brain shows at most \(ChatContext.historyMax)). Tokens are estimated at about 4 characters each; the model counts its own.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if viewer.view == nil {
                Text("No configuration is open, so who the Nous is cannot be counted.").font(.caption).foregroundStyle(coral)
            }
        }
    }

    private var kept: some View {
        InspectorSection("Kept by the Nous") {
            if !brain.isRunning {
                Text("Start the Brain to see what it keeps.").font(.callout).foregroundStyle(.secondary)
            } else {
                let latest = memory.value?["memories"].items.first
                Row(symbol: "tray.full", title: "Latest memory", detail: latest.map { "tick \($0["tick"].text)" } ?? "none yet")
                if let latest { Text(latest["content"].text).font(.caption).lineLimit(3).foregroundStyle(.secondary) }
                Row(symbol: "book.closed", title: "Wiki pages", detail: wiki.value.map { $0["count"].text } ?? "—")
                Text("Each exchange is kept as a memory. Memories and wiki pages are not read when the Nous answers in Chat.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button("Memory") { app.pane = .memory }.buttonStyle(.link)
            }
        }
    }

    private var connections: some View {
        InspectorSection("Connected") {
            Row(symbol: "sparkles", title: "Claude", detail: hasClaudeKey ? (app.settings.brainProvider == .claude ? "in use" : "key saved") : "no key",
                dot: hasClaudeKey ? .green : .secondary)
            Row(symbol: "cpu", title: "Ollama", detail: models.map { "\($0.count) models" } ?? "not answering",
                dot: models == nil ? .secondary : .green)
            Row(symbol: "globe", title: "Grid", detail: app.settings.joinGrid ? "joins" : "off", dot: app.settings.joinGrid ? .green : .secondary)
        }
    }

    // MARK: Helpers

    private func help(_ kind: ChatContext.Part.Kind) -> String {
        switch kind {
        case .character: return "Who the Nous is: name, values, personality, where it is, and how it should act."
        case .mood: return "How the Nous feels right now."
        case .goals: return "What the Nous is pursuing."
        case .instructions: return "The Brain's request: reply in character, in a few sentences."
        case .conversation: return "The earlier messages the Brain shows the model."
        case .message: return "What you are typing now."
        }
    }

    private func host(_ url: String) -> String { URL(string: url)?.host ?? url }

    private func format(_ n: Int) -> String {
        n >= 1000 ? String(format: "%.1fK", Double(n) / 1000) : String(n)
    }

    private func percent(_ n: Int, of total: Int) -> String {
        total == 0 ? "0%" : String(format: "%.1f%%", Double(n) * 100 / Double(total))
    }
}

private struct InspectorSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    init(_ title: String, @ViewBuilder content: () -> Content) { self.title = title; self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            content
        }
    }
}

private struct Row: View {
    let symbol: String
    let title: String
    let detail: String
    var dot: Color?

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).frame(width: 18).foregroundStyle(.secondary)
            Text(title).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
            Spacer(minLength: 6)
            if !detail.isEmpty { Text(detail).foregroundStyle(.secondary).lineLimit(1) }
            if let dot { Circle().fill(dot).frame(width: 7, height: 7) }
        }
        .font(.callout)
    }
}
