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
    @EnvironmentObject private var app: AppModel
    @State private var records: [AssetRight]?
    @State private var remote = [AssetRight]()
    @State private var incomplete = false
    @State private var editing: GridRights.Row?
    @State private var loading = true
    @State private var attempt = 0

    private var rows: [GridRights.Row] {
        GridRights.rows(scope: store.scope, local: records ?? [], remote: remote)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Intellectual property rights", systemImage: "doc.text.magnifyingglass").font(.title3.bold())
                Spacer()
                Button("Add right") {
                    editing = .init(record: AssetRight(scope: store.scope), registered: false, local: false)
                }.disabled(records == nil || loading)
            }
            Text("The Grid records claims for this Nous. Registration does not establish legal ownership. Notes and links stay on this Mac.")
                .foregroundStyle(.secondary)
            if loading { ProgressView("Checking Grid registrations…").controlSize(.small) }
            else {
                if incomplete { Text("Couldn’t load the full Grid list. Local copies may already be registered.") }
                if records == nil { Text("Couldn’t read the records on this Mac.") }
                if incomplete || records == nil {
                    Button("Retry") { attempt += 1 }
                } else if rows.isEmpty {
                    Text("No rights on this Grid or Mac.").foregroundStyle(.secondary)
                }
            }
            ForEach(rows) { row in
                let record = row.record
                Divider()
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(record.title).font(.headline).lineLimit(2)
                        Text(record.kind.rawValue).foregroundStyle(.secondary)
                        Label(row.registered ? "Grid registered" : "On this Mac",
                              systemImage: row.registered ? "checkmark.seal" : "desktopcomputer")
                            .font(.caption.bold()).foregroundStyle(row.registered ? Color.teal : Color.secondary)
                    }
                    Spacer()
                    if let link = record.link { Link("Open reference ↗", destination: link) }
                    Button(row.registered ? "View details" : "View or register") { editing = row }
                        .disabled(loading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18).nousSurface(.purple)
        .task(id: attempt) {
            loading = true
            records = try? store.load()
            let response = try? await app.api.get("/local/ip-rights", timeout: 20)
            guard !Task.isCancelled else { return }
            let result = GridRights.records(response ?? .null, scope: store.scope)
            incomplete = result == nil
            if let result { remote = result }
            loading = false
        }
        .sheet(item: $editing) { row in
            RightEditor(draft: row.record, existing: row.local, registered: row.registered,
                        canSave: records != nil && (row.local || records?.contains { $0.id == row.record.id } == false), save: { changed in
                try store.save(changed)
                records = try store.load()
            }, remove: {
                try store.remove(row.record)
                records = try store.load()
            }, registeredRight: { right in
                // Keep a confirmed registration visible even if the next Grid read is rate limited.
                remote.removeAll { $0.id == right.id }
                remote.insert(right, at: 0)
            })
        }
    }
}

private struct RightEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var draft: AssetRight
    @EnvironmentObject private var app: AppModel
    let existing: Bool
    let registered: Bool
    let canSave: Bool
    let save: (AssetRight) throws -> Void
    let remove: () throws -> Void
    let registeredRight: (AssetRight) -> Void
    @State private var reviewing = false
    @State private var submitting = false
    @State private var registrationFailed = false
    @State private var deleting = false
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(registered ? "Grid registration" : existing ? "Right details" : "Add a right").font(.title2.bold())
            Form {
                if registered {
                    LabeledContent("Type", value: draft.kind.rawValue)
                    LabeledContent("Title", value: draft.title)
                    LabeledContent("Record ID", value: draft.id.uuidString.lowercased()).textSelection(.enabled)
                    LabeledContent("Grid", value: draft.scope.grid)
                } else {
                    Picker("Type", selection: $draft.kind) {
                        ForEach(AssetRight.Kind.allCases, id: \.self) { kind in Text(kind.rawValue).tag(kind) }
                    }
                    TextField("Title", text: $draft.title)
                    if draft.valid && draft.registration == nil {
                        Text("Grid titles need 1–200 characters on one line.").foregroundStyle(.red)
                    }
                }
                TextField("Details", text: $draft.details, prompt: Text("Scope, status or expiry"), axis: .vertical)
                    .lineLimit(3...6)
                TextField("Reference", text: $draft.reference, prompt: Text("Optional HTTPS link"))
                if let link = draft.link { Link("Open reference ↗", destination: link) }
                else if !draft.reference.isEmpty { Text("Use an HTTPS link without login details.").foregroundStyle(.red) }
            }
            Text("Details and reference links stay on this Mac. Keep secrets out of the title and notes.")
                .font(.callout).foregroundStyle(.secondary)
            if registrationFailed {
                Text("Saved on this Mac. Registration wasn’t confirmed. Refresh My Assets before retrying. A registered title and type cannot be changed.").foregroundStyle(.orange)
            }
            if failed { Text("Could not update the record. Reopen My Assets and try again.").foregroundStyle(.red) }
            HStack {
                if existing {
                    Button("Delete local…", role: .destructive) { deleting = true }
                        .alert("Delete this local record?", isPresented: $deleting) {
                            Button("Cancel", role: .cancel) {}
                            Button("Delete", role: .destructive) {
                                do { try remove(); dismiss() } catch { failed = true }
                            }
                        } message: {
                            Text("This removes the record from this Mac only.")
                        }
                }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save on Mac") {
                    do { try save(draft); dismiss() } catch { failed = true }
                }.disabled(!draft.valid || !canSave)
                if !registered {
                    Button("Register on Grid…") { reviewing = true }
                        .buttonStyle(.borderedProminent)
                        .disabled(draft.registration == nil || !canSave)
                        .alert("Register this claim on the Grid?", isPresented: $reviewing) {
                            Button("Cancel", role: .cancel) {}
                            Button("Register") {
                                submitting = true
                                Task { await register() }
                            }
                        } message: {
                            Text("\(draft.kind.rawValue) · \(draft.registration?["title"] ?? "")\n\(draft.scope.civic)\n\(draft.scope.grid)\n\nThis saves a copy on this Mac and sends the record ID, title and type to this Nous’s private Grid register. The Grid entry is permanent.")
                        }
                }
            }
        }
        .padding(24).frame(width: 570)
        .disabled(submitting)
        .interactiveDismissDisabled(submitting)
        .overlay { if submitting { ProgressView("Registering…").padding().background(.regularMaterial) } }
    }

    @MainActor private func register() async {
        defer { submitting = false }
        failed = false
        registrationFailed = false
        guard let fields = draft.registration else { return }
        do { try save(draft) } catch { failed = true; return }
        let reply = try? await app.api.registerRight(fields)
        guard let reply, reply["grid_url"] == .string(draft.scope.grid),
              reply["civic_did"] == .string(draft.scope.civic),
              ["id", "kind", "title"].allSatisfy({ reply["right"][$0] == .string(fields[$0] ?? "") })
        else { registrationFailed = true; return }
        var right = draft
        right.title = fields["title"] ?? draft.title
        right.details = ""
        right.reference = ""
        registeredRight(right)
        dismiss()
    }
}
