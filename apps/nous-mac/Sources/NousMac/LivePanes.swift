import SwiftUI

/// Reads one Brain route now and every `every` seconds while its screen is open.
@MainActor
final class LiveData: ObservableObject {
    /// Forget what was read (the Brain stopped).
    func clear() { value = nil; problem = nil }

    @Published private(set) var value: JSON?
    @Published private(set) var problem: String?

    func poll(_ path: String, every seconds: UInt64, api: @escaping () -> BrainAPI) async {
        await poll(every: seconds) { try await api().get(path) }
    }

    func poll(every seconds: UInt64, load: @escaping () async throws -> JSON) async {
        while !Task.isCancelled {
            do {
                value = try await load()
                problem = nil
            } catch {
                value = nil
                problem = error.localizedDescription
            }
            try? await Task.sleep(nanoseconds: seconds * 1_000_000_000)
        }
    }
}

/// The shell every live screen shares: the Brain must be running and answering.
private struct LiveScreen<Content: View>: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @StateObject private var data = LiveData()
    let path: String
    let every: UInt64
    /// false: the screen scrolls its own parts.
    var scrolls = true
    @ViewBuilder let content: (JSON) -> Content

    var body: some View {
        Group {
            if let value = data.value {
                if scrolls {
                    ScrollView { content(value).padding(24).frame(maxWidth: .infinity, alignment: .leading) }
                } else {
                    content(value)
                }
            } else if let problem = data.problem {
                Notice(symbol: brain.isRunning ? "exclamationmark.triangle" : "moon.zzz",
                       title: brain.isRunning ? "The Brain is not answering yet" : "The Brain is stopped",
                       message: brain.isRunning ? problem : "Start the Brain from the sidebar to see this.")
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: path) { await data.poll(path, every: every) { app.api } }
    }
}

/// What the running Nous is right now, straight from its Brain.
struct OverviewPane: View {
    private let tiles = [GridItem(.adaptive(minimum: 140), spacing: 12, alignment: .top)]
    private let columns = [GridItem(.adaptive(minimum: 320), spacing: 16, alignment: .top)]

    var body: some View {
        LiveScreen(path: "/local/state", every: 2) { s in
            VStack(alignment: .leading, spacing: 20) {
                let feeling = LiveStateText.feeling(
                    emotions: Dictionary(uniqueKeysWithValues: s["thymos"]["emotions"].fields.map { ($0.key, Double($0.value.text) ?? 0) }),
                    mood: s["mood"].text, baseline: nil)
                PaneHeader(title: s["name"].text.isEmpty ? "Nous" : s["name"].text,
                           subtitle: [s["archetype"].text, s["did"].text].filter { !$0.isEmpty }.joined(separator: " · ")) {
                    FlowLayout(spacing: 8) {
                        Badge(text: feeling.stirred.first.map { $0.level >= LiveStateText.feltThreshold ? $0.name : "calm" } ?? "calm", tint: coral)
                        Badge(text: s["location"].text, tint: .blue)
                        Badge(text: s["grid_name"].text, tint: .green)
                    }
                }
                LazyVGrid(columns: tiles, alignment: .leading, spacing: 12) {
                    StatTile(label: "Goals", value: String(s["telos"]["active_goals"].items.count))
                    StatTile(label: "World size", value: s["aisthesis"]["world_size"].text, caption: "objects seen")
                    StatTile(label: "Percepts", value: s["aisthesis"]["percept_count"].text)
                    StatTile(label: "Deeds", value: s["praxis"]["total_deeds"].text)
                    StatTile(label: "Repertoire", value: s["praxis"]["repertoire_size"].text, caption: "verbs it can use")
                    StatTile(label: "Research", value: s["synopsis"]["count"].text, caption: "digests")
                }
                LiveGridSection()
                LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                    PaneSection(title: "How it feels") {
                        // The Brain's mood is the strongest emotion at 0.20 or more, else the resting mood.
                        InfoRow(label: "Right now", value: feeling.rightNow)
                        if !feeling.byNature.isEmpty { InfoRow(label: "By nature", value: feeling.byNature) }
                        if feeling.stirred.isEmpty {
                            Text("Every emotion is at rest (0.00). They rise when something stirs the Nous — a message, a goal reached, a refusal — and fade back.")
                                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                        ForEach(feeling.stirred, id: \.name) { e in MeterRow(label: e.name.capitalized, value: e.level, tint: coral) }
                    }
                    PaneSection(title: "Goals", trailing: { Text("priority").font(.caption).foregroundStyle(.secondary) }) {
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
                    PaneSection(title: "Personality") {
                        ForEach(["openness", "conscientiousness", "extraversion", "agreeableness", "resilience", "ambition"], id: \.self) { k in
                            MeterRow(label: k.capitalized, value: Double(s["psyche"][k].text) ?? 0, tint: .purple)
                        }
                    }
                    PaneSection(title: "Action") {
                        InfoRow(label: "Total deeds", value: s["praxis"]["total_deeds"].text)
                        InfoRow(label: "Repertoire", value: s["praxis"]["repertoire_size"].text + " verbs")
                        let verbs = s["praxis"]["verb_counts"].fields.map { ($0.key, Double($0.value.text) ?? 0) }.sorted { $0.1 > $1.1 }
                        let top = verbs.first?.1 ?? 1
                        if verbs.isEmpty { Text("No deeds yet.").foregroundStyle(.secondary) }
                        ForEach(verbs.prefix(8), id: \.0) { verb, n in MeterRow(label: verb, value: n / max(top, 1), tint: .green, figure: String(Int(n))) }
                    }
                    PaneSection(title: "Perception") {
                        InfoRow(label: "World size", value: s["aisthesis"]["world_size"].text)
                        InfoRow(label: "Latest percepts", value: s["aisthesis"]["percept_count"].text)
                        let percepts = s["aisthesis"]["percepts"].items
                        if percepts.isEmpty { Text("Nothing perceived yet. Percepts come from the Grid's ticks; a Nous on its own perceives nothing.").font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                        ForEach(Array(percepts.prefix(6).enumerated()), id: \.offset) { _, p in
                            HStack { Text(p["label"].text); Spacer(); Badge(text: p["kind"].text, tint: .teal) }.font(.callout)
                        }
                    }
                    PaneSection(title: "Research") {
                        InfoRow(label: "Digests", value: s["synopsis"]["count"].text)
                        if !s["synopsis"]["latest"].isNull {
                            Text("Latest topic").font(.callout).foregroundStyle(.secondary)
                            Text(s["synopsis"]["latest"]["topic"].text).font(.callout).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                            ForEach(Array(s["synopsis"]["latest"]["key_points"].items.prefix(3).enumerated()), id: \.offset) { _, point in
                                Text("• " + point.text).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                            }
                        } else {
                            Text("No research yet.").font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    PaneSection(title: "Memory highlights") {
                        let rows = s["memory_highlights"].items
                        if rows.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary) }
                        ForEach(Array(rows.enumerated()), id: \.offset) { _, m in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(m["summary"].text).textSelection(.enabled)
                                HStack(spacing: 6) {
                                    Badge(text: m["kind"].text, tint: Palette.kind(m["kind"].text))
                                    Text(ago(m["timestamp"].text)).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// The Grid section wired to this app's Brain.
private struct LiveGridSection: View {
    @EnvironmentObject private var app: AppModel
    var body: some View {
        let app = app
        GridLifeSection { try await app.api.get("/local/grid") }
    }
}

/// The Grid this Nous lives in, read from its Brain's `GET /local/grid` (P-LIVESTATE-02): where it
/// is, its standing, its money and dues as the Grid answered just now, and what it last did there.
struct GridLifeSection: View {
    /// Reads `GET /local/grid` from the Brain.
    let load: () async throws -> JSON
    @StateObject private var data = LiveData()
    private let columns = [GridItem(.adaptive(minimum: 320), spacing: 16, alignment: .top)]

    var body: some View {
        // A stack that is always there, with something in it in every state: a `Group` that is empty
        // until data arrives never runs its `.task`, so the data would never be asked for.
        VStack(alignment: .leading, spacing: 0) {
            switch GridLifeText.section(data.value, problem: data.problem) {
            case .reading: note("Asking the Brain…")
            case .unknown: note("Not known: the Brain did not say. An older Brain cannot, or it is not answering.")
            case .offGrid: note("Not in a Grid. This Nous runs on its own; join a Grid in Settings to see its life there.")
            case .joined:
                let g = data.value ?? .null
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                        PaneSection(title: "In the Grid") {
                            let standing = GridLifeText.standing(g["standing"].isNull ? nil : g["standing"].text)
                            InfoRow(label: "Grid", value: URL(string: g["grid_url"].text)?.host ?? g["grid_url"].text)
                            InfoRow(label: "Civic-DID", value: g["civic_did"].text)
                            InfoRow(label: "Grid tick", value: g["tick"].isNull ? "not heard yet" : g["tick"].text)
                            InfoRow(label: "Standing", value: standing.text, dot: standing.denied ? .red : (g["standing"].isNull ? nil : .green))
                            InfoRow(label: "Balance", value: GridLifeText.balance(g["account"].isNull ? nil : g["account"]["balance_wei"].text))
                            InfoRow(label: "Civic dues", value: GridLifeText.dues(g["dues"].isNull ? nil : g["dues"].items.map { $0["status"].text }))
                        }
                        PaneSection(title: "What it did there") {
                            let acts = g["recent_actions"].items
                            Text(GridLifeText.acts(refused: acts.map { $0["refused"] == .bool(true) }))
                                .font(.callout).foregroundStyle(.secondary)
                            ForEach(Array(acts.reversed().prefix(8).enumerated()), id: \.offset) { _, a in
                                HStack(spacing: 6) {
                                    Text(a["tool"].text).font(.callout.monospaced()).lineLimit(1).truncationMode(.middle)
                                    Spacer(minLength: 4)
                                    Badge(text: a["kind"].text == "own" ? "own" : "grid " + a["kind"].text, tint: a["kind"].text == "own" ? .purple : .teal)
                                    if a["refused"] == .bool(true) { Badge(text: "refused", tint: .red) }
                                }
                            }
                            if !acts.isEmpty {
                                Text("Newest first. Acts it takes when you chat with it; the Grid's law can refuse any of them.")
                                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
            }
        }
        .task { await data.poll(every: 5, load: load) }
    }

    private func note(_ text: String) -> some View {
        PaneSection(title: "Grid") {
            Text(text).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct MeterRow: View {
    let label: String
    let value: Double
    var tint: Color = coral
    var figure: String?

    var body: some View {
        HStack(spacing: 10) {
            // A fixed label column that gives way in a narrow card instead of pushing it wider.
            Text(label).lineLimit(1).truncationMode(.tail).frame(minWidth: 70, idealWidth: 130, maxWidth: 140, alignment: .leading)
            Meter(value: value, tint: tint)
            Text(figure ?? String(format: "%.2f", value)).font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 36, alignment: .trailing)
        }
        .font(.callout)
    }
}

/// The Nous's recent memories, newest first, in full.
struct MemoryPane: View {
    @State private var kind: String?
    @State private var query = ""
    @State private var order = PaneLogic.Order.newest
    private let tiles = [GridItem(.adaptive(minimum: 140), spacing: 12, alignment: .top)]

    var body: some View {
        LiveScreen(path: "/local/memory/recent?limit=100", every: 4) { data in
            let rows = data["memories"].items
            let items = rows.map { PaneLogic.Item(kind: $0["memory_type"].text, text: $0["content"].text + " " + $0["location"].text, weight: Double($0["importance"].text) ?? 0) }
            let shown = PaneLogic.select(items, kind: kind, query: query, order: order)
            let counts = PaneLogic.counts(items.map(\.kind))
            VStack(alignment: .leading, spacing: 20) {
                PaneHeader(title: "Memory", subtitle: "What the Nous has kept, newest first. The \(rows.count) most recent are shown.")
                LazyVGrid(columns: tiles, alignment: .leading, spacing: 12) {
                    StatTile(label: "Memories", value: String(rows.count))
                    StatTile(label: "Average importance", value: items.isEmpty ? "" : String(format: "%.1f", items.map(\.weight).reduce(0, +) / Double(items.count)), caption: "out of 10")
                    StatTile(label: "Reflections", value: String(items.filter { $0.kind == "reflection" }.count), caption: "its own insights")
                    StatTile(label: "Latest", value: rows.first.map { ago($0["created_at"].text) } ?? "", caption: rows.first?["location"].text ?? "")
                }
                if !counts.isEmpty {
                    PaneSection(title: "By kind") {
                        StackedBar(parts: counts.map { ($0.kind, Double($0.count), Palette.kind($0.kind)) })
                    }
                }
                HStack(spacing: 10) {
                    Picker("Kind", selection: $kind) {
                        Text("All").tag(String?.none)
                        ForEach(counts, id: \.kind) { Text($0.kind.capitalized).tag(String?.some($0.kind)) }
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 520)
                    TextField("Search memories", text: $query).textFieldStyle(.roundedBorder).frame(maxWidth: 260)
                    Picker("Order", selection: $order) {
                        Text("Newest").tag(PaneLogic.Order.newest)
                        Text("Most important").tag(PaneLogic.Order.weightiest)
                    }
                    .labelsHidden().frame(width: 150)
                }
                if shown.isEmpty { Text(rows.isEmpty ? "No memories yet." : "No memory matches.").foregroundStyle(.secondary) }
                let groups = order == .newest ? PaneLogic.runs(shown.map { dayHeading(rows[$0]["created_at"].text) })
                    : [(key: "Most important first", positions: Array(shown.indices))]
                ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(group.key).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                        ForEach(group.positions, id: \.self) { p in MemoryRow(m: rows[shown[p]]) }
                    }
                }
            }
        }
    }
}

private struct MemoryRow: View {
    let m: JSON

    var body: some View {
        let importance = Double(m["importance"].text) ?? 0
        HStack(alignment: .top, spacing: 14) {
            RoundedRectangle(cornerRadius: 2).fill(Palette.kind(m["memory_type"].text)).frame(width: 4)
            VStack(alignment: .leading, spacing: 6) {
                Text(m["content"].text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Badge(text: m["memory_type"].text, tint: Palette.kind(m["memory_type"].text))
                    Text([m["location"].text, "tick \(m["tick"].text)", ago(m["created_at"].text)].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 12)
            VStack(alignment: .trailing, spacing: 4) {
                Text(String(format: "%.1f", importance)).font(.callout.monospacedDigit().weight(.medium))
                Meter(value: importance / 10, tint: Palette.kind(m["memory_type"].text), height: 4).frame(width: 60)
                Text("importance").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.12)))
    }
}

/// What the Nous has written down as knowledge.
struct WikiPane: View {
    @State private var kind: String?
    @State private var query = ""
    @State private var selected: String?

    var body: some View {
        LiveScreen(path: "/local/wiki/pages", every: 6, scrolls: false) { data in
            let pages = data["pages"].items
            let items = pages.map { PaneLogic.Item(kind: $0["category"].text, text: $0["title"].text + " " + $0["content"].text, weight: Double($0["confidence"].text) ?? 0) }
            let shown = PaneLogic.select(items, kind: kind, query: query, order: .newest)
            let counts = PaneLogic.counts(items.map(\.kind))
            let current = pages.first { $0["title"].text == selected } ?? shown.first.map { pages[$0] }
            HSplitView {
                VStack(alignment: .leading, spacing: 12) {
                    PaneHeader(title: "Personal Wiki", subtitle: "\(pages.count) pages it has written")
                    TextField("Search pages", text: $query).textFieldStyle(.roundedBorder)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            Chip(text: "All \(pages.count)", on: kind == nil, tint: .secondary) { kind = nil }
                            ForEach(counts, id: \.kind) { c in
                                Chip(text: "\(c.kind.replacingOccurrences(of: "_", with: " ").capitalized) \(c.count)", on: kind == c.kind, tint: Palette.kind(c.kind)) { kind = c.kind }
                            }
                        }
                    }
                    if pages.isEmpty { Text("The personal wiki is empty.").foregroundStyle(.secondary) }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 4) {
                            ForEach(shown, id: \.self) { i in
                                let p = pages[i]
                                Button { selected = p["title"].text } label: {
                                    VStack(alignment: .leading, spacing: 5) {
                                        HStack {
                                            Text(p["title"].text).font(.body.weight(.medium))
                                            Spacer()
                                            Badge(text: p["category"].text, tint: Palette.kind(p["category"].text))
                                        }
                                        Text(p["content"].text).font(.callout).foregroundStyle(.secondary).lineLimit(2)
                                        Meter(value: Double(p["confidence"].text) ?? 0, tint: Palette.kind(p["category"].text), height: 3)
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(current?["title"].text == p["title"].text ? Color.accentColor.opacity(0.14) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(20)
                .frame(minWidth: 300, idealWidth: 360, maxWidth: 460)
                Group {
                    if let p = current { WikiDetail(page: p) } else { Notice(symbol: "book.closed", title: "No page", message: "Choose a page on the left.") }
                }
                .frame(minWidth: 380, maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }
}

private struct Chip: View {
    let text: String
    let on: Bool
    let tint: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(text).font(.callout)
                .padding(.horizontal, 10).padding(.vertical, 4)
                .foregroundStyle(on ? Color.white : Color.primary)
                .background(on ? tint : Color.secondary.opacity(0.12), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

private struct WikiDetail: View {
    let page: JSON

    var body: some View {
        let confidence = Double(page["confidence"].text) ?? 0
        let tint = Palette.kind(page["category"].text)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 8) {
                    Badge(text: page["category"].text, tint: tint)
                    Text("version \(page["version"].text)").font(.caption).foregroundStyle(.secondary)
                }
                Text(page["title"].text).font(.system(size: 28, weight: .semibold)).textSelection(.enabled)
                Text(page["content"].text).font(.body).lineSpacing(4).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                PaneSection(title: "About this page") {
                    HStack(spacing: 10) {
                        Text("Confidence").foregroundStyle(.secondary)
                        Meter(value: confidence, tint: tint)
                        Text("\(Int((confidence * 100).rounded()))%").monospacedDigit()
                    }
                    .font(.callout)
                    InfoRow(label: "Source", value: page["source"].text)
                    InfoRow(label: "Updated", value: ago(page["updated_at"].text))
                    InfoRow(label: "Version", value: page["version"].text)
                }
            }
            .padding(28)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
