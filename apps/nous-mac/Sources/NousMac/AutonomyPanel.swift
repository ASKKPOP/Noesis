import SwiftUI

struct AutonomyPanel: View {
    enum Surface { case settings, activity, overview }

    private struct Scope: Hashable {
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
                        LabeledContent("Automation", value: snapshot.automationLabel)
                        if readProblem == nil {
                            LabeledContent("Status", value: snapshot.statusLabel)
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
            LabeledContent("Automation", value: snapshot.automationLabel)
            if snapshot.automaticActive {
                Text("Nous chooses goals and starts permitted work. Pause or resume it in Activity.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            if snapshot.automaticActive, let enabled = snapshot.publicResearch {
                Toggle("Allow public research", isOn: Binding(get: { enabled }, set: { value in
                    if value != enabled { send(.publicResearch(value), snapshot: snapshot, scope: scope) }
                }))
                .disabled(activeCommand != nil || readProblem != nil)
                Text("Topics marked public may be sent to a search service.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func activity(_ snapshot: AutonomySnapshot, scope: Scope) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            LabeledContent("Automation", value: snapshot.automationLabel)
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
            if snapshot.automaticActive, snapshot.publicResearch == true {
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
            if snapshot.automaticActive {
                Button(snapshot.paused ? "Resume work" : "Pause work") {
                    send(.pause(!snapshot.paused), snapshot: snapshot, scope: scope)
                }
                .disabled(activeCommand != nil || readProblem != nil)
            }
            if snapshot.automaticActive {
                ProcurementPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                 available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                WorkApprovalPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                  available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                CurationApprovalPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                      available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                DeckDraftPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                               available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                MarketApprovalPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                    available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                ComplaintApprovalPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                       available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                HearingDisclosurePanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                                       available: readProblem == nil && activeCommand == nil)
                    .id(scope)
                AppealPanel(api: BrainAPI(port: scope.port, secret: scope.secret), snapshot: snapshot,
                            available: readProblem == nil && activeCommand == nil)
                    .id(scope)
            }
            if let duties = snapshot.dutyAlerts, !duties.isEmpty {
                let unresolved = duties.filter { $0.state != "recovered" }.count
                if unresolved > 0 {
                    Label("\(unresolved) unresolved civic duty alerts", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(coral)
                }
                DisclosureGroup("Private civic duty alerts") {
                    ForEach(duties) { duty in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(duty.title).font(.callout).fontWeight(.medium)
                            Text(duty.detail).font(.caption).foregroundStyle(.secondary)
                            if let deadline = duty.deadlineTick {
                                LabeledContent("Deadline tick", value: deadline).font(.caption)
                            }
                            Text("Observed at tick \(duty.observedTick)").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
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
