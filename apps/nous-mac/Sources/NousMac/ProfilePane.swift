import SwiftUI

let coral = Color(red: 0xC9 / 255, green: 0x64 / 255, blue: 0x42 / 255)

/// Who the Nous is, from its configuration file, computed by the Rust core. Works without a
/// running Brain.
struct ProfilePane: View {
    @EnvironmentObject private var viewer: ViewerModel
    @State private var managingGoals = false

    var body: some View {
        VStack(spacing: 0) {
            if let view = viewer.view {
                HStack {
                    TickControl()
                    Spacer()
                    Button("Manage private goals…") { managingGoals = true }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                Divider()
                NousDetail(view: view)
            } else {
                EmptyState(problem: viewer.problem)
            }
        }
        .sheet(isPresented: $managingGoals) { DurableTelosPanel() }
    }
}

private struct EmptyState: View {
    @EnvironmentObject private var app: AppModel
    let problem: String?

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: problem == nil ? "person.crop.circle.badge.questionmark" : "exclamationmark.triangle")
                .font(.system(size: 44))
                .foregroundStyle(problem == nil ? Color.secondary : coral)
            Text(problem == nil ? "No Nous open" : "This configuration could not be used")
                .font(.title2.weight(.semibold))
            Text(problem ?? "Choose a Nous configuration file to see who it is, what it wants, and how its body changes over time.")
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 440)
                .textSelection(.enabled)
            Button("Choose Nous Configuration…") { app.chooseConfigFile() }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(40)
    }
}

/// Moves the Nous's body forward from birth. Nothing happens to it on the way: no food, no rest.
private struct TickControl: View {
    @EnvironmentObject private var model: ViewerModel

    /// The tick as a whole number, kept inside the range the slider covers.
    private var tickNumber: Binding<Int> {
        Binding(get: { Int(model.tick) }, set: { model.tick = Double(min(max($0, 0), ViewerModel.maxTick)) })
    }

    var body: some View {
        HStack(spacing: 10) {
            Text("Tick").foregroundStyle(.secondary)
            Slider(value: $model.tick, in: 0...Double(ViewerModel.maxTick), step: 1)
                .frame(width: 280)
                .accessibilityLabel("Ticks since birth")
            TextField("Tick", value: tickNumber, format: .number.grouping(.never))
                .textFieldStyle(.roundedBorder)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
                .frame(width: 64)
                .accessibilityLabel("Tick number")
            Stepper("Tick", value: $model.tick, in: 0...Double(ViewerModel.maxTick), step: 1).labelsHidden()
        }
        .help("Ticks since birth, with nothing happening to the Nous")
    }
}

private struct NousDetail: View {
    let view: NousView
    private let columns = [GridItem(.adaptive(minimum: 380), spacing: 16, alignment: .top)]

    var body: some View {
        HSplitView {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Identity(view: view)
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                        BodyState(view: view)
                        Personality(traits: view.personality)
                    }
                    Goals(goals: view.goals)
                    if !view.triggers.isEmpty { Triggers(triggers: view.triggers) }
                }
                .padding(24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minWidth: 520)
            PromptPane(prompt: view.systemPrompt)
                .frame(minWidth: 380)
        }
    }
}

private struct Identity: View {
    let view: NousView

    var body: some View {
        HStack(alignment: .center, spacing: 20) {
            ZStack {
                Circle().fill(LinearGradient(colors: [coral, coral.opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing))
                Text(String(view.name.prefix(1)).uppercased()).font(.system(size: 34, weight: .semibold)).foregroundStyle(.white)
            }
            .frame(width: 76, height: 76)
            VStack(alignment: .leading, spacing: 8) {
                Text(view.name).font(.system(size: 30, weight: .semibold))
                Text([view.archetype, view.birthDate.isEmpty ? "" : "born \(view.birthDate)"].filter { !$0.isEmpty }.joined(separator: " · "))
                    .foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    Badge(text: "mood: \(view.mood)", tint: coral)
                    Badge(text: "feels \(view.emotionalIntensity)", tint: .orange)
                    Badge(text: "speaks \(view.communicationStyle)", tint: .blue)
                }
                if !view.values.isEmpty {
                    HStack(spacing: 6) {
                        Text("Values").font(.caption).foregroundStyle(.secondary)
                        ForEach(view.values, id: \.self) { Badge(text: $0, tint: .green) }
                    }
                }
            }
            Spacer()
        }
        .padding(20)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.secondary.opacity(0.15)))
    }
}

private struct BodyState: View {
    let view: NousView

    var body: some View {
        PaneSection(title: "Body at tick \(String(view.tick))") {
            if let starved = view.starvedAt {
                Label("Left alone, this Nous starves at tick \(String(starved)).", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(coral)
            }
            HStack(alignment: .top, spacing: 28) {
                GaugeList(title: "Needs", gauges: view.needs)
                GaugeList(title: "Drives", gauges: view.drives)
            }
            Divider()
            HStack(spacing: 10) {
                Text("Sense of time").foregroundStyle(.secondary)
                Meter(value: min(view.subjectiveMultiplier / 2, 1), tint: .purple)
                Text(String(format: "%.2f×", view.subjectiveMultiplier)).monospacedDigit()
            }
            .font(.callout)
            Text("1.00 is neutral; curiosity stretches time, boredom shrinks it.").font(.caption).foregroundStyle(.secondary)
            if !view.events.isEmpty {
                DisclosureGroup("Changes so far (\(view.events.count))") {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(view.events.reversed()) { event in
                            Text("tick \(String(event.tick)) · \(event.name) \(event.direction == "rising" ? "rose" : "fell") to \(event.level)")
                                .font(.callout.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 4)
                }
            }
        }
    }
}

/// Three steps — low, med, high. The core reports buckets only, so no finer reading exists.
private struct GaugeList: View {
    let title: String
    let gauges: [NousView.Gauge]

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            ForEach(gauges) { gauge in
                HStack(spacing: 8) {
                    Text(gauge.name).frame(width: 84, alignment: .leading)
                    Steps(filled: filled(gauge.level))
                    Text(gauge.level).foregroundStyle(.secondary).frame(width: 36, alignment: .leading)
                }
                .font(.callout)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(gauge.name): \(gauge.level)")
            }
        }
    }

    private func filled(_ level: String) -> Int {
        switch level {
        case "high": return 3
        case "med", "medium": return 2
        default: return 1
        }
    }
}

private struct Steps: View {
    let filled: Int
    var tint: Color = coral
    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<3, id: \.self) { step in
                Capsule().fill(step < filled ? tint : Color.secondary.opacity(0.2)).frame(width: 16, height: 6)
            }
        }
    }
}

private struct Goals: View {
    let goals: [NousView.Goal]

    var body: some View {
        PaneSection(title: "Goals", trailing: { Text("\(goals.count) · priority").font(.caption).foregroundStyle(.secondary) }) {
            if goals.isEmpty {
                Text("No goals.").foregroundStyle(.secondary)
            }
            ForEach(goals) { goal in
                HStack(alignment: .center, spacing: 12) {
                    Badge(text: goal.horizon.replacingOccurrences(of: "_", with: "-"), tint: horizonTint(goal.horizon))
                        .frame(width: 104, alignment: .leading)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(goal.description)
                        if goal.domain == "economic" {
                            Text("standing economic target").font(.caption).foregroundStyle(coral)
                        }
                    }
                    Spacer(minLength: 12)
                    Meter(value: goal.priority, tint: horizonTint(goal.horizon)).frame(width: 90)
                    Text(String(format: "%.1f", goal.priority)).font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 26, alignment: .trailing)
                }
                .padding(.vertical, 2)
            }
        }
    }

    private func horizonTint(_ h: String) -> Color {
        h.hasPrefix("short") ? .green : h.hasPrefix("medium") ? .blue : .purple
    }
}

private struct Personality: View {
    let traits: [NousView.Trait]

    var body: some View {
        PaneSection(title: "Personality") {
            ForEach(traits) { trait in
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 10) {
                        Text(trait.dimension.capitalized).frame(width: 150, alignment: .leading)
                        Steps(filled: trait.level == "high" ? 3 : trait.level == "medium" ? 2 : 1, tint: .purple)
                        Text(trait.level).foregroundStyle(.secondary)
                    }
                    Text(trait.description).font(.caption).foregroundStyle(.secondary)
                }
                .font(.callout)
            }
        }
    }
}

private struct Triggers: View {
    let triggers: [NousView.Trigger]

    var body: some View {
        PaneSection(title: "What moves it") {
            ForEach(triggers) { trigger in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(trigger.emotion.capitalized).frame(width: 110, alignment: .leading)
                    HStack(spacing: 6) { ForEach(trigger.words, id: \.self) { Badge(text: $0, tint: Palette.kind(trigger.emotion)) } }
                }
                .font(.callout)
            }
        }
    }
}

private struct PromptPane: View {
    let prompt: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("System prompt").font(.headline)
                    Text("Who the Nous is, sent with every model call at this tick · ≈\(ChatContext.tokens(ChatContext.length(prompt))) tokens")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(prompt, forType: .string)
                } label: { Label("Copy", systemImage: "doc.on.doc") }
            }
            .padding(16)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(prompt.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                        if line.hasPrefix("## ") {
                            Text(String(line.dropFirst(3))).font(.system(.callout, design: .monospaced).weight(.semibold))
                                .foregroundStyle(coral).padding(.top, 10)
                        } else {
                            Text(line.isEmpty ? " " : line).font(.system(.callout, design: .monospaced))
                                .foregroundStyle(line.hasPrefix("- ") || line.hasPrefix("  - ") ? Color.primary : Color.primary.opacity(0.85))
                        }
                    }
                }
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
            }
        }
        .background(Color(nsColor: .textBackgroundColor))
    }
}
