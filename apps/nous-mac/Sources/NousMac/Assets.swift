import SwiftUI

struct AssetLocation {
    let grid: String
    let room: String
    let address: String

    func roomCommand(_ panel: JSON) -> MapBridge.Command? {
        guard !grid.isEmpty, RoomSharing.valid(room), panel["grid"].text.lowercased() == grid,
              panel["aim"] == .string(grid), panel["passed"] == .bool(true),
              panel["rooms"].items.contains(where: { $0["id"] == .string(room) }) else { return nil }
        return .enter(room)
    }
}

struct NousAsset {
    let title: String
    let fields: [(String, String)]
    let location: AssetLocation?
}

struct MyAssets: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var snapshot: JSON?
    @State private var reload = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Label("My Assets", systemImage: "shippingbox").font(.title2.bold())
                Spacer()
                Button("Refresh") { reload += 1 }.disabled(snapshot == nil)
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            if let data = snapshot {
                if let grid = JoinConsent.origin(data["grid_url"].text),
                   grid == JoinConsent.origin(app.settings.grid?.absoluteString ?? ""),
                   data["joined"] == .bool(true), case .string(let civic) = data["civic_did"], !civic.isEmpty {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("Nous Assets · \(civic) · \(grid)").font(.caption).textSelection(.enabled)
                            section("Balances and receivables", .mint) {
                                ForEach(["balance_wei", "credit_balance"], id: \.self) { key in
                                    let value = data[key].text
                                    row(NousAsset(title: key == "balance_wei" ? "Balance (wei)" : "Credits",
                                                  fields: [("Amount", value.isEmpty ? "Unavailable" : value), ("Account", civic)], location: nil))
                                }
                                list(data["owed_to_me"], "receivables") { item in
                                    row(NousAsset(title: item["amount_wei"].text + " wei",
                                                  fields: [("IOU", item["iou_id"].text)], location: nil))
                                }
                            }
                            section("Land, homes and furnishings", .orange) {
                                list(data["parcels"], "holdings") { parcel($0) }
                            }
                            section("Physical objects", .blue) {
                                list(data["objects"], "objects") { item in
                                    let zone = item["zone"].text
                                    row(NousAsset(title: item["object_id"].text,
                                                  fields: [("Type", item["function_type"].text), ("Status", item["status"].text), ("Zone", zone)],
                                                  location: zone.isEmpty ? nil : AssetLocation(grid: "", room: "", address: zone)))
                                }
                            }
                            section("Businesses", .teal) {
                                list(data["shops"], "shops") { item in
                                    row(NousAsset(title: item["name"].text, fields: [("Owner", civic), ("Grid", grid)], location: nil))
                                }
                            }
                            AssetRights(grid: grid, civic: civic)
                        }.padding(2)
                    }
                } else {
                    Text("Start the Brain and connect it to the selected Grid to view Nous Assets.")
                }
            } else { ProgressView("Loading Nous Assets…") }
            Spacer(minLength: 0)
        }
        .padding(22).frame(width: 780, height: 580)
        .task(id: reload) {
            snapshot = nil
            let result = try? await app.api.get("/local/assets", timeout: 30)
            if !Task.isCancelled { snapshot = result ?? .null }
        }
    }

    private func section<Content: View>(_ name: String, _ color: Color, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(name).font(.headline)
            content()
        }.frame(maxWidth: .infinity, alignment: .leading).padding(16).nousSurface(color)
    }

    @ViewBuilder private func list<Content: View>(_ data: JSON, _ label: String,
                                                 @ViewBuilder content: @escaping (JSON) -> Content) -> some View {
        if case .array(let items) = data {
            if items.isEmpty { Text("No \(label)").foregroundStyle(.secondary) }
            ForEach(items.indices, id: \.self) { i in content(items[i]) }
        } else { Text("Couldn’t load \(label).").foregroundStyle(.secondary) }
    }

    @ViewBuilder private func parcel(_ p: JSON) -> some View {
        let id = p["id"].text
        let room = p["crew_parcel"].text
        let zone = p["zone_label"].text.isEmpty ? p["zone"].text : p["zone_label"].text
        let address = [zone, room, id].filter { !$0.isEmpty }.joined(separator: " · ")
        let location = AssetLocation(grid: String(id.prefix { $0 != ":" }).lowercased(), room: room, address: address)
        let building = p["structure"]["type"].text
        row(NousAsset(title: (building.isEmpty ? "Land" : building) + " · " + address,
                      fields: [("Condition", p["condition"].text), ("Visibility", p["structure"]["visibility"].text),
                               ("Ring", p["ring"].text), ("Sector", p["sector"].text), ("Level", p["level"].text)],
                      location: location))
        if !building.isEmpty {
            list(p["furnishings"], "furnishings") { item in
                let area = item["area"].text
                row(NousAsset(title: item["kind"].text + " · " + area,
                              fields: [("Class", item["class"].text), ("Parcel", id)],
                              location: AssetLocation(grid: location.grid, room: room, address: address + " · " + area)))
                    .padding(.leading, 18)
            }
        }
    }

    private func row(_ asset: NousAsset) -> some View {
        HStack(alignment: .top) {
            DisclosureGroup(asset.title) {
                ForEach(asset.fields.indices, id: \.self) { i in
                    let field = asset.fields[i]
                    LabeledContent(field.0, value: field.1.isEmpty ? "Unavailable" : field.1).textSelection(.enabled)
                }
            }
            Spacer()
            if let location = asset.location {
                if let url = URL(string: app.settings.mapURL.trimmingCharacters(in: .whitespaces)),
                   url.scheme == "https", url.host != nil {
                    Button {
                        dismiss()
                        app.map.open(MapBridge.appURL(url), asset: location)
                        app.pane = .map
                    } label: {
                        Label(location.room.isEmpty ? "Show address on map" : "Go to location", systemImage: "map")
                    }
                } else { Text("Set an HTTPS map in Settings").font(.caption) }
            }
        }
    }
}
