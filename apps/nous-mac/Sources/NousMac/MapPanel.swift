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
                if let s = browser.panel {
                    gridSection(s)
                    Divider()
                    borderSection(s)
                    if s["load"].text == "ok" {
                        Divider()
                        wingsSection(s)
                        if s["passed"] == .bool(true) {
                            Divider()
                            roomsSection(s)
                        }
                        if !s["cameras"].items.isEmpty || !s["grids"].items.isEmpty {
                            Divider()
                            viewSection(s)
                        }
                    }
                } else {
                    InspectorSection("Map") {
                        Text(browser.loading ? "Opening the map…" : "This page has no map panel. Go back to the map to see it.")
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
                if b["canShow"] == .bool(true) { Button("Show your DID") { send(.show) }.buttonStyle(.borderedProminent) }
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

    private func roomsSection(_ s: JSON) -> some View {
        let inside = s["inside"].text
        return InspectorSection("Look inside") {
            Button { send(.enter(nil)) } label: { Label("Overview", systemImage: "scope") }
                .buttonStyle(.bordered).tint(inside.isEmpty ? .accentColor : nil)
            if s["rooms"].items.isEmpty { Text("No room is open to you yet.").font(.caption).foregroundStyle(.secondary) }
            ForEach(Array(s["rooms"].items.enumerated()), id: \.offset) { _, r in
                Button { send(.enter(r["id"].text)) } label: {
                    HStack {
                        Text(r["label"].text).font(.callout).lineLimit(1)
                        Spacer()
                        if r["id"].text == inside { Image(systemName: "eye").foregroundStyle(.blue) }
                    }
                }
                .buttonStyle(.plain)
            }
        }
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

    private func choice(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(.callout) }
            .buttonStyle(.bordered)
            .tint(on ? .accentColor : nil)
    }

    private func builtText(_ w: JSON) -> String {
        let sold = Int(w["buildYourself"].text) ?? 0
        return sold > 0 ? "\(w["built"].text) · \(sold) empty" : w["built"].text
    }

    private func borderTitle(_ at: String) -> String {
        switch at {
        case "visitor": return "Visitor pass"
        case "citizen": return "Citizen"
        case "checking": return "Checking your DID…"
        case "signin": return "Sign in to show your DID"
        case "refused": return "Not let in"
        default: return "At the border"
        }
    }

    private func send(_ c: MapBridge.Command) { browser.web.evaluateJavaScript(c.script) }

    private func openPage(_ path: String) {
        guard let base = browser.current ?? URL(string: app.settings.mapURL) else { return }
        browser.open(MapBrowser.page(path, on: base))
    }
}
