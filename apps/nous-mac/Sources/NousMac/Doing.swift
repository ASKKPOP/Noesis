import Charts
import SwiftUI

private extension JSON {
    var countValue: Int? {
        guard case .number(let value) = self, value >= 0 else { return nil }
        return Int(exactly: value)
    }
}

extension ActivityStatus {
    // P-DOING-03. Only live signals can describe work in progress.
    static func now(running: Bool, replying: Bool, stopping: Bool, step: LiveStep?, activity: JSON) -> Self {
        let chat = resolve(running: running, replying: replying, stopping: stopping, step: step, goal: nil)
        if !running || (replying && chat != .reply) { return chat }
        func active(_ key: String) -> Bool { (activity[key]["active"].countValue ?? 0) > 0 }
        if active("construction") { return .detail("Sending a construction request") }
        if active("social") { return .detail("Checking relationships or messages") }
        if active("tools") { return .detail("Running a tool") }
        if active("inference") { return replying ? .reply : .detail("Thinking") }
        if replying { return .reply }
        if active("grid") { return .detail("Communicating with the Grid") }
        let available = ["inference", "tools", "grid", "social", "construction"].allSatisfy {
            activity[$0]["active"].countValue != nil
        }
        return .detail(available ? "Idle" : "Activity unavailable")
    }
}

struct BusySample {
    let uptime: Int
    let busy: Int

    // P-DOING-04. Ignore restarts, missing polls and impossible counter deltas.
    func percent(since previous: Self) -> Double? {
        let elapsed = uptime - previous.uptime
        let work = busy - previous.busy
        guard (1...3000).contains(elapsed), (0...elapsed).contains(work) else { return nil }
        return 100 * Double(work) / Double(elapsed)
    }
}

extension BusySample {
    init?(_ data: JSON) {
        guard let uptime = data["uptime_ms"].countValue, let busy = data["busy_ms"].countValue,
              busy <= uptime else { return nil }
        self.init(uptime: uptime, busy: busy)
    }
}

struct BusyHistory {
    struct Interval: Identifiable {
        let id: Date
        let start: Date
        let percent: Double
    }

    private var previous: BusySample?
    private(set) var intervals: [Interval] = []

    mutating func append(_ data: JSON, at date: Date) {
        let sample = BusySample(data)
        defer { previous = sample }
        intervals.removeAll { date.timeIntervalSince($0.id) >= 60 || $0.id > date }
        guard let sample, let previous, let value = sample.percent(since: previous) else { return }
        let start = date.addingTimeInterval(-Double(sample.uptime - previous.uptime) / 1000)
        intervals.append(Interval(id: date, start: start, percent: value))
    }
}

struct BusyChart: View {
    let history: BusyHistory
    let now: Date
    let available: Bool

    var body: some View {
        let start = now.addingTimeInterval(-60)
        Chart(history.intervals) { interval in
            RectangleMark(xStart: .value("Start", interval.start), xEnd: .value("End", interval.id),
                          yStart: .value("Baseline", 0.0), yEnd: .value("Busy %", interval.percent))
                .foregroundStyle(.teal)
            PointMark(x: .value("Time", interval.id), y: .value("Busy %", interval.percent))
                .foregroundStyle(.teal).symbolSize(9)
        }
        .chartXScale(domain: start...now)
        .chartYScale(domain: 0...100)
        .chartYAxis {
            AxisMarks(values: [0, 25, 50, 75, 100]) { value in
                AxisGridLine()
                AxisValueLabel { if let n = value.as(Int.self) { Text("\(n)%") } }
            }
        }
        .chartXAxis {
            AxisMarks(values: [60, 40, 20, 0].map { now.addingTimeInterval(-Double($0)) }) { value in
                AxisGridLine()
                AxisValueLabel {
                    if let date = value.as(Date.self) {
                        let age = Int(now.timeIntervalSince(date).rounded())
                        Text(age == 0 ? "Now" : age == 60 ? "1 min ago" : "\(age) s ago")
                    }
                }
            }
        }
        .chartPlotStyle { $0.clipped() }
        .overlay {
            if history.intervals.isEmpty { Text(available ? "Waiting for activity samples…" : "Live measurements unavailable").foregroundStyle(.secondary) }
        }
        .frame(height: 122)
    }
}

struct DoingNow: View {
    @EnvironmentObject private var app: AppModel
    let running: Bool
    let activity: JSON
    let process: (cpu: Double, memory: String)?

    var body: some View {
        let current = ActivityStatus.now(running: running, replying: app.waitingForReply, stopping: app.stopping,
                                         step: app.liveSteps.last, activity: activity)
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Now", systemImage: "waveform").foregroundStyle(.teal)
                if current == .reply {
                    TimelineView(.periodic(from: app.workingSince, by: WorkingWords.interval)) { context in
                        let tick = Int(context.date.timeIntervalSince(app.workingSince) / WorkingWords.interval)
                        Text(WorkingWords.word(app.workingWords, tick: tick) + "…")
                    }
                } else {
                    Text(current.label(word: ""))
                }
            }.font(.headline)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 16, alignment: .leading)],
                      alignment: .leading, spacing: 12) {
                metric("AI inference", summary("inference"))
                metric("Last request · average output", rate)
                metric("Tool execution", summary("tools"))
                metric("Grid requests", summary("grid"))
                metric("Relationships & messages", summary("social"))
                metric("Construction", summary("construction"))
                metric("Brain CPU", process.map { String(format: "%.1f%%", $0.cpu) } ?? "—")
                metric("Brain memory", process?.memory ?? "—")
            }
        }
        .monospacedDigit()
    }

    private func metric(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.callout.weight(.medium)).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var rate: String {
        guard case .number(let value) = activity["inference"]["tokens_per_second"], value.isFinite, value >= 0 else {
            return "—"
        }
        return String(format: "%.2f tokens/s", value)
    }

    private func summary(_ key: String) -> String {
        let row = activity[key]
        guard let active = row["active"].countValue else { return "—" }
        if active > 0 {
            return "\(active) active · " + duration(row["elapsed_ms"])
        }
        guard let age = row["age_ms"].countValue else { return "Idle" }
        let since = Duration.milliseconds(age).formatted(
            .units(allowed: [.hours, .minutes, .seconds], width: .narrow, maximumUnitCount: 1))
        return "Last " + duration(row["last_ms"]) + " · " + since + " ago"
    }

    private func duration(_ value: JSON) -> String {
        guard let ms = value.countValue else { return "—" }
        if ms == 0 { return "<1 ms" }
        return ms < 1000 ? "\(ms) ms" : String(format: "%.1f s", Double(ms) / 1000)
    }
}
