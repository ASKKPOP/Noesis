import SwiftUI

/// Reuse the inspector's Brain reads. The owner's Works belong to the current Grid sign-in,
/// independently of whether the local Brain is running.
struct MyNousMonitor: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var account: GridAccount
    @StateObject private var grid = LiveData()
    @ObservedObject var state: LiveData
    @ObservedObject var memory: LiveData
    @ObservedObject var wiki: LiveData
    let inference: BrainInference?
    let skillCount: Int

    var body: some View {
        InspectorSection("Live monitor") {
            link(.logs, health, dot: brain.isRunning ? (state.value == nil ? .orange : .green) : .secondary)
            if let record = brain.runningRecord, brain.isRunning {
                BrainUsage(record: record).id(record.startedAt)
            }
            if let notice = app.startProblem ?? app.brainNotice {
                Text(notice).font(.caption).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if brain.isRunning {
                    Button("Stop") { app.requestProcess(.stop) }
                    Button("Restart") { app.requestProcess(.restart) }
                } else {
                    Button("Start Brain") { app.requestProcess(.start) }.buttonStyle(.borderedProminent)
                }
            }
            .controlSize(.small)
            .disabled(app.executingProcess != nil || app.consent.pending != nil)
            if brain.isRunning, let activity {
                Label(activity, systemImage: "waveform").font(.callout).lineLimit(2)
            }
            Divider()
            link(.grid, gridStatus)
            if let session = account.activeSession(for: app.settings.grid) {
                WorkSummary(session: session).id(session)
            } else {
                link(.works, "Sign in to view")
            }
            link(.memory, memoryStatus)
            link(.localAI, inference?.label ?? "Unknown model")
            if inference?.provider.isLocal == true, !app.localModelSettingsPending, let notice = app.localAINotice {
                Text(notice).font(.caption).foregroundStyle(coral)
            }
            link(.skills, "\(skillCount) enabled")
            link(.wiki, brain.isRunning ? wiki.value.map { "\($0["count"].text) pages" } ?? "—" : "—")
            link(.config, "Open")
        }
        .task(id: app.settings.grid) { await app.restoreAccount() }
        .task(id: brain.pid) {
            grid.clear()
            guard brain.isRunning, let record = brain.runningRecord else { return }
            let api = BrainAPI(port: record.port, secret: app.secret)
            await grid.poll("/local/grid", every: 5) { api }
        }
    }

    private var health: String {
        guard brain.isRunning else {
            if let code = brain.lastExitStatus, code != 0 { return "Stopped · exit \(code)" }
            return "Stopped"
        }
        if state.problem != nil { return "No response" }
        return state.value == nil ? "Starting…" : "Running"
    }

    private var activity: String? {
        if app.waitingForReply {
            if case .tool(let name, .running) = app.liveSteps.last?.kind {
                return name.replacingOccurrences(of: "_", with: " ")
            }
            return app.stopping ? "Stopping reply…" : "Responding…"
        }
        return state.value?["active_goals"].items.first.map { "Goal · \($0.text)" }
    }

    private var gridStatus: String {
        guard brain.isRunning else { return "Brain stopped" }
        switch GridLifeText.section(grid.value, problem: grid.problem) {
        case .reading: return "Checking…"
        case .unknown: return "Unavailable"
        case .offGrid: return "Off Grid"
        case .joined:
            if grid.value?["standing"].text == "denied" { return "Dues unpaid" }
            if grid.value?["account"].isNull == true && grid.value?["dues"].isNull == true { return "Joined · no reply" }
            guard let tick = grid.value?["tick"], !tick.isNull else { return "Joined" }
            return "Joined · tick \(tick.text)"
        }
    }

    private var memoryStatus: String {
        guard brain.isRunning, let data = memory.value else { return "—" }
        return data["memories"].items.first.map { "Latest tick \($0["tick"].text)" } ?? "None yet"
    }

    private func link(_ pane: Pane, _ detail: String, dot: Color? = nil) -> some View {
        Button { app.openDetail(pane) } label: {
            MonitorRow(pane: pane, detail: detail, dot: dot)
        }
        .buttonStyle(.plain)
        .help("Open \(pane.title) · \(detail)")
    }
}

private struct MonitorRow: View {
    let pane: Pane
    let detail: String
    var dot: Color?

    var body: some View {
        HStack(spacing: 6) {
            Label(pane.title, systemImage: pane.symbol).layoutPriority(1)
            Spacer(minLength: 0)
            if let dot { Circle().fill(dot).frame(width: 7, height: 7) }
            Text(detail).foregroundStyle(.secondary).monospacedDigit()
            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
        }
        .font(.callout)
        .lineLimit(1)
        .contentShape(Rectangle())
    }
}

struct WorkSummary: View {
    var overview = false
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @StateObject private var model = WorksModel()
    let session: MyNousService.Session

    var body: some View {
        Button {
            if overview { app.pane = .works } else { app.openDetail(.works) }
        } label: {
            if overview {
                MyNousMetric(pane: .works, value: summary, caption: workCaption)
            } else {
                MonitorRow(pane: .works, detail: summary)
            }
        }
        .buttonStyle(.plain)
        .help("Open Works · latest 100 for this account")
        .task {
            while !Task.isCancelled {
                await model.refresh { method, path, body in
                    guard let reply = await account.call(method, path, body: body, using: session) else { return nil }
                    model.problem = nil
                    return (reply.status, (try? JSONSerialization.jsonObject(with: reply.data) as? [String: Any]) ?? [:])
                }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private var workCaption: String {
        guard model.loaded, model.problem == nil else { return "Recent works" }
        let waiting = model.works.filter { $0.stage == "plan" && !$0.plan.isEmpty && !$0.plan_approved }
        return waiting.isEmpty ? "Up to 100 recent works" : "\(waiting.count) awaiting approval"
    }

    private var summary: String {
        if model.problem != nil { return "Unavailable" }
        guard model.loaded else { return "Checking…" }
        let done = model.works.filter { $0.stage == "done" }.count
        let pending = model.works.filter { $0.stage != "done" && $0.stage != "declined" }.count
        return "\(pending) open · \(done) done"
    }
}

struct BrainUsage: View {
    var overview = false
    let record: BrainRecord
    var onSample: (((cpu: Double, memory: String)?) -> Void)?
    @State private var usage: (cpu: Double, memory: String)?

    var body: some View {
        Group {
            let uptime = Text(Date(timeIntervalSince1970: record.startedAt), style: .timer)
            if overview {
                VStack(alignment: .leading, spacing: 6) {
                    Label("Brain Process", systemImage: "waveform").font(.headline)
                    Text(usage.map { String(format: "%.1f%% CPU", $0.cpu) } ?? "—")
                        .font(.title2.weight(.semibold))
                    Text("\(usage?.memory ?? "—") · Up \(uptime)").font(.caption).foregroundStyle(.secondary)
                }
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.75)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack {
                    Text(usage.map { String(format: "CPU %.1f%% · RAM %@", $0.cpu, $0.memory) } ?? "CPU — · RAM —")
                    Spacer()
                    uptime.help("Brain uptime")
                }
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .task(id: record.startedAt) {
            let current = record
            while !Task.isCancelled {
                let sample = await Task.detached { Self.sample(current) }.value
                guard !Task.isCancelled else { return }
                usage = sample
                onSample?(sample)
                try? await Task.sleep(for: LocalAIMonitor.every)
            }
        }
    }

    nonisolated private static func sample(_ record: BrainRecord) -> (cpu: Double, memory: String)? {
        guard BrainRecord.look(record).sameProgram else { return nil }
        let pid = record.pid
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-p", String(pid), "-o", "pcpu=,rss=,pid="]
        let pipe = Pipe()
        ps.standardOutput = pipe
        guard (try? ps.run()) != nil else { return nil }
        let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        ps.waitUntilExit()
        guard let value = ProcessUsage.total(psOutput: output, marker: String(pid),
                                             cores: ProcessInfo.processInfo.activeProcessorCount) else { return nil }
        let memory = ByteCountFormatter.string(fromByteCount: Int64(value.memoryBytes), countStyle: .memory)
        return (value.cpuPercent, memory)
    }
}
