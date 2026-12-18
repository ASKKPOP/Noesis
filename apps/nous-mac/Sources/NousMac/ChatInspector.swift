import SwiftUI

/// Restart the inspector's local reads on process changes. A reply from the old Brain
/// must never replace a reading from its successor.
struct ChatInspector: View {
    @EnvironmentObject private var brain: BrainProcess
    let draft: String?

    var body: some View {
        InspectorContent(draft: draft).id(brain.runningRecord?.startedAt)
    }
}

private struct InspectorContent: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var viewer: ViewerModel
    /// The message being typed: it is part of the next reply. nil: no "Next reply" section (the panel beside the Dashboard).
    let draft: String?

    @StateObject private var state = LiveData()
    @StateObject private var memory = LiveData()
    @StateObject private var wiki = LiveData()
    @State private var models: [LocalModels.Model]?
    @State private var savedBrainKeys: Set<BrainAPIKey> = []
    @State private var homeSkills: [SkillEntry] = []
    @State private var mcpDoc: [String: Any] = [:]
    @State private var hookEvents: [(event: String, hooks: Int)] = []
    @State private var lastCalls: [NousHome.Call] = []
    @State private var missingKeys: Set<String> = []

    private static let colors: [ChatContext.Part.Kind: Color] = [
        .character: .blue, .mood: coral, .goals: .green,
        .instructions: .gray, .conversation: .purple, .message: .teal,
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if draft != nil {
                    MyNousMonitor(state: state, memory: memory, wiki: wiki, inference: inference,
                                   skillCount: homeSkills.filter { $0.enabled && $0.problem == nil }.count)
                    Divider()
                }
                environment
                Divider()
                modelSection
                Divider()
                if draft != nil {
                    context
                    Divider()
                }
                kept
                Divider()
                skillsSection
                Divider()
                mcpSection
                Divider()
                connections
                Divider()
                backgroundSection
            }
            .padding(18)
        }
        .frame(width: 300)
        .background(Color(nsColor: .windowBackgroundColor))
        .task(id: brain.isRunning) {
            guard brain.isRunning else { state.clear(); memory.clear(); wiki.clear(); return }
            let api = BrainAPI(port: brain.runningRecord?.port ?? app.settings.httpPort, secret: app.secret)
            async let a: Void = state.poll("/local/state", every: 3) { api }
            async let b: Void = memory.poll("/local/memory/recent?limit=1", every: 5) { api }
            async let c: Void = wiki.poll("/local/wiki/pages", every: 10) { api }
            _ = await (a, b, c)
        }
        .task(id: app.localModelServer) {
            models = nil
            guard let server = app.localModelServer else { return }
            while !Task.isCancelled {
                let installed = try? await LocalModels.installed(server)
                guard !Task.isCancelled, app.localModelServer == server else { return }
                models = installed
                guard draft != nil else { return }
                try? await Task.sleep(for: .seconds(15))
            }
        }
        .task(id: "\(app.settings.brainProvider.rawValue)-\(brain.isRunning)") {
            savedBrainKeys = Set(BrainProvider.allCases.compactMap(\.apiKey).filter { $0.read() != nil })
        }
        .task(id: app.settings.configPath) {
            // The Nous's home folder changes from the Skills and Connectors screens and from the Brain: read it again every few seconds.
            while !Task.isCancelled {
                readHome()
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
    }

    private var inference: BrainInference? {
        brain.displayedInference(configured: app.settings.configuredInference)
    }

    private var showsExternalTools: Bool { inference?.provider.simulationToolsOnly == false }

    private var home: URL? { app.settings.configPath.isEmpty ? nil : BrainEnv.home(configPath: BrainLaunch.configFile(app.settings)) }

    private func readHome() {
        guard let home else { homeSkills = []; mcpDoc = [:]; hookEvents = []; lastCalls = []; return }
        homeSkills = NousHomeFiles.skills(home: home)
        mcpDoc = Connectors.read(home: home)
        hookEvents = NousHomeFiles.hooks(home: home)
        lastCalls = NousHomeFiles.lastCalls(dataDir: app.settings.brainDataDir)
        if showsExternalTools {
            let service = Connectors.keychainService(nous: app.nousName)
            missingKeys = Set(Connectors.list(mcpDoc).filter { c in c.secrets.contains { Keychain.read(account: $0.name, service: service) == nil } }.map(\.name))
        }
    }

    private var connectorList: [Connectors.Connector] { Connectors.list(mcpDoc) }

    private var skillsSection: some View {
        InspectorSection("Skills") {
            let on = homeSkills.filter { $0.enabled && $0.problem == nil }
            if homeSkills.isEmpty {
                Text("No skills yet.").font(.callout).foregroundStyle(.secondary)
            }
            ForEach(on.prefix(6)) { s in
                Row(symbol: "wand.and.stars", title: s.name, detail: s.scripts.isEmpty ? "" : "scripts", dot: .green)
            }
            if on.count > 6 { Text("and \(on.count - 6) more").font(.caption).foregroundStyle(.secondary) }
            let off = homeSkills.count - on.count
            if off > 0 { Text("\(off) off or invalid").font(.caption).foregroundStyle(.secondary) }
            Text("Names and descriptions sit in context; a skill's instructions load when \(app.nousName) uses it.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Button("Skills") { app.openDetail(.skills) }.buttonStyle(.link)
        }
    }

    private var mcpSection: some View {
        InspectorSection("MCP") {
            if !showsExternalTools {
                Text("External connectors are paused.")
                    .font(.caption).foregroundStyle(.secondary)
            } else {
                if connectorList.isEmpty { Text("No MCP servers.").font(.callout).foregroundStyle(.secondary) }
                ForEach(connectorList) { c in
                    let call = lastCalls.first { $0.server == c.name }
                    Row(symbol: "point.3.connected.trianglepath.dotted", title: c.name,
                        detail: call.map { "\($0.tool) · \(ago($0.at))" } ?? (c.allow.isEmpty ? "all tools" : "\(c.allow.count) tools"),
                        dot: call.map { $0.outcome == "ok" ? .green : $0.outcome == "sent" ? .orange : coral } ?? .secondary)
                }
                Text("Tools are named mcp__server__tool and held back until a tool search asks for them. Every call is written to the journal as a fingerprint.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func ago(_ d: Date) -> String { RelativeDateTimeFormatter().localizedString(for: d, relativeTo: Date()) }

    private var backgroundSection: some View {
        InspectorSection("Background tasks") {
            Row(symbol: "clock", title: "Clock", detail: app.settings.joinGrid ? "the Grid's tick" : "its own",
                dot: brain.isRunning ? .green : .secondary)
            if !showsExternalTools {
                Row(symbol: "bolt", title: "Hooks", detail: "paused")
            } else {
                if hookEvents.isEmpty {
                    Row(symbol: "bolt", title: "Hooks", detail: "none")
                }
                ForEach(hookEvents, id: \.event) { h in
                    Row(symbol: "bolt", title: h.event, detail: "\(h.hooks) hook\(h.hooks == 1 ? "" : "s")", dot: brain.isRunning ? .green : .secondary)
                }
                Row(symbol: "tray.and.arrow.down", title: "MCP calls", detail: lastCalls.isEmpty ? "none yet" : "last \(ago(lastCalls[0].at))")
                Text("Hooks fire on the clock. Helpers and the shared board appear here when they run.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: Sections

    private var environment: some View {
        InspectorSection("Environment") {
            Row(symbol: "laptopcomputer", title: "This Mac", detail: brain.isRunning ? "127.0.0.1:\(brain.runningRecord?.port ?? app.settings.httpPort)" : "Brain stopped",
                dot: brain.isRunning ? .green : .secondary)
            Row(symbol: "brain", title: "Brain", detail: app.settings.managedBrainVersion.isEmpty ? "your folder" : app.settings.managedBrainVersion)
            Row(symbol: "person.text.rectangle", title: NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) ?? "—", detail: "")
            Row(symbol: "globe", title: "Grid setting", detail: app.settings.joinGrid ? host(app.settings.gridURL) : "off")
        }
    }

    private var modelSection: some View {
        InspectorSection("Model") {
            if let inference {
                if app.localModelSettingsPending {
                    Row(symbol: "cpu", title: inference.label, detail: "Restart required", dot: coral)
                    Text(app.chatInferenceProblem).font(.caption).foregroundStyle(coral)
                } else if let key = inference.provider.apiKey, let notice = inference.dataNotice {
                    let saved = savedBrainKeys.contains(key)
                    Row(symbol: "sparkles", title: inference.label, detail: brain.isRunning ? "running" : saved ? "key saved" : "no key",
                        dot: brain.isRunning || saved ? .green : coral)
                    Text(notice).font(.caption).foregroundStyle(.secondary)
                } else {
                    let installed = models?.contains { $0.name == inference.label } ?? false
                    Row(symbol: "cpu", title: inference.label, detail: installed ? inference.provider.label : "model unavailable", dot: installed ? .green : coral)
                }
            } else {
                Text("Restart the Brain to confirm where prompts will go.")
                    .font(.caption).foregroundStyle(coral)
            }
        }
    }

    private var parts: [ChatContext.Part] {
        var prompt = ChatContext.asLocalChat(viewer.view?.systemPrompt ?? "")
        let mood = state.value?["emotions"].text ?? ""
        if brain.isRunning, !mood.isEmpty { prompt = ChatContext.withMood(prompt, mood: mood) }
        return ChatContext.parts(systemPrompt: prompt, name: app.nousName, messages: app.messages, draft: draft ?? "")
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
                Row(symbol: "tray.full", title: "Latest memory", detail: latest.map { "tick \($0["tick"].text)" } ?? (memory.value == nil ? "—" : "none yet"))
                if let latest { Text(latest["content"].text).font(.caption).lineLimit(3).foregroundStyle(.secondary) }
                Row(symbol: "book.closed", title: "Wiki pages", detail: wiki.value.map { $0["count"].text } ?? "—")
                Text("The monitor reads recent memories on this Mac. The Brain can search memories when answering a question.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button("Memory") { app.openDetail(.memory) }.buttonStyle(.link)
            }
        }
    }

    private var connections: some View {
        InspectorSection("Connected") {
            ForEach(BrainProvider.allCases.filter { !$0.isLocal && $0.apiKey != nil }) { provider in
                let saved = provider.apiKey.map { savedBrainKeys.contains($0) } ?? false
                Row(symbol: "sparkles", title: provider.label, detail: saved ? "key saved" : "no key", dot: saved ? .green : .secondary)
            }
            if app.settings.brainProvider.isLocal {
                Row(symbol: "cpu", title: app.settings.brainProvider.label, detail: models.map { "\($0.count) models" } ?? "not answering",
                    dot: models == nil ? .secondary : .green)
            }
            Row(symbol: "globe", title: "Grid setting", detail: app.settings.joinGrid ? "joins" : "off")
            if showsExternalTools {
                ForEach(connectorList) { c in
                    let missing = missingKeys.contains(c.name)
                    Row(symbol: "key", title: c.name, detail: c.secrets.isEmpty ? "no key needed" : missing ? "key missing" : "key in Keychain",
                        dot: missing ? coral : .green)
                }
            }
            Button("Connectors") { app.openDetail(.connectors) }.buttonStyle(.link)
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

    private func host(_ url: String) -> String { URL(string: url)?.host ?? "Unknown" }

    private func format(_ n: Int) -> String {
        n >= 1000 ? String(format: "%.1fK", Double(n) / 1000) : String(n)
    }

    private func percent(_ n: Int, of total: Int) -> String {
        total == 0 ? "0%" : String(format: "%.1f%%", Double(n) * 100 / Double(total))
    }
}

struct InspectorSection<Content: View>: View {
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

struct Row: View {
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

/// Shows or hides the details panel beside Chat and the Dashboard: one setting for both, ⌥⌘0 like an inspector.
struct DetailsPanelButton: View {
    @Binding var shown: Bool

    var body: some View {
        Button { withAnimation { shown.toggle() } } label: {
            Label(shown ? "Hide Details" : "Show Details", systemImage: "sidebar.right")
        }
        .keyboardShortcut("0", modifiers: [.command, .option])
        .help(shown ? "Hide the details panel (⌥⌘0)" : "Show the details panel: where the Nous runs, its model, skills, MCP, connectors and background tasks (⌥⌘0)")
    }
}
