import SwiftUI

/// The panel beside the Map (D-APP-11): what the Portal's map panel shows — the Grid, its Immigration Center, the
/// wings as built, the rooms past the border, the camera, the Grids and the labels — drawn the way the Chat panel
/// is. Everything comes from the map page itself (MapBridge); pressing a button tells the page.
struct MapPanel: View {
    @EnvironmentObject private var app: AppModel
    @ObservedObject var browser: MapBrowser
    @State private var query = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                viewSwitch
                Divider()
                if let s = browser.panel {
                    gridSection(s)
                    Divider()
                    borderSection(s)
                    Divider()
                    populationSection(s)
                    if s["passed"] == .bool(true), s["grid"].text.lowercased() == "genesis" {
                        PulseSocial(place: browser.avatarRoom ?? "")
                    }
                    if s["load"].text == "ok" {
                        Divider()
                        buildSection(s)
                        Divider()
                        wingsSection(s)
                    }
                    Divider()
                    lawsSection(s)
                    if s["load"].text == "ok" {
                        if !s["cameras"].items.isEmpty || !s["grids"].items.isEmpty {
                            Divider()
                            viewSection(s)
                        }
                    }
                } else if MapBridge.isGuide(browser.current) {
                    if let room = browser.avatarRoom {
                        PulseSocial(place: room)
                        Divider()
                    }
                    InspectorSection("Guide map") {
                        Text("Show your digital passport at Immigration. Choose City Hall or search for a room, then select Start navigation in the lower right. The guide previews the route across floors and wings. Directions to private homes end at the door.")
                            .font(.callout).fixedSize(horizontal: false, vertical: true)
                        Text("Population, laws and build status are on the 3D station.").font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    InspectorSection("Map") {
                        Text(browser.loading ? "Opening the map…" : "This page has no map panel. Choose the 3D station or the guide map above.")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(18)
        }
        .frame(width: 300)
        .background(Color(nsColor: .windowBackgroundColor))
    }

    // MARK: Sections

    /// The two ways to see the Grid: the 3D station (with this panel's facts) and the crew's flat guide map.
    private var viewSwitch: some View {
        let guide = MapBridge.isGuide(browser.current)
        return InspectorSection("View") {
            HStack(spacing: 8) {
                choice("3D station", on: !guide) { openStation() }
                choice("2D guide map", on: guide) { openGuide() }
            }
        }
    }

    private func openStation() {
        guard let address = URL(string: app.settings.mapURL.trimmingCharacters(in: .whitespaces)) else { return }
        browser.open(MapBridge.appURL(address))
    }

    private func openGuide() {
        guard let base = browser.current ?? URL(string: app.settings.mapURL) else { return }
        browser.open(MapBridge.guideURL(on: base))
    }

    private func gridSection(_ s: JSON) -> some View {
        InspectorSection("Grid \(s["grid"].text)") {
            let ok = s["load"].text == "ok"
            Row(symbol: "globe", title: ok ? "As built by the crew" : s["load"].text == "loading" ? "Loading the Grid…" : "Not loaded",
                detail: s["commit"].text, dot: ok ? .green : s["load"].text == "loading" ? .secondary : coral)
            if !s["checks"].isNull {
                Row(symbol: "checkmark.seal", title: "Checks", detail: "\(s["checks"]["total"].text) · \(s["checks"]["failed"].text) failed",
                    dot: s["checks"]["failed"].text == "0" ? .green : .orange)
            }
            if !s["why"].text.isEmpty { Text(s["why"].text).font(.caption).foregroundStyle(.secondary) }
        }
    }

    private func borderSection(_ s: JSON) -> some View {
        let b = s["border"]
        let passed = s["passed"] == .bool(true)
        return InspectorSection("Immigration Center") {
            Row(symbol: passed ? "checkmark.shield" : "shield", title: borderTitle(b["at"].text), detail: "",
                dot: passed ? .green : b["at"].text == "refused" ? coral : .secondary)
            if !b["status"].text.isEmpty {
                Text(b["status"].text).font(.callout).fixedSize(horizontal: false, vertical: true)
            }
            if !b["description"].text.isEmpty, !passed {
                Text(b["description"].text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            if !b["polis"].text.isEmpty { Row(symbol: "building.columns", title: "Polis", detail: b["polis"].text) }
            if !b["nous"].isNull { Row(symbol: "person.2", title: "Nous here", detail: b["nous"].text) }
            if !b["laws"].items.isEmpty {
                Text("Laws").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(b["laws"].items.map(\.text).joined(separator: " · ")).font(.caption).fixedSize(horizontal: false, vertical: true)
            }
            if !b["zones"].items.isEmpty {
                Text("Zones").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                FlowLayout(spacing: 6, lineSpacing: 6) {
                    ForEach(Array(b["zones"].items.enumerated()), id: \.offset) { i, z in Badge(text: z.text, tint: Palette.at(i)) }
                }
            }
            if !b["land"].isNull {
                let parcels = Double(b["land"]["parcels"].text) ?? 0, built = Double(b["land"]["built"].text) ?? 0
                Text("Land: \(b["land"]["parcels"].text) parcels · \(b["land"]["built"].text) built · \(b["land"]["forSale"].text) for sale")
                    .font(.caption).foregroundStyle(.secondary)
                StackedBar(parts: [("built", built, .green), ("empty", max(0, parcels - built), Color.secondary.opacity(0.35))], legend: false)
            }
            HStack {
                TextField("Search laws, zones, Nous", text: $query)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { send(.search(String(query.prefix(80)))) }
            }
            if !b["search"].isNull { searchHits(b["search"]) }
            HStack(spacing: 8) {
                if b["canShow"] == .bool(true) { Button("Show passport") { send(.show) }.buttonStyle(.borderedProminent) }
                if b["at"].text == "signin" { Button("Sign in") { app.pane = .grid } }
                if b["at"].text == "visitor", s["grid"].text == "genesis" {
                    Button("Apply for citizenship") { openPage("/apply/genesis") }
                }
            }
            if !passed {
                Text("Rooms, prices and owners open past the border.").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func searchHits(_ h: JSON) -> some View {
        let all = h["laws"].items.map { ("Law", $0.text) } + h["zones"].items.map { ("Zone", $0.text) } + h["nous"].items.map { ("Nous", $0.text) }
        return VStack(alignment: .leading, spacing: 4) {
            if all.isEmpty { Text("Nothing found for “\(h["q"].text)”.").font(.caption).foregroundStyle(.secondary) }
            ForEach(Array(all.enumerated()), id: \.offset) { _, x in
                HStack { Badge(text: x.0, tint: .blue); Text(x.1).font(.caption).lineLimit(2) }
            }
        }
    }

    private func wingsSection(_ s: JSON) -> some View {
        let wings = s["wings"].items
        let passed = s["passed"] == .bool(true)
        return InspectorSection("Wings") {
            StackedBar(parts: wings.enumerated().map { i, w in (w["id"].text, Double(w["parcels"].text) ?? 0, Palette.at(i)) }, legend: false)
            ForEach(Array(wings.enumerated()), id: \.offset) { i, w in
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2).fill(Palette.at(i)).frame(width: 10, height: 10)
                    Text(w["id"].text).frame(width: 28, alignment: .leading)
                    Text(w["zone"].text).foregroundStyle(.secondary)
                    Spacer()
                    Text(w["parcels"].text).monospacedDigit()
                    Text(passed ? builtText(w) : "—").monospacedDigit().foregroundStyle(.secondary).frame(width: 74, alignment: .trailing)
                }
                .font(.callout)
            }
            Text("Parcels, then rooms built\(passed ? "" : " (shown past the border)").").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func populationSection(_ s: JSON) -> some View {
        let p = s["facts"]["population"]
        return InspectorSection("Population") {
            if p.isNull {
                Text("The Grid's census could not be read just now.").font(.caption).foregroundStyle(.secondary)
            } else {
                Row(symbol: "person.badge.shield.checkmark", title: "Citizens", detail: p["citizens"].text.isEmpty ? "—" : p["citizens"].text)
                Row(symbol: "sparkles", title: "Nous registered", detail: p["nousRegistered"].text.isEmpty ? "—" : p["nousRegistered"].text)
                Row(symbol: "figure.walk", title: "Nous in the world now", detail: p["nousNow"].text.isEmpty ? "—" : p["nousNow"].text,
                    dot: (Int(p["nousNow"].text) ?? 0) > 0 ? .green : .secondary)
                if !p["approved"].isNull { Row(symbol: "checkmark.rectangle.stack", title: "Registrations approved", detail: p["approved"].text) }
                Text("Citizens are people with a Civic-DID; Nous are the minds that live and work here.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func buildSection(_ s: JSON) -> some View {
        let b = s["build"]
        let parcels = Double(b["parcels"].text) ?? 0, built = Double(b["built"].text) ?? 0
        let failed = Int(b["failed"].text) ?? 0
        return InspectorSection("Build status") {
            Row(symbol: "hammer", title: "Last land", detail: landed(b["landedAt"].text))
            Row(symbol: "checkmark.seal", title: "Checks", detail: "\(b["checks"].text) · \(b["failed"].text) failed", dot: failed == 0 ? .green : coral)
            if parcels > 0 {
                Row(symbol: "square.grid.3x3", title: "Rooms built", detail: "\(b["built"].text) of \(b["parcels"].text)")
                StackedBar(parts: [("built", built, .green), ("empty", max(0, parcels - built), Color.secondary.opacity(0.35))], legend: false)
                Row(symbol: "tag", title: "For sale", detail: b["forSale"].text)
            }
            Text("The Grid Builder Crew lands work in passes; every part is checked before it lands (commit \(b["commit"].text)).")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func lawsSection(_ s: JSON) -> some View {
        let laws = s["facts"]["laws"]
        let police = s["facts"]["police"]
        let titles = s["border"]["laws"].items.map(\.text).joined(separator: " · ")
        return InspectorSection("Laws and Police") {
            if laws.isNull {
                Text(s["passed"] == .bool(true) ? "The law book could not be read just now." : "The law book opens past the border. In force: \(titles).")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Array(laws.items.enumerated()), id: \.offset) { _, law in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(law["title"].text).font(.callout.weight(.semibold))
                        Spacer()
                        if !law["severity"].text.isEmpty { Badge(text: law["severity"].text, tint: severityTint(law["severity"].text)) }
                    }
                    if !law["description"].text.isEmpty {
                        Text(law["description"].text).font(.caption).fixedSize(horizontal: false, vertical: true)
                    }
                    lawLine("When", law["when"].text)
                    lawLine("Then", law["then"].text)
                    lawLine("If broken", law["sanction"].text)
                }
                .padding(10)
                .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            }
            if !police.isNull {
                Row(symbol: "shield.lefthalf.filled", title: "Police", detail: "\(police["complaints"].text) complaints · \(police["sanctions"].text) sanctions",
                    dot: police["sanctions"].text == "0" ? .green : .orange)
                Text("The Police take complaints and apply the sanction a law names; every step is on the Grid's audit chain.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            Text("“When” and “Then” say what the Grid enforces, read from the law itself.")
                .font(.caption2).foregroundStyle(.tertiary).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func lawLine(_ label: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(label).font(.caption.weight(.semibold)).foregroundStyle(.secondary).frame(width: 62, alignment: .leading)
            Text(text).font(.caption).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func severityTint(_ s: String) -> Color {
        switch s {
        case "info": return .blue
        case "warning", "minor": return .orange
        case "major", "critical": return coral
        default: return .secondary
        }
    }

    private func landed(_ iso: String) -> String {
        guard let d = ISO8601DateFormatter.withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "—" }
        return RelativeDateTimeFormatter().localizedString(for: d, relativeTo: Date())
    }

    private func viewSection(_ s: JSON) -> some View {
        InspectorSection("View") {
            if !s["cameras"].items.isEmpty {
                Text("Camera").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                FlowLayout(spacing: 6, lineSpacing: 6) {
                    ForEach(Array(s["cameras"].items.enumerated()), id: \.offset) { _, c in
                        choice(c["label"].text, on: s["camera"].text == c["key"].text) { send(.camera(c["key"].text)) }
                    }
                }
            }
            if !s["grids"].items.isEmpty {
                Text("Grids").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                FlowLayout(spacing: 6, lineSpacing: 6) {
                    ForEach(Array(s["grids"].items.enumerated()), id: \.offset) { _, g in
                        choice(g["label"].text, on: s["aim"].text == g["id"].text) { send(.grid(g["id"].text)) }
                    }
                }
                if !s["forming"].text.isEmpty { Text(s["forming"].text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }
            Toggle("Labels", isOn: Binding(get: { s["labels"] == .bool(true) }, set: { _ in send(.labels) }))
            Text(s["renderer"].text == "bevy" ? "Drag to turn · right-drag or Shift-drag to move · scroll to zoom · arrows move the map"
                 : "Arrows (on screen or the arrow keys) move the map")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Helpers

    /// A choice button; the one in use is filled, so it is plain which is on.
    @ViewBuilder private func choice(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        if on {
            // a checkmark too: a filled button turns grey in a window that is not in front
            Button(action: action) { Label(title, systemImage: "checkmark").font(.callout) }.buttonStyle(.borderedProminent)
        } else {
            Button(action: action) { Text(title).font(.callout) }.buttonStyle(.bordered)
        }
    }

    private func builtText(_ w: JSON) -> String {
        let sold = Int(w["buildYourself"].text) ?? 0
        return sold > 0 ? "\(w["built"].text) · \(sold) empty" : w["built"].text
    }

    private func borderTitle(_ at: String) -> String {
        switch at {
        case "visitor": return "Visitor"
        case "citizen": return "Citizen"
        case "checking": return "Checking your passport…"
        case "signin": return "Sign in to show your passport"
        case "refused": return "Entry declined"
        default: return "At the border"
        }
    }

    private func send(_ c: MapBridge.Command) { browser.web.evaluateJavaScript(c.script) }

    private func openPage(_ path: String) {
        guard let base = browser.current ?? URL(string: app.settings.mapURL) else { return }
        browser.open(MapBrowser.page(path, on: base))
    }
}

private extension ISO8601DateFormatter {
    static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
}
