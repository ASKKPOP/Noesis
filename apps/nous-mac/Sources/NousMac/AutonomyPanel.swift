import SwiftUI

struct AutonomyPanel: View {
    enum Surface { case settings, activity, overview }

    private struct Scope: Equatable {
        let did: String
        let configPath: String
        let dataDir: URL
        let port: Int
        let secret: String
        let brainPID: Int32
        let startedAt: Double
    }

    let surface: Surface
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var loadedScope: Scope?
    @State private var snapshot: AutonomySnapshot?
    @State private var fetchedAt: Date?
    @State private var tasks: [Dashboard.Task] = []
    @State private var readProblem: String?
    @State private var commandProblem: String?
    @State private var activeCommand: Task<Void, Never>?
    @State private var epoch = 0
    @State private var order = ""
    @State private var topic = ""

    private var scope: Scope? {
        guard let record = brain.runningRecord,
              record.port == app.settings.httpPort,
              let did = NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) else {
            return nil
        }
        return Scope(did: did, configPath: app.settings.configPath, dataDir: app.settings.brainDataDir,
                     port: record.port, secret: app.secret,
                     brainPID: record.pid, startedAt: record.startedAt)
    }

    var body: some View {
        let current = scope
        VStack(alignment: .leading, spacing: 10) {
            if let current, current == loadedScope {
                if let snapshot {
                    if surface == .settings { settings(snapshot, scope: current) }
                    else if surface == .overview {
                        LabeledContent("Automation", value: snapshot.effectiveMode?.title ?? "Choose a mode")
                        if readProblem == nil {
                            if snapshot.status == "awaiting_approval", snapshot.proposal != nil {
                                Button("Review pending approval") { app.openRegistration() }.buttonStyle(.link)
                            } else {
                                LabeledContent("Status", value: snapshot.statusLabel)
                            }
                        }
                    } else { activity(snapshot, scope: current) }
                } else if readProblem == nil {
                    ProgressView("Checking the Brain…").controlSize(.small)
                }
                if let readProblem {
                    Label(readProblem, systemImage: "exclamationmark.triangle").foregroundStyle(coral)
                }
                if let commandProblem {
                    Label(commandProblem, systemImage: "exclamationmark.triangle").foregroundStyle(coral)
                }
                if activeCommand != nil {
                    ProgressView("Waiting for the Brain to confirm the change…").controlSize(.small)
                }
            } else if !brain.isRunning {
                Text("The Brain is stopped. Start it to manage automation.").foregroundStyle(.secondary)
            } else if current == nil {
                Text("Automation is unavailable for this configuration and Brain connection.").foregroundStyle(.secondary)
            } else {
                ProgressView("Checking the Brain…").controlSize(.small)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: current) { await poll(current) }
        .onDisappear { activeCommand?.cancel() }
    }

    private func settings(_ snapshot: AutonomySnapshot, scope: Scope) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Picker("Effective automation mode", selection: Binding(get: { snapshot.effectiveMode }, set: { mode in
                if let mode, mode != snapshot.effectiveMode { send(.mode(mode), snapshot: snapshot, scope: scope) }
            })) {
                if !snapshot.configured { Text("Choose a mode").tag(nil as AutonomyMode?) }
                ForEach(AutonomyMode.allCases) { mode in Text(mode.title).tag(Optional(mode)) }
            }
            .disabled(activeCommand != nil || readProblem != nil)
            if let mode = snapshot.effectiveMode {
                Text(mode.explanation).font(.callout).foregroundStyle(.secondary)
            } else {
                Text("Choose a mode to enable discretionary work for this Nous.").font(.callout).foregroundStyle(.secondary)
            }
            if snapshot.configured, let enabled = snapshot.publicResearch {
                Toggle("Allow public research", isOn: Binding(get: { enabled }, set: { value in
                    if value != enabled { send(.publicResearch(value), snapshot: snapshot, scope: scope) }
                }))
                .disabled(activeCommand != nil || readProblem != nil)
                Text("Topics marked public may be sent to a search service. Changing access clears pending orders and approvals.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func activity(_ snapshot: AutonomySnapshot, scope: Scope) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            LabeledContent("Automation mode", value: snapshot.effectiveMode?.title ?? "Choose a mode")
            LabeledContent("Status", value: readProblem == nil ? snapshot.statusLabel : "Last known · \(snapshot.statusLabel)")
            if let tick = snapshot.tick {
                LabeledContent("Brain tick", value: tick.formatted())
            }
            if let fetchedAt {
                HStack {
                    Text("Last checked")
                    Text(fetchedAt, style: .relative)
                }
                .font(.caption).foregroundStyle(.secondary)
            }
            if let goal = snapshot.goal, !goal.isEmpty {
                LabeledContent("Current goal", value: goal)
                if let progress = snapshot.planProgress, progress.total > 0 {
                    ProgressView(value: Double(progress.completed), total: Double(progress.total)) {
                        Text("\(progress.completed) of \(progress.total) plan steps complete")
                    }
                } else if let progress = Dashboard.group(tasks, activeGoals: [goal]).first(where: { $0.goal == goal }) {
                    LabeledContent("Task progress", value: "\(progress.done) of \(progress.tasks.count) complete")
                }
            }
            if let task = snapshot.task, !task.isEmpty {
                LabeledContent("Next task", value: task)
            }
            if let outcome = snapshot.outcome, !outcome.isEmpty {
                LabeledContent("Latest result", value: outcome)
            }
            if let research = snapshot.publicResearchActivity {
                DisclosureGroup("Public research findings") {
                    LabeledContent("Topic", value: research.topic)
                    LabeledContent("Status", value: research.phase.replacingOccurrences(of: "_", with: " ").capitalized)
                    Text("\(research.retrievedSources) sources retrieved from \(research.candidateCount) candidates.")
                        .font(.caption).foregroundStyle(.secondary)
                    if let coverage = research.coverage { Text(coverage).font(.caption) }
                    if let reason = research.reason { Text(reason).font(.caption).foregroundStyle(coral) }
                    if let comparison = research.comparison {
                        Text(comparison.summary).font(.caption)
                        if !comparison.sharedTerms.isEmpty {
                            LabeledContent("Shared terms", value: comparison.sharedTerms.joined(separator: ", "))
                        }
                        if !comparison.sourceSpecificTerms.isEmpty {
                            LabeledContent("Source-specific terms", value: comparison.sourceSpecificTerms.joined(separator: ", "))
                        }
                    }
                    ForEach(Array((research.findings ?? []).enumerated()), id: \.offset) { _, finding in
                        if finding.url.scheme == "https" {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(finding.quote).textSelection(.enabled)
                                Link(finding.url.host ?? "Open source", destination: finding.url)
                            }
                        }
                    }
                }
            }
            if let peer = snapshot.peerActivity {
                DisclosureGroup("Peer Work Card") {
                    LabeledContent("Goal", value: peer.goal)
                    LabeledContent("Peer", value: peer.peer)
                    LabeledContent("Status", value: peer.statusLabel)
                    if let id = peer.cardId {
                        LabeledContent("Work Card ID", value: id).textSelection(.enabled)
                    }
                    Button("Open Work Cards") { app.pane = .works }
                }
            }
            if let proposal = snapshot.proposal, snapshot.status == "awaiting_approval" {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Needs your approval").font(.headline)
                    Text(proposal.summary)
                    Text("Expires at tick \(proposal.expiresTick, format: .number.grouping(.never)).")
                        .font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button("Approve once") { send(.approve(proposal.id), snapshot: snapshot, scope: scope) }
                        Button("Decline") { send(.decline(proposal.id), snapshot: snapshot, scope: scope) }
                    }
                    .disabled(activeCommand != nil || snapshot.paused || readProblem != nil)
                }
            }
            if snapshot.effectiveMode == .orders && snapshot.status == "waiting_for_order" {
                HStack(alignment: .firstTextBaseline) {
                    TextField("Order", text: $order, prompt: Text("What should your Nous do?"))
                    Button("Give order") {
                        guard let goal = AutonomyChange.orderGoal(order) else { return }
                        send(.order(goal), snapshot: snapshot, scope: scope)
                    }
                    .disabled(AutonomyChange.orderGoal(order) == nil)
                }
                .disabled(activeCommand != nil || readProblem != nil)
                Text("For online research, use Research public: followed by a public topic. To invite a peer, use Ask a Nous to check the Grid clock.")
                    .font(.caption).foregroundStyle(.secondary)
                if order.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count > 500 {
                    Text("Use at most 500 characters.").font(.caption).foregroundStyle(coral)
                }
            }
            if snapshot.publicResearch == true, let mode = snapshot.effectiveMode, mode != .orders {
                if let queued = snapshot.publicTopic {
                    LabeledContent("Public research topic", value: queued)
                } else {
                    let query = topic.trimmingCharacters(in: .whitespacesAndNewlines)
                    HStack(alignment: .firstTextBaseline) {
                        TextField("Public research topic", text: $topic)
                        Button("Research") { send(.publicTopic(query), snapshot: snapshot, scope: scope) }
                            .disabled(query.isEmpty || query.unicodeScalars.count > 240)
                    }
                    .disabled(snapshot.paused || activeCommand != nil || readProblem != nil)
                    Text("Enter a topic you are comfortable sharing with a search service.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if snapshot.configured {
                Button(snapshot.paused ? "Resume work" : "Pause work") {
                    send(.pause(!snapshot.paused), snapshot: snapshot, scope: scope)
                }
                .disabled(activeCommand != nil || readProblem != nil)
            } else {
                SettingsLink { Text("Choose an automation mode in Settings") }
            }
            if let history = snapshot.history, !history.isEmpty {
                DisclosureGroup("Recent autonomous tasks") {
                    ForEach(history) { entry in
                        LabeledContent(entry.task, value: entry.stateLabel)
                    }
                }
            }
            if !tasks.isEmpty {
                DisclosureGroup("Recent goal ledger tasks") {
                    ForEach(recentTasks, id: \.id) { task in
                        LabeledContent {
                            Text("\(task.status == "done" ? "Complete" : "Failed") · tick \(task.updatedTick)")
                                .foregroundStyle(.secondary)
                        } label: {
                            Text(task.description)
                        }
                    }
                    if recentTasks.isEmpty {
                        Text("No finished tasks yet.").foregroundStyle(.secondary)
                    }
                }
            }
            HStack {
                Button("Open Dashboard") { app.pane = .dashboard }
                Button("Open Work Cards") { app.pane = .works }
            }
        }
    }

    private var recentTasks: [Dashboard.Task] {
        Array(tasks.filter { $0.status == "done" || $0.status == "failed" }
            .sorted { ($0.updatedTick, $0.id) > ($1.updatedTick, $1.id) }.prefix(8))
    }

    private func poll(_ current: Scope?) async {
        activeCommand?.cancel()
        epoch += 1
        activeCommand = nil
        loadedScope = current
        snapshot = nil
        fetchedAt = nil
        tasks = []
        readProblem = nil
        commandProblem = nil
        order = ""
        topic = ""
        guard let current else { return }

        while !Task.isCancelled && current == scope {
            if activeCommand == nil {
                await refresh(current, epoch: epoch)
            }
            do { try await Task.sleep(for: .seconds(3)) }
            catch { return }
        }
    }

    private func refresh(_ current: Scope, epoch started: Int) async {
        do {
            let updated = try await app.api.autonomy(for: current.did)
            let taskRows = surface == .activity ? await readTaskHistory(current) : []
            guard !Task.isCancelled, current == scope, epoch == started else { return }
            tasks = taskRows
            snapshot = updated
            fetchedAt = .now
            readProblem = nil
        } catch {
            guard !Task.isCancelled, current == scope, epoch == started else { return }
            readProblem = error.localizedDescription
        }
    }

    private func readTaskHistory(_ current: Scope) async -> [Dashboard.Task] {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_-")
        guard current.did.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return [] }
        return await Task.detached(priority: .utility) {
            DashboardFiles.tasks(dataDir: current.dataDir, did: current.did)
        }.value
    }

    private func send(_ change: AutonomyChange, snapshot: AutonomySnapshot, scope current: Scope) {
        guard activeCommand == nil, current == scope, readProblem == nil else { return }
        commandProblem = nil
        epoch += 1
        let started = epoch
        let api = app.api
        activeCommand = Task {
            defer {
                if epoch == started {
                    activeCommand = nil
                }
            }
            do {
                let updated = try await api.changeAutonomy(change, from: snapshot)
                guard !Task.isCancelled, current == scope, epoch == started else { return }
                self.snapshot = updated
                fetchedAt = .now
                if case .order = change { order = "" }
                if case .publicTopic = change { topic = "" }
            } catch {
                guard !Task.isCancelled, current == scope, epoch == started else { return }
                commandProblem = error.localizedDescription
                // The command may have reached the Brain before the reply failed. Reload before allowing another.
                await refresh(current, epoch: started)
            }
        }
    }
}
