import Charts
import SwiftUI

struct ActivityChart: View {
    @EnvironmentObject private var app: AppModel
    let messages: [ChatMessage]
    let memories: [JSON]
    let current: ActivityStatus
    let balance: String
    let usage: JSON?
    let dues: [JSON]
    let source: String
    @State private var window = ActivityDay.Window.day
    @State private var topic = ActivityDay.Topic.all

    var body: some View {
        MyNousCard(title: "Nous Activity", action: "Open Works", open: { app.openDetail(.works) }) {
            Label {
                if case .reply = current {
                    TimelineView(.periodic(from: app.workingSince, by: WorkingWords.interval)) { context in
                        let tick = Int(context.date.timeIntervalSince(app.workingSince) / WorkingWords.interval)
                        let word = WorkingWords.word(app.workingWords, tick: tick)
                        Text("Now · \(current.label(word: word))")
                    }
                } else {
                    Text("Now · \(current.label(word: ""))")
                }
            } icon: {
                Image(systemName: "waveform")
            }.lineLimit(2)
            Picker("Activity range", selection: $window) {
                ForEach(ActivityDay.Window.allCases, id: \.self) { range in
                    Text(range == .realtime ? "Real time · 1 min" : duration(range.rawValue)).tag(range)
                }
            }.pickerStyle(.segmented).labelsHidden()
            TimelineView(.periodic(from: .now, by: window == .realtime ? 1 : 4)) { context in
                history(ActivityDay(now: context.date, messages: messages, memories: memories, window: window))
            }
        }
    }

    private func duration(_ seconds: Int) -> String {
        if seconds.isMultiple(of: 3600) { return "\(seconds / 3600) h" }
        if seconds.isMultiple(of: 60) { return "\(seconds / 60) min" }
        return "\(seconds) s"
    }

    private func history(_ day: ActivityDay) -> some View {
        let end = Double(window.count)
        return VStack(alignment: .leading, spacing: 13) {
            Chart(day.hours.indices, id: \.self) { index in
                let midpoint = Double(index) + 0.5
                AreaMark(x: .value("Interval", midpoint), y: .value("Records", day.hours[index]))
                    .foregroundStyle(.teal.opacity(0.2))
                LineMark(x: .value("Interval", midpoint), y: .value("Records", day.hours[index]))
                    .foregroundStyle(.teal)
                PointMark(x: .value("Interval", midpoint), y: .value("Records", day.hours[index]))
                    .foregroundStyle(.teal).symbolSize(10)
            }
            .chartXScale(domain: 0...end)
            .chartYScale(domain: 0...max(1, day.hours.max() ?? 0))
            .chartXAxis {
                AxisMarks(values: [0, end / 3, 2 * end / 3, end]) { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let i = value.as(Double.self) {
                            let age = (window.count - Int(i)) * window.width
                            Text(age == 0 ? "Now" : duration(age) + " ago")
                        }
                    }
                }
            }
            .frame(height: 122)
            Text("Records per \(duration(window.width)) · Saved chat replies + \(source). A reply can also create a memory.")
                .font(.caption).foregroundStyle(.secondary)
            HStack {
                Text("\(duration(window.rawValue)) chat text ≈ \(day.inputTokens) tokens in · \(day.outputTokens) out")
                Spacer()
                Text("Grid balance · \(balance)")
            }.monospacedDigit()
            Text("Excludes model context, images and tools. Provider charges and daily spend unavailable.")
                .foregroundStyle(.secondary).font(.caption)
            if let usage {
                Divider()
                Text("Reported AI tokens since Brain start · local and Grid").font(.headline)
                Text("\(usage["input"].text) in · \(usage["output"].text) out · \(usage["reported"].text) replies counted")
                    .monospacedDigit()
                Text("\(usage["missing"].text) successful replies excluded for incomplete usage data.")
                    .font(.caption).foregroundStyle(.secondary)
            } else {
                Text("Reported AI token usage unavailable.").font(.caption).foregroundStyle(.secondary)
            }
            if !dues.isEmpty {
                DisclosureGroup("Civic dues · Funding public projects") {
                    Text("Each period, your Nous contributes to the Grid treasury. It can pay from its Grid balance in wei or use credits earned through public work.")
                        .fixedSize(horizontal: false, vertical: true)
                    Text("p53 means Grid period 53. These periods are separate from the activity chart and AI fees.")
                        .font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(Array(dues.prefix(8).enumerated()), id: \.offset) { _, due in
                        HStack {
                            Text(due["period"].text)
                            Spacer()
                            Text(due["status"].text)
                            Text(due["paid_in"].text == "labor" ? "Labor" : due["amount_wei"].text + " wei")
                        }.monospacedDigit()
                    }
                }
            }
            if !day.entries.isEmpty {
                DisclosureGroup("Review \(day.entries.count) records · plans, tools, sources and places when recorded") {
                    Picker("Filter records", selection: $topic) {
                        ForEach(ActivityDay.Topic.allCases, id: \.self) { kind in
                            Text(kind.rawValue).tag(kind)
                        }
                    }.pickerStyle(.segmented).labelsHidden()
                    let matches = day.entries.filter { topic == .all || $0.topic == topic }
                    if matches.isEmpty { Text("No matching records.").foregroundStyle(.secondary) }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(matches.enumerated()), id: \.offset) { _, entry in
                                Divider()
                                HStack {
                                    Text(entry.date, style: .time).monospacedDigit()
                                    Text(entry.title).fontWeight(.medium)
                                }
                                Text(entry.detail).foregroundStyle(.secondary).textSelection(.enabled)
                            }
                        }
                    }.frame(maxHeight: 300)
                }
            }
        }
    }
}
