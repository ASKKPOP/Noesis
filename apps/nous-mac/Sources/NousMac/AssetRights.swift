import CryptoKit
import SwiftUI

struct RightsScope: Hashable, Codable {
    let grid: String
    let civic: String

    var valid: Bool {
        !grid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        !civic.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

struct AssetRight: Identifiable, Codable, Equatable {
    enum Kind: String, CaseIterable, Codable {
        case copyright = "Copyright"
        case software = "Software"
        case patent = "Patent"
        case trademark = "Trademark"
        case design = "Design"
        case license = "License"
        case tradeSecret = "Trade secret (metadata only)"
        case other = "Other right"
    }

    let scope: RightsScope
    var id = UUID()
    var kind = Kind.copyright
    var title = ""
    var reference = ""
    var details = ""

    var link: URL? {
        guard let url = URL(string: reference, encodingInvalidCharacters: false),
              url.scheme?.lowercased() == "https", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil else { return nil }
        return url
    }

    var valid: Bool {
        scope.valid && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        (reference.isEmpty || link != nil)
    }
}

// P-ASSETS-02. Keep the scope inside each record as well as in the storage key.
struct RightsStore {
    let scope: RightsScope
    let root: URL

    private var file: URL {
        let data = Data("\(scope.grid.utf8.count):\(scope.grid)\(scope.civic)".utf8)
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return root.appendingPathComponent(digest + ".json")
    }

    func load() throws -> [AssetRight] {
        guard scope.valid else { throw CocoaError(.fileReadCorruptFile) }
        let records: [AssetRight]
        do {
            records = try JSONDecoder().decode([AssetRight].self, from: Data(contentsOf: file))
        } catch CocoaError.fileReadNoSuchFile { return [] }
        guard records.allSatisfy({ $0.scope == scope && $0.valid }),
              Set(records.map(\.id)).count == records.count else { throw CocoaError(.fileReadCorruptFile) }
        return records
    }

    func save(_ record: AssetRight) throws {
        guard record.scope == scope, record.valid else { throw CocoaError(.fileWriteUnknown) }
        var records = try load()
        if let index = records.firstIndex(where: { $0.id == record.id }) {
            records[index] = record
        } else {
            records.append(record)
        }
        try write(records)
    }

    func remove(_ record: AssetRight) throws {
        guard record.scope == scope else { throw CocoaError(.fileWriteUnknown) }
        var records = try load()
        guard let index = records.firstIndex(of: record) else { throw CocoaError(.fileWriteUnknown) }
        records.remove(at: index)
        try write(records)
    }

    private func write(_ records: [AssetRight]) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(records).write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}

struct AssetRights: View {
    let grid: String
    let civic: String

    var body: some View {
        let scope = RightsScope(grid: grid, civic: civic)
        RightsRegister(store: RightsStore(scope: scope, root: AppFiles.directory.appendingPathComponent("AssetRights")))
            .id(scope)
    }
}

private struct RightsRegister: View {
    let store: RightsStore
    @State private var records: [AssetRight]?
    @State private var editing: AssetRight?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Intellectual property rights", systemImage: "doc.text.magnifyingglass").font(.title3.bold())
                Spacer()
                Button("Add right") { editing = AssetRight(scope: store.scope) }.disabled(records == nil)
            }
            Text("Private records for this Nous on this Mac. Entries are self-reported and do not establish ownership.")
                .foregroundStyle(.secondary)
            if let records {
                if records.isEmpty { Text("No rights recorded on this Mac.").foregroundStyle(.secondary) }
                ForEach(records) { record in
                    Divider()
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(record.title).font(.headline).lineLimit(2)
                            Text(record.kind.rawValue).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let link = record.link { Link("Open reference ↗", destination: link) }
                        Button("View details") { editing = record }
                    }
                }
            } else {
                Text("Records unavailable. Check the Grid identity and local file.").foregroundStyle(.secondary)
                Button("Retry") { records = try? store.load() }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18).nousSurface(.purple)
        .onAppear { records = try? store.load() }
        .sheet(item: $editing) { record in
            RightEditor(draft: record, existing: records?.contains(record) == true) { changed in
                try store.save(changed)
                records = try store.load()
                editing = nil
            } remove: {
                try store.remove(record)
                records = try store.load()
                editing = nil
            }
        }
    }
}

private struct RightEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var draft: AssetRight
    let existing: Bool
    let save: (AssetRight) throws -> Void
    let remove: () throws -> Void
    @State private var deleting = false
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(existing ? "Right details" : "Add a right").font(.title2.bold())
            Form {
                Picker("Type", selection: $draft.kind) {
                    ForEach(AssetRight.Kind.allCases, id: \.self) { kind in Text(kind.rawValue).tag(kind) }
                }
                TextField("Title", text: $draft.title)
                TextField("Details", text: $draft.details, prompt: Text("Scope, status or expiry"), axis: .vertical)
                    .lineLimit(3...6)
                TextField("Reference", text: $draft.reference, prompt: Text("Optional HTTPS link"))
                if let link = draft.link { Link("Open reference ↗", destination: link) }
                else if !draft.reference.isEmpty { Text("Use an HTTPS link without login details.").foregroundStyle(.red) }
            }
            Text("Record metadata only. Keep secrets, passwords and confidential material out of this register.")
                .font(.callout).foregroundStyle(.secondary)
            if failed { Text("Could not update the record. Reopen My Assets and try again.").foregroundStyle(.red) }
            HStack {
                if existing {
                    Button("Delete…", role: .destructive) { deleting = true }
                        .alert("Delete this local record?", isPresented: $deleting) {
                            Button("Cancel", role: .cancel) {}
                            Button("Delete", role: .destructive) {
                                do { try remove() } catch { failed = true }
                            }
                        } message: {
                            Text("This removes the record from this Mac only.")
                        }
                }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save") {
                    do { try save(draft) } catch { failed = true }
                }.keyboardShortcut(.defaultAction).disabled(!draft.valid)
            }
        }
        .padding(24).frame(width: 500)
    }
}
