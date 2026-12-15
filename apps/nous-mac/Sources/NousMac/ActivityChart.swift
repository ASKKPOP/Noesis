import Charts
import SwiftUI

struct ActivityChart: View {
    @EnvironmentObject private var app: AppModel
    let day: ActivityDay
    let current: String
    let balance: String
    let usage: JSON?
    let dues: [JSON]
    let source: String
    @State private var topic = ActivityDay.Topic.all

    var body: some View {
        MyNousCard(title: "Nous Activity · Last 24 hours", action: "Open Works", open: { app.openDetail(.works) }) {
            Label(current, systemImage: "waveform").lineLimit(2)
            Chart(day.hours.indices, id: \.self) { hour in
                AreaMark(x: .value("Hour", hour), y: .value("Records", day.hours[hour]))
                    .foregroundStyle(.teal.opacity(0.2))
                LineMark(x: .value("Hour", hour), y: .value("Records", day.hours[hour]))
                    .foregroundStyle(.teal)
                PointMark(x: .value("Hour", hour), y: .value("Records", day.hours[hour]))
                    .foregroundStyle(.teal).symbolSize(10)
            }
            .chartYScale(domain: 0...max(1, day.hours.max() ?? 0))
            .chartXAxis {
                AxisMarks(values: [0, 5, 11, 17, 23]) { value in
                    AxisGridLine()
                    AxisValueLabel {
                        if let i = value.as(Int.self) {
                            Text(i == 23 ? "Now" : i == 0 ? "24h ago" : "\(23 - i)h")
                        }
                    }
                }
            }
            .frame(height: 122)
            Text("Hourly records · Saved chat replies + \(source). A reply can also create a memory.")
                .font(.caption).foregroundStyle(.secondary)
            HStack {
                Text("24h chat text ≈ \(day.inputTokens) tokens in · \(day.outputTokens) out")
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
                    Text("p53 means Grid period 53. These periods are separate from the 24-hour chart and AI fees.")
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
