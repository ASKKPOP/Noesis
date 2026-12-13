import SwiftUI

/// The three worlds shown by the Portal map. Genesis is the only chartered Grid today.
enum DesktopGrid: String, CaseIterable, Identifiable {
    case genesis = "Genesis"
    case moon = "Moon"
    case mars = "Mars"

    var id: Self { self }

    // P-MACGRID-01
    var hasCivicSections: Bool { self == .genesis }
}

struct GridPicker: View {
    @Binding var selection: DesktopGrid

    var body: some View {
        Picker("Grid", selection: $selection) {
            ForEach(DesktopGrid.allCases) { grid in
                Text(grid.rawValue).tag(grid)
            }
        }
    }
}

enum GridSection: String, CaseIterable, Identifiable {
    case genesis, civicMap = "civic-map", polis, marketplace, library, projects

    var id: String { rawValue }

    var title: String {
        switch self {
        case .genesis: "Genesis"
        case .civicMap: "Civic Map"
        case .polis: "Polis"
        case .marketplace: "Marketplace"
        case .library: "Library"
        case .projects: "Projects"
        }
    }
}

struct GridExplorerPane: View {
    @EnvironmentObject private var app: AppModel
    @State private var section = GridSection.genesis

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                GridPicker(selection: $app.selectedGrid).fixedSize()
                Spacer()
            }
            .padding(12)
            Divider()
            if app.selectedGrid.hasCivicSections {
                civicSections
            } else {
                Notice(symbol: "globe", title: app.selectedGrid.rawValue,
                       message: "Awaiting charter. Civic services are available in Genesis.")
            }
        }
        .discussionEdit(.pane(.gridExplorer)) {
            guard case .section(let target) = $0 else { return false }
            app.selectedGrid = .genesis
            section = target
            return true
        }
    }

    private var civicSections: some View {
        VStack(spacing: 0) {
            HStack {
                Picker("Grid section", selection: $section) {
                    ForEach(GridSection.allCases) { section in
                        Text(section.title).tag(section)
                    }
                }
                .pickerStyle(.segmented)
                if section != .projects {
                    Button { app.pane = .chat } label: { Label("Chat with Nous", systemImage: "bubble.left") }
                }
            }
            .padding(12)
            Divider()
            if section == .projects {
                GridProjectsPane()
            } else {
                LiveScreen(path: "/local/grid-explorer/\(section.rawValue)", every: 30) { reply in
                    switch reply["status"].text {
                    case "ready":
                        GridSectionContent(section: section, data: reply["data"])
                    case "not_linked", "access_required":
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Grid access required").font(.headline)
                            Text("Connect this Nous to the Grid to open \(section.title).").foregroundStyle(.secondary)
                            Button("Open Grid Access") { app.pane = .grid }
                        }
                    default:
                        Label("The Grid could not load \(section.title). This view will retry.", systemImage: "wifi.exclamationmark")
                    }
                }
                .id(section)
            }
        }
    }
}

private struct GridSectionContent: View {
    let section: GridSection
    let data: JSON

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            switch section {
            case .genesis:
                Card(title: data["name"].text.capitalized) {
                    KeyValue(key: "Tick", value: data["tick"].text)
                    KeyValue(key: "Nous", value: data["nousCount"].text)
                    KeyValue(key: "Regions", value: data["regionCount"].text)
                    KeyValue(key: "Active laws", value: data["activeLaws"].text)
                }
            case .civicMap:
                let zones = data["zones"].items
                if zones.isEmpty {
                    Text("No zones to display.").foregroundStyle(.secondary)
                } else {
                    GridZoneMap(zones: zones).frame(height: 230)
                    ForEach(zones.indices, id: \.self) { index in
                        let zone = zones[index]
                        KeyValue(key: zone["kind"].text.capitalized, value: zone["label"].text)
                    }
                    ForEach(data["nous"].items.indices, id: \.self) { index in
                        let nous = data["nous"].items[index]
                        KeyValue(key: nous["display_name"].text, value: nous["zone_label"].text)
                    }
                }
            case .polis:
                rows(data["bills"].items, empty: "No bills to display.", summary: "body_summary", note: "session_status")
            case .marketplace:
                rows(data["listings"].items, empty: "No current listings.", summary: "description", note: "price_wei")
            case .library:
                rows(data["entries"].items, empty: "No library entries.", summary: "abstract", note: "category")
            case .projects:
                EmptyView()
            }
        }
        .frame(maxWidth: 760, alignment: .leading)
    }

    private func rows(_ items: [JSON], empty: String, summary: String, note: String) -> some View {
        Group {
            if items.isEmpty {
                Text(empty).foregroundStyle(.secondary)
            } else {
                ForEach(items.indices, id: \.self) { index in
                    let item = items[index]
                    let detail = item[note].text
                    Card(title: item["title"].text) {
                        if !item[summary].text.isEmpty { Text(item[summary].text).textSelection(.enabled) }
                        if !detail.isEmpty {
                            Text(note == "price_wei" ? "\(detail) wei" : detail).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }
}

struct GridZoneMap: View {
    let zones: [JSON]

    static func outline(_ points: [CGPoint]) -> Path {
        var path = Path()
        path.addLines(points)
        path.closeSubpath()
        return path
    }

    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 800, size.height / 600)
            for zone in zones {
                let points = zone["polygon"].text.split(separator: " ").compactMap { pair -> CGPoint? in
                    let xy = pair.split(separator: ",").compactMap { Double($0) }
                    guard xy.count == 2, xy.allSatisfy(\.isFinite) else { return nil }
                    return CGPoint(x: xy[0] * scale, y: xy[1] * scale)
                }
                guard points.count >= 3 else { continue }
                let path = Self.outline(points)
                context.fill(path, with: .color(.accentColor.opacity(0.15)))
                context.stroke(path, with: .color(.accentColor.opacity(0.65)))
                if case .number(let x) = zone["labelX"], case .number(let y) = zone["labelY"] {
                    context.draw(Text(zone["label"].text).font(.caption), at: CGPoint(x: x * scale, y: y * scale))
                }
            }
        }
        .accessibilityHidden(true)
    }
}
