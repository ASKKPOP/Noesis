import SwiftUI

/// Home: everything about the Nous on one screen — whether it runs and on what, its clock, how it is, every goal and
/// every task it set itself, its scheduled jobs and team board, its life in the Grid, how it feels, what it does and
/// perceives, its abilities, and what it remembers. Identity comes from the Rust core, the live parts from the
/// running Brain, the task lists from the Brain's own files (read-only). The live parts were the Live State screen
/// until 2026-12-08 (D-APP-15): one screen now, no second place to look.
struct DashboardPane: View {
    var myNous = false
    @EnvironmentObject private var account: GridAccount
    @StateObject private var grid = LiveData()
    @State private var processSample: (cpu: Double, memory: String)?
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var viewer: ViewerModel
    @StateObject private var state = LiveData()
    @StateObject private var memory = LiveData()
    @State private var models: [LocalModels.Model]?
    @State private var files = Files()
    @State private var now = Date()

    /// What the Dashboard reads from the data and home folders every few seconds.
    struct Files {
        var tasks: [Dashboard.Task] = []
        var telos: TelosProfile?
        var scheduled: [DashboardFiles.Scheduled] = []
        var board: [Dashboard.Subtask]?
        var clock: Dashboard.Clock?
        var skills: [SkillEntry] = []
        var connectors: [Connectors.Connector] = []
        var hooks: [(event: String, hooks: Int)] = []
        var calls: [NousHome.Call] = []
    }

    /// The own clock's period (own_clock.py DEFAULT_PERIOD; the app does not change it).
    private let clockPeriod: TimeInterval = 30
    /// Eight figures, always in full rows of equal tiles: one row of 8, or two of 4 beside the details panel.
    private var tiles: [GridItem] { Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: panelShown ? 4 : 8) }
    private let cards = [GridItem(.adaptive(minimum: 300), spacing: 16, alignment: .top)]
    private var did: String { state.value?["did"].text.nilIfEmpty ?? "did:noesis:nous:\(app.nousName.lowercased())" }
    private var live: JSON? { brain.isRunning ? state.value : nil }
    private var activeGoals: [String] {
        if let profile = files.telos { return profile.goals.filter { $0.status == "active" }.map(\.description) }
        if let s = live { return s["active_goals"].items.map(\.text) }
        return viewer.view?.goals.map(\.description) ?? []
    }
    private var activeGoalKeys: [String] {
        if let profile = files.telos { return profile.goals.filter { $0.status == "active" }.map(\.id) }
        guard let s = live else { return activeGoals }
        let goals = s["telos"]["active_goals"].items
        guard !goals.isEmpty, goals.allSatisfy({ $0["id"].text.hasPrefix("g-") }) else { return activeGoals }
        return goals.map { $0["id"].text }
    }
    private func goalLabel(_ key: String) -> String {
        if let goal = files.telos?.goals.first(where: { $0.id == key }) { return goal.description }
        return live?["telos"]["active_goals"].items.first { $0["id"].text == key }?["description"].text ?? key
    }
    private var groups: [Dashboard.GoalTasks] { Dashboard.group(files.tasks, activeGoals: activeGoalKeys) }
    @State private var managingGoals = false

    @AppStorage("detailsPanelShown") private var panelShown = true

    var body: some View {
        if myNous {
            main
                .sheet(isPresented: $managingGoals) { DurableTelosPanel() }
                .task(id: app.settings.grid) { await app.restoreAccount() }
                .task(id: brain.pid) {
                    grid.clear()
                    processSample = nil
                    guard brain.isRunning, let record = brain.runningRecord else { return }
                    let api = BrainAPI(port: record.port, secret: app.secret)
                    await grid.poll("/local/grid", every: 5) { api }
                }
        } else {
            dashboard.sheet(isPresented: $managingGoals) { DurableTelosPanel() }
        }
    }

    private var dashboard: some View {
        HStack(spacing: 0) {
            main
            if panelShown {
                Divider()
                ChatInspector(draft: nil)
            }
        }
        .toolbar { ToolbarItem { DetailsPanelButton(shown: $panelShown) } }
    }

    /// With the details panel open the screen is narrower: the Brain, model and right-now cards join the grid
    /// below the tasks instead of standing in their own column.
    private var dashboardContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                statusStrip
                LazyVGrid(columns: tiles, alignment: .leading, spacing: 12) { statTiles }
                if panelShown {
                    tasksCard
                    LazyVGrid(columns: cards, alignment: .leading, spacing: 16) {
                        brainCard
                        rightNowCard
                        scheduledCard
                        boardCard
                        modelCard
                    }
                } else {
                    HStack(alignment: .top, spacing: 16) {
                        VStack(alignment: .leading, spacing: 16) {
                            tasksCard
                            LazyVGrid(columns: cards, alignment: .leading, spacing: 16) {
                                scheduledCard
                                boardCard
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .top)
                        VStack(alignment: .leading, spacing: 16) {
                            brainCard
                            modelCard
                            rightNowCard
                        }
                        .frame(width: 340, alignment: .top)
                    }
                }
                // Asked of the Brain only while it runs; it says itself when the Nous is in no Grid.
                if brain.isRunning { LiveGridSection() }
                LazyVGrid(columns: cards, alignment: .leading, spacing: 16) {
                    liveCards
                    abilitiesCard
                    memoriesCard
                    researchCard
                }
            }
            .padding(24)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var main: some View {
        Group {
            if myNous { overview } else { dashboardContent }
        }
        .task(id: brain.isRunning) {
            guard brain.isRunning else { state.clear(); memory.clear(); return }
            if myNous, let record = brain.runningRecord {
                let api = BrainAPI(port: record.port, secret: app.secret)
                async let a: Void = state.poll("/local/state", every: 3) { api }
                async let b: Void = memory.poll("/local/memory/recent?limit=200", every: 6) { api }
                _ = await (a, b)
                return
            }
            async let a: Void = state.poll("/local/state", every: 3) { app.api }
            async let b: Void = memory.poll("/local/memory/recent?limit=5", every: 6) { app.api }
            _ = await (a, b)
        }
        .task(id: app.settings.configPath + did) {
            while !Task.isCancelled {
                readFiles()
                now = Date()
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .task(id: app.localModelServer) {
            models = nil
            guard let server = app.localModelServer else { return }
            let installed = try? await LocalModels.installed(server)
            guard !Task.isCancelled, app.localModelServer == server else { return }
            models = installed
        }
    }

    private func readFiles() {
        let dir = app.settings.brainDataDir
        var f = Files()
        f.tasks = DashboardFiles.tasks(dataDir: dir, did: did)
        f.telos = DashboardFiles.telos(dataDir: dir, did: did)
        f.scheduled = DashboardFiles.scheduled(dataDir: dir, did: did)
        f.board = DashboardFiles.boardLines(dataDir: dir).map { Dashboard.subtasks(boardLines: $0) }
        f.clock = DashboardFiles.clock(dataDir: dir)
        if !app.settings.configPath.isEmpty {
            let home = BrainEnv.home(configPath: BrainLaunch.configFile(app.settings))
            f.skills = NousHomeFiles.skills(home: home)
            f.connectors = Connectors.list(Connectors.read(home: home))
            f.hooks = NousHomeFiles.hooks(home: home)
        }
        f.calls = NousHomeFiles.lastCalls(dataDir: dir)
        files = f
    }

    // MARK: Header and status

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 4) {
                Text(app.nousName).font(.system(size: 34, weight: .semibold))
                if let view = viewer.view {
                    Text([view.archetype, "speaks \(view.communicationStyle)", "values \(view.values.prefix(3).joined(separator: ", "))"]
                        .filter { !$0.isEmpty }.joined(separator: " · "))
                        .foregroundStyle(.secondary)
                } else {
                    Text(viewer.problem ?? "No Nous configuration chosen yet.").foregroundStyle(.secondary)
                }
                if !did.isEmpty { Text(did).font(.caption.monospaced()).foregroundStyle(.tertiary).textSelection(.enabled) }
            }
            Spacer()
            if viewer.view == nil {
                Button("Choose Nous Configuration…") { app.chooseConfigFile() }.buttonStyle(.borderedProminent)
            } else {
                Button { app.pane = .chat } label: { Label("Talk", systemImage: "bubble.left.and.bubble.right") }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
            }
        }
    }

    private var brainStatus: (String, Color) {
        if myNous, brain.isRunning, state.problem != nil { return ("Unreachable", .orange) }
        if brain.isRunning { return (live == nil ? "Waking up" : "Running", live == nil ? .orange : .green) }
        return app.settings.keepBrainRunning ? ("Restarting", .orange) : ("Stopped", .secondary)
    }

    private var clockText: (String, Color) {
        if app.settings.joinGrid { return ("Grid's clock", brain.isRunning ? .green : .secondary) }
        guard let c = files.clock else { return ("No ticks yet", .secondary) }
        switch Dashboard.health(c, now: now, period: clockPeriod) {
        case .ticking where brain.isRunning: return ("Tick \(c.tick)", .green)
        case .ticking, .late: return ("Tick \(c.tick) · \(brain.isRunning ? "late" : "stopped")", brain.isRunning ? coral : .secondary)
        case .unknown: return ("No ticks yet", .secondary)
        }
    }

    private var statusStrip: some View {
        let (brainText, brainTint) = brainStatus
        let (tickText, tickTint) = clockText
        // Wraps to a second line on a narrow window instead of cutting the chips short.
        return FlowLayout(spacing: 8, lineSpacing: 8) {
            Chip(symbol: "brain", text: "Brain · \(brainText)", tint: brainTint)
            Chip(symbol: "gearshape.2", text: "\(app.settings.brainEngine.label)\(app.settings.managedBrainVersion.isEmpty ? "" : " · " + app.settings.managedBrainVersion.replacingOccurrences(of: "brain-", with: ""))", tint: .blue)
            Chip(symbol: "sparkles", text: modelLabel, tint: .purple)
            Chip(symbol: "clock", text: tickText, tint: tickTint)
            Chip(symbol: "globe", text: app.settings.joinGrid ? "Joins the Grid" : "Off the Grid", tint: app.settings.joinGrid ? .green : .secondary)
            if let s = live, !s["mood"].text.isEmpty { Chip(symbol: "face.smiling", text: s["mood"].text, tint: coral) }
        }
    }

    private var inference: BrainInference? {
        brain.displayedInference(configured: app.settings.configuredInference)
    }

    private var modelLabel: String { inference?.label ?? "Running model unknown" }

    @ViewBuilder private var statTiles: some View {
        let all = files.tasks
        StatTile(label: "Goals", value: String(activeGoals.count), caption: "active", accent: .blue)
        StatTile(label: "Tasks", value: String(all.count), caption: "\(all.filter { $0.status == "pending" }.count) to do", accent: .indigo)
        StatTile(label: "Done", value: String(all.filter { $0.status == "done" }.count), caption: "of \(all.count) tasks", tint: .green, accent: .green)
        StatTile(label: "Failed", value: String(all.filter { $0.status == "failed" }.count), caption: "after 3 tries",
                 tint: all.contains { $0.status == "failed" } ? coral : .primary, accent: coral)
        StatTile(label: "Scheduled", value: String(files.scheduled.filter { $0.status == "pending" || $0.status == "started" }.count), caption: "jobs waiting", accent: .teal)
        StatTile(label: "Deeds", value: live?["praxis"]["total_deeds"].text ?? "", caption: "\(live?["praxis"]["repertoire_size"].text ?? "–") verbs", accent: .orange)
        StatTile(label: "Research", value: live?["synopsis"]["count"].text ?? "", caption: "digests", accent: .purple)
        StatTile(label: "Skills", value: String(files.skills.filter { $0.enabled && $0.problem == nil }.count), caption: "on of \(files.skills.count)", accent: .pink)
    }

    // MARK: Tasks

    private var tasksCard: some View {
        Card(title: "Goals and tasks") {
            Button("Manage private goals…") { managingGoals = true }
            if groups.isEmpty {
                if activeGoals.isEmpty {
                    Text("No goals yet.").foregroundStyle(.secondary)
                } else {
                    Text("No tasks planned yet. The Brain plans its top goal into 2–4 tasks when its clock runs and a model can think.")
                        .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            ForEach(groups, id: \.goal) { g in goalBlock(g) }
            let unplanned = activeGoalKeys.filter { goal in !groups.contains { $0.goal == goal } }
            if !unplanned.isEmpty, !groups.isEmpty {
                Divider()
                Text("Not planned yet").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(unplanned, id: \.self) { goal in
                    Label(goalLabel(goal), systemImage: "circle.dashed").foregroundStyle(.secondary)
                }
            }
        }
    }

    private func goalBlock(_ g: Dashboard.GoalTasks) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Image(systemName: "target").foregroundStyle(.blue)
                Text(goalLabel(g.goal)).font(.headline).fixedSize(horizontal: false, vertical: true)
                Spacer()
                if g.rank == nil { Badge(text: "no longer active", tint: .secondary) }
                else if g.rank == 0 { Badge(text: "top goal", tint: .blue) }
                Text("\(g.done) of \(g.tasks.count) done").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            StackedBar(parts: [("done", Double(g.done), .green), ("to do", Double(g.pending), .blue.opacity(0.5)), ("failed", Double(g.failed), coral)], legend: false)
            ForEach(g.tasks, id: \.id) { t in taskRow(t, isNext: t.id == g.next?.id) }
        }
        .padding(.vertical, 6)
    }

    private func taskRow(_ t: Dashboard.Task, isNext: Bool) -> some View {
        let (symbol, tint): (String, Color) = switch t.status {
        case "done": ("checkmark.circle.fill", .green)
        case "failed": ("xmark.octagon.fill", coral)
        default: (isNext ? "arrow.right.circle.fill" : "circle", isNext ? .blue : .secondary)
        }
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol).foregroundStyle(tint).frame(width: 16)
            VStack(alignment: .leading, spacing: 2) {
                Text(t.description).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    .foregroundStyle(t.status == "done" ? .secondary : .primary)
                HStack(spacing: 8) {
                    if isNext { Badge(text: "next", tint: .blue) }
                    Text(taskDetail(t)).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.leading, 4)
    }

    private func taskDetail(_ t: Dashboard.Task) -> String {
        var parts = ["#\(t.id)", "planned at tick \(t.createdTick)"]
        switch t.status {
        case "done": parts.append("done at tick \(t.updatedTick)")
        case "failed": parts.append("gave up at tick \(t.updatedTick) after \(t.attempts) tries")
        default: if t.attempts > 0 { parts.append("\(t.attempts) of 3 tries, last at tick \(t.updatedTick)") }
        }
        return parts.joined(separator: " · ")
    }

    private var scheduledCard: some View {
        Card(title: "Scheduled jobs") { scheduledContent }
    }

    @ViewBuilder private var scheduledContent: some View {
        let counts = live?["scheduler"]["counts"]
        HStack(spacing: 14) {
            ForEach(["pending", "started", "done", "failed"], id: \.self) { k in
                VStack(alignment: .leading, spacing: 1) {
                    Text(counts?[k].text.nilIfEmpty ?? String(files.scheduled.filter { $0.status == k }.count)).font(.title3.weight(.semibold)).monospacedDigit()
                    Text(k).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        if let due = live?["scheduler"]["next_due_tick"].text.nilIfEmpty { InfoRow(label: "Next due", value: "tick \(due)") }
        if files.scheduled.isEmpty {
            Text("Nothing scheduled. Jobs appear when the Brain sets something for a later tick.").font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        ForEach(files.scheduled.prefix(8), id: \.id) { j in
            HStack {
                Text(j.kind)
                Spacer()
                Text("tick \(j.dueTick)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                Badge(text: j.status, tint: j.status == "failed" ? coral : j.status == "done" ? .green : .blue)
            }.font(.callout)
        }
    }

    private var boardCard: some View {
        Card(title: "Team board") { boardContent }
    }

    @ViewBuilder private var boardContent: some View {
        if let board = files.board {
            if board.isEmpty { Text("No subtasks on the board.").font(.callout).foregroundStyle(.secondary) }
            ForEach(board, id: \.id) { s in
                HStack(alignment: .firstTextBaseline) {
                    Text("#\(s.id)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    Text(s.text).lineLimit(2)
                    Spacer()
                    switch s.state {
                    case .open: Badge(text: "open", tint: .secondary)
                    case .taken(let h): Badge(text: "\(h) working", tint: .blue)
                    case .finished(let h): Badge(text: "\(h) finished", tint: .orange)
                    case .landed(let h, let passed): Badge(text: passed ? "\(h) · passed" : "\(h) · failed", tint: passed ? .green : coral)
                    }
                }.font(.callout)
            }
        } else {
            Text(app.settings.brainEngine == .rust
                 ? "No board yet. It appears when the lead and its helpers first post."
                 : "The team board runs in the Rust Brain (Settings → Brain). This Nous runs on the Python Brain.")
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Right column

    private var brainCard: some View {
        Card(title: "Brain") {
            let (text, tint) = brainStatus
            HStack(spacing: 8) {
                Circle().fill(tint).frame(width: 9, height: 9)
                Text(text).font(.title3.weight(.medium))
                Spacer()
                if brain.isRunning || app.settings.keepBrainRunning {
                    Button("Stop") { app.stopBrain() }
                        .disabled(app.executingProcess != nil || app.consent.pending != nil)
                } else {
                    Button("Start") { app.startBrain() }.buttonStyle(.borderedProminent)
                        .disabled(app.executingProcess != nil || app.consent.pending != nil)
                }
            }
            if brain.isRunning, state.value == nil, let p = state.problem { Text(p).font(.caption).foregroundStyle(.secondary) }
            if let problem = app.startProblem {
                Text(problem).font(.callout).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
            }
            KeyValue(key: "Engine", value: app.settings.brainEngine.label)
            KeyValue(key: "Version", value: app.settings.managedBrainVersion.nilIfEmpty ?? "your own folder")
            KeyValue(key: "Address", value: "127.0.0.1:\(app.settings.httpPort)")
            KeyValue(key: "Clock", value: clockText.0)
            if let c = files.clock, !app.settings.joinGrid {
                KeyValue(key: "Last tick", value: RelativeDateTimeFormatter().localizedString(for: c.at, relativeTo: now))
            }
            Button("Process and logs") { app.pane = .logs }.buttonStyle(.link)
        }
    }

    private var modelCard: some View {
        Card(title: "Thinks with") {
            Text(modelLabel).font(.title3.weight(.medium))
            if let inference {
                if app.localModelSettingsPending {
                    Text(app.chatInferenceProblem).font(.callout).foregroundStyle(coral)
                } else if let notice = inference.dataNotice {
                    Text(notice).font(.callout).foregroundStyle(.secondary)
                } else if let models {
                    if models.contains(where: { $0.name == inference.label }) {
                        Text("Installed on this Mac. Runs locally.").font(.callout).foregroundStyle(.secondary)
                    } else {
                        Label("Choose an installed model in Local AI.",
                              systemImage: "exclamationmark.triangle")
                            .font(.callout).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
                    }
                } else {
                    Text("The local model server is not answering.").font(.callout).foregroundStyle(coral)
                }
                if inference.provider.isLocal {
                    Button("Local AI") { app.pane = .localAI }.buttonStyle(.link)
                }
            } else {
                Text("Restart the Brain to confirm where prompts will go.")
                    .font(.callout).foregroundStyle(coral)
            }
        }
    }

    private var rightNowCard: some View {
        Card(title: "Right now") {
            if let s = live {
                KeyValue(key: "Mood", value: s["mood"].text)
                KeyValue(key: "Location", value: s["location"].text)
                KeyValue(key: "Grid", value: s["grid_name"].text)
                KeyValue(key: "Percepts", value: s["aisthesis"]["percept_count"].text)
                KeyValue(key: "World size", value: s["aisthesis"]["world_size"].text)
            } else {
                Text(brain.isRunning ? "Waiting for the Brain to answer." : "Start the Brain to see how it is.")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
    }

    // MARK: Live state

    /// How the running Nous is right now, straight from its Brain's `/local/state`: shown only while it answers.
    @ViewBuilder private var liveCards: some View {
        if let s = live {
            feelingCard(s)
            goalPriorityCard(s)
            personalityCard(s)
            actionCard(s)
            perceptionCard(s)
            highlightsCard(s)
        }
    }

    private func feelingCard(_ s: JSON) -> some View {
        // The Brain's mood is the strongest emotion at 0.20 or more, else the resting mood.
        let feeling = LiveStateText.feeling(
            emotions: Dictionary(uniqueKeysWithValues: s["thymos"]["emotions"].fields.map { ($0.key, Double($0.value.text) ?? 0) }),
            mood: s["mood"].text, baseline: nil)
        return Card(title: "How it feels") {
            InfoRow(label: "Right now", value: feeling.rightNow)
            if !feeling.byNature.isEmpty { InfoRow(label: "By nature", value: feeling.byNature) }
            if feeling.stirred.isEmpty {
                Text("Every emotion is at rest (0.00). They rise when something stirs the Nous — a message, a goal reached, a refusal — and fade back.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(feeling.stirred, id: \.name) { e in MeterRow(label: e.name.capitalized, value: e.level, tint: coral) }
        }
    }

    private func goalPriorityCard(_ s: JSON) -> some View {
        Card(title: "Goal priority") {
            let goals = s["telos"]["active_goals"].items
            let priorities = goals.map { Double($0["priority"].text) ?? 0 }
            let focus = LiveStateText.focus(priorities)
            if goals.isEmpty { Text("No active goals.").foregroundStyle(.secondary) }
            ForEach(Array(goals.enumerated()), id: \.offset) { i, g in
                let p = priorities[i]
                VStack(alignment: .leading, spacing: 4) {
                    Text(g["description"].text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    HStack {
                        Meter(value: p, tint: p <= LiveStateText.priorityFloor + 1e-9 ? .secondary : .blue)
                        Text(String(format: "%.2f", p)).font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 34, alignment: .trailing)
                    }
                    if let note = LiveStateText.goalNote(priority: p, isTop: focus == i) {
                        Text(note).font(.caption).foregroundStyle(note == "focus" ? Color.blue : Color.secondary)
                    }
                }
            }
            if !goals.isEmpty {
                Text("A goal's priority rises when it moves forward and fades towards 0.10 while it does not.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func personalityCard(_ s: JSON) -> some View {
        Card(title: "Personality") {
            ForEach(["openness", "conscientiousness", "extraversion", "agreeableness", "resilience", "ambition"], id: \.self) { k in
                MeterRow(label: k.capitalized, value: Double(s["psyche"][k].text) ?? 0, tint: .purple)
            }
        }
    }

    private func actionCard(_ s: JSON) -> some View {
        Card(title: "Action") {
            InfoRow(label: "Total deeds", value: s["praxis"]["total_deeds"].text)
            InfoRow(label: "Repertoire", value: s["praxis"]["repertoire_size"].text + " verbs")
            let verbs = s["praxis"]["verb_counts"].fields.map { ($0.key, Double($0.value.text) ?? 0) }.sorted { $0.1 > $1.1 }
            let top = verbs.first?.1 ?? 1
            if verbs.isEmpty { Text("No deeds yet.").foregroundStyle(.secondary) }
            ForEach(verbs.prefix(8), id: \.0) { verb, n in MeterRow(label: verb, value: n / max(top, 1), tint: .green, figure: String(Int(n))) }
        }
    }

    private func perceptionCard(_ s: JSON) -> some View {
        Card(title: "Perception") {
            let percepts = s["aisthesis"]["percepts"].items
            if percepts.isEmpty {
                Text("Nothing perceived yet. Percepts come from the Grid's ticks; a Nous on its own perceives nothing.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Array(percepts.prefix(6).enumerated()), id: \.offset) { _, p in
                HStack { Text(p["label"].text); Spacer(); Badge(text: p["kind"].text, tint: .teal) }.font(.callout)
            }
        }
    }

    /// What the Brain holds most important. It sends each memory in full, so a highlight is cut to four lines here;
    /// the Memory screen has the whole text.
    private func highlightsCard(_ s: JSON) -> some View {
        Card(title: "Memory highlights") { highlightContent(s) }
    }

    @ViewBuilder private func highlightContent(_ s: JSON) -> some View {
        let rows = s["memory_highlights"].items
        if rows.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary) }
        ForEach(Array(rows.enumerated()), id: \.offset) { _, m in
            VStack(alignment: .leading, spacing: 4) {
                Text(m["summary"].text).lineLimit(4).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    Badge(text: m["kind"].text, tint: Palette.kind(m["kind"].text))
                    Text(ago(m["timestamp"].text)).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        if !rows.isEmpty { Button("All memories") { app.pane = .memory }.buttonStyle(.link) }
    }

    // MARK: Bottom row

    private var abilitiesCard: some View {
        Card(title: "Abilities") {
            let on = files.skills.filter { $0.enabled && $0.problem == nil }
            InfoRow(label: "Skills", value: on.isEmpty ? "none on" : on.map(\.name).joined(separator: ", "), dot: on.isEmpty ? nil : .green)
            InfoRow(label: "Connectors", value: files.connectors.isEmpty ? "none" : files.connectors.map(\.name).joined(separator: ", "))
            InfoRow(label: "Hooks", value: files.hooks.isEmpty ? "none" : files.hooks.map { "\($0.event) (\($0.hooks))" }.joined(separator: ", "))
            InfoRow(label: "Last tool call", value: files.calls.first.map { "\($0.server) · \($0.tool) · \($0.outcome)" } ?? "none yet")
            HStack(spacing: 12) {
                Button("Skills") { app.pane = .skills }.buttonStyle(.link)
                Button("Connectors") { app.pane = .connectors }.buttonStyle(.link)
            }
        }
    }

    private var memoriesCard: some View {
        Card(title: "Latest memories") {
            let rows = memory.value?["memories"].items ?? []
            if rows.isEmpty { Text(brain.isRunning ? "No memories yet." : "Start the Brain to see its memories.").foregroundStyle(.secondary) }
            ForEach(Array(rows.prefix(5).enumerated()), id: \.offset) { _, m in
                VStack(alignment: .leading, spacing: 2) {
                    Text(m["content"].text).lineLimit(2)
                    HStack(spacing: 6) {
                        Badge(text: m["memory_type"].text, tint: Palette.kind(m["memory_type"].text))
                        Text("tick \(m["tick"].text)").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Button("All memories") { app.pane = .memory }.buttonStyle(.link)
        }
    }

    private var researchCard: some View {
        Card(title: "Research") {
            researchContent
            Button("Personal Wiki") { app.pane = .wiki }.buttonStyle(.link)
        }
    }

    @ViewBuilder private var researchContent: some View {
        if let s = live, !s["synopsis"]["latest"].isNull {
            InfoRow(label: "Digests", value: s["synopsis"]["count"].text)
            InfoRow(label: "Latest", value: s["synopsis"]["latest"]["topic"].text)
            ForEach(Array(s["synopsis"]["latest"]["key_points"].items.prefix(3).enumerated()), id: \.offset) { _, p in
                Text("• " + p.text).font(.callout).foregroundStyle(.secondary).lineLimit(2)
            }
        } else {
            Text("No research digests yet.").font(.callout).foregroundStyle(.secondary)
        }
    }
}

/// A small status pill for the Dashboard's strip.
private struct Chip: View {
    let symbol: String
    let text: String
    let tint: Color

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.callout.weight(.medium))
            .lineLimit(1)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .foregroundStyle(tint == .secondary ? Color.secondary : tint)
            .background(tint.opacity(0.12), in: Capsule())
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

private extension DashboardPane {
    var gridBadge: (String, Color) {
        guard brain.isRunning else { return ("Grid offline", .gray) }
        switch GridLifeText.section(grid.value, problem: grid.problem) {
        case .reading: return ("Checking Grid", .orange)
        case .unknown: return ("Grid unavailable", .orange)
        case .offGrid: return ("Off Grid", .gray)
        case .joined:
            if grid.value?["standing"].text == "denied" { return ("Dues unpaid", .orange) }
            if grid.value?["account"].isNull == true && grid.value?["dues"].isNull == true {
                return ("Grid not responding", .orange)
            }
            return ("Grid connected", .mint)
        }
    }

    var overview: some View {
        ScrollViewReader { scroll in
            overviewContent(scroll)
        }
    }

    private func overviewContent(_ scroll: ScrollViewProxy) -> some View {
        ScrollView {
            VStack(spacing: 16) {
                MyNousHero(name: app.nousName,
                           subtitle: groups.first(where: { $0.rank == 0 })?.next?.description
                               ?? activeGoals.first ?? "No active goals",
                           gridName: live?["grid_name"].text.nilIfEmpty?.capitalized ?? "This Mac",
                           selectedGrid: $app.selectedGrid,
                           brainStatus: "Brain " + brainStatus.0.lowercased(), gridStatus: gridBadge.0,
                           brainColor: brainStatus.1, gridColor: gridBadge.1)
                metrics
                ActivityChart(messages: app.messages,
                              memories: brain.isRunning ? memory.value?["memories"].items ?? [] : [],
                              process: processSample,
                              balance: GridLifeText.balance(brain.isRunning ? grid.value?["account"]["balance_wei"].text : nil),
                              dues: brain.isRunning ? grid.value?["dues"].items ?? [] : [],
                              source: !brain.isRunning ? "Brain stopped" : memory.value != nil ? "latest 200 memories" :
                                  memory.problem == nil ? "loading memories" : "memories unavailable")
                PulseSocial()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .nousSurface(.mint)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 126), spacing: 8)], spacing: 8) {
                    // Reserve the section IDs for scroll destinations.
                    ForEach(OverviewSection.allCases, id: \.rawValue) { section in
                        Button {
                            withAnimation { scroll.scrollTo(section, anchor: .top) }
                        } label: {
                            Label(section.rawValue, systemImage: section.icon)
                                .font(.callout.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 42)
                                .nousSurface(section.color, radius: 11, intensity: 0.23)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                HStack(alignment: .top, spacing: 16) {
                    VStack(spacing: 16) {
                        goalSummary.id(OverviewSection.goals)
                        taskFigures
                        MyNousCard(accent: OverviewSection.schedule.color, symbol: OverviewSection.schedule.icon,
                                   title: "Schedule and team", action: "Open plan", open: { app.pane = .works }) {
                            scheduledContent
                            Divider()
                            Text("Team board").font(.headline)
                            boardContent
                        }.id(OverviewSection.schedule)
                        MyNousCard(accent: OverviewSection.memory.color, symbol: OverviewSection.memory.icon,
                                   title: "Memory highlights", action: "Open wiki", open: { app.pane = .wiki }) {
                            if let live { highlightContent(live) }
                            else { Text("Waiting for the Brain.").foregroundStyle(.secondary) }
                        }.id(OverviewSection.memory)
                    }
                    .frame(maxWidth: .infinity)
                    VStack(spacing: 16) {
                        recentActivity.id(OverviewSection.recent)
                        brainSummary.id(OverviewSection.brain)
                        identitySummary.id(OverviewSection.identity)
                        MyNousCard(accent: OverviewSection.research.color, symbol: OverviewSection.research.icon,
                                   title: "Research", action: "Personal Wiki", open: { app.pane = .wiki }) {
                            researchContent
                        }.id(OverviewSection.research)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(20)
            .frame(maxWidth: 1320)
            .frame(maxWidth: .infinity)
        }
        .background(Color(nsColor: .windowBackgroundColor))
    }

    var metrics: some View {
        HStack(spacing: 12) {
            Button { app.pane = .logs } label: {
                if let record = brain.runningRecord, brain.isRunning {
                    BrainUsage(overview: true, record: record) { processSample = $0 }
                } else {
                    MyNousMetric(pane: .logs, value: brainStatus.0, caption: "Process and logs")
                }
            }
            .padding(16).nousSurface(OverviewSection.brain.color)
            Button { app.pane = .grid } label: {
                MyNousMetric(pane: .grid, value: grid.value?["tick"].text.nilIfEmpty ?? "—",
                             caption: "Linked Grid tick")
            }
            .padding(16).nousSurface(.teal)
            Group {
                if let session = account.activeSession(for: app.settings.grid) {
                    WorkSummary(overview: true, session: session).id(session)
                } else {
                    Button { app.pane = .grid } label: {
                        MyNousMetric(pane: .works, value: "Sign in", caption: "Open Grid Access")
                    }
                }
            }
            .padding(16).nousSurface(OverviewSection.goals.color)
            Button { app.pane = .memory } label: {
                MyNousMetric(pane: .memory, value: memory.value?["memories"].items.first?["tick"].text.nilIfEmpty ?? "—",
                             caption: "Latest memory tick")
            }
            .padding(16).nousSurface(OverviewSection.memory.color)
        }
        .buttonStyle(.plain)
    }

    var goalSummary: some View {
        MyNousCard(accent: OverviewSection.goals.color, symbol: OverviewSection.goals.icon,
                   title: "Goals and tasks", action: "Manage goals", open: { managingGoals = true }) {
            if groups.isEmpty && activeGoals.isEmpty { Text("No goals yet.").foregroundStyle(.secondary) }
            ForEach(groups.prefix(3), id: \.goal) { group in
                Divider()
                HStack(alignment: .firstTextBaseline) {
                    Text(goalLabel(group.goal)).font(.headline).lineLimit(2)
                    Spacer()
                    Text("\(group.done) of \(group.tasks.count)").foregroundStyle(.secondary).fixedSize()
                }
                if let next = group.next { Text(next.description).foregroundStyle(.primary.opacity(0.8)).lineLimit(2) }
                ProgressView(value: Double(group.done), total: Double(group.tasks.count))
                    .tint(group.done == group.tasks.count ? .mint : coral)
            }
            ForEach(activeGoalKeys.filter { goal in !groups.contains { $0.goal == goal } }.prefix(3), id: \.self) { goal in
                Divider()
                Label(goalLabel(goal), systemImage: "circle.dashed").lineLimit(2)
            }
            if groups.count > 3 || activeGoals.count > 3 {
                Button("All goals and tasks") { app.pane = .dashboard }.buttonStyle(.link)
            }
        }
    }

    var taskFigures: some View {
        HStack {
            figure("\(files.tasks.filter { $0.status == "done" }.count)/\(files.tasks.count)", "Tasks done")
            figure(String(files.tasks.filter { $0.status == "failed" }.count), "Failed")
            figure(live?["praxis"]["total_deeds"].text.nilIfEmpty ?? "—", "Deeds")
            figure(live?["synopsis"]["count"].text.nilIfEmpty ?? "—", "Digests")
        }
        .padding(16)
        .nousSurface(OverviewSection.goals.color)
    }

    func figure(_ value: String, _ title: String) -> some View {
        VStack {
            Text(value).font(.title2.weight(.semibold)).monospacedDigit()
            Text(title).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity)
    }

    var recentActivity: some View {
        MyNousCard(accent: OverviewSection.recent.color, symbol: OverviewSection.recent.icon,
                   title: "Recent activity", action: "View memories", open: { app.pane = .memory }) {
            let entries = memory.value?["memories"].items ?? []
            if entries.isEmpty {
                Text(!brain.isRunning ? "Brain stopped." : memory.problem != nil ? "Memory unavailable." :
                     memory.value == nil ? "Reading memories…" : "No recent memories.").foregroundStyle(.secondary)
            }
            ForEach(Array(entries.prefix(4).enumerated()), id: \.offset) { _, entry in
                Divider()
                HStack(spacing: 12) {
                    Image(systemName: "clock.arrow.circlepath")
                        .frame(width: 34, height: 34).background(OverviewSection.recent.color.opacity(0.14), in: RoundedRectangle(cornerRadius: 10))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(entry["memory_type"].text.nilIfEmpty ?? "Memory").font(.headline)
                        Text(entry["content"].text).lineLimit(2).foregroundStyle(.primary.opacity(0.8))
                    }
                    Spacer(minLength: 0)
                    Text("Tick " + entry["tick"].text).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    var brainSummary: some View {
        MyNousCard(accent: OverviewSection.brain.color, symbol: OverviewSection.brain.icon,
                   title: "Brain and model", action: "Inspect process", open: { app.pane = .logs }) {
            KeyValue(key: "Model", value: modelLabel)
            KeyValue(key: "Clock", value: clockText.0)
            KeyValue(key: "Skills", value: "\(files.skills.filter { $0.enabled && $0.problem == nil }.count) enabled")
            KeyValue(key: "Connectors", value: "\(files.connectors.count) configured")
            HStack {
                if brain.isRunning || app.settings.keepBrainRunning {
                    Button("Stop") { app.requestProcess(.stop) }
                    if brain.isRunning {
                        Button("Restart") { app.requestProcess(.restart) }
                    }
                } else {
                    Button("Start Brain") { app.requestProcess(.start) }
                }
            }.disabled(app.executingProcess != nil || app.consent.pending != nil)
        }
    }

    var identitySummary: some View {
        MyNousCard(accent: OverviewSection.identity.color, symbol: OverviewSection.identity.icon,
                   title: "Identity and activity", action: "View profile", open: { app.pane = .profile }) {
            KeyValue(key: "Mood", value: live?["mood"].text ?? "")
            KeyValue(key: "Location", value: live?["location"].text ?? "")
            KeyValue(key: "Perceptions", value: live?["aisthesis"]["percept_count"].text ?? "")
            AutonomyPanel(surface: .overview)
        }
    }
}

private enum OverviewSection: String, CaseIterable {
    case goals = "Goals", recent = "Recent activity", schedule = "Schedule", brain = "Brain"
    case memory = "Highlights", identity = "Identity", research = "Research"

    var color: Color {
        switch self {
        case .goals: .orange
        case .recent: .blue
        case .schedule: .green
        case .brain: .indigo
        case .memory: .purple
        case .identity: .pink
        case .research: .yellow
        }
    }

    var icon: String {
        switch self {
        case .goals: "target"
        case .recent: "clock"
        case .schedule: "calendar"
        case .brain: "cpu"
        case .memory: "bookmark"
        case .identity: "person"
        case .research: "books.vertical"
        }
    }
}
