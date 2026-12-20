import SwiftUI

struct CurationApprovalPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool

    @State private var entryID = ""
    @State private var relatedID = ""
    @State private var action: CurationApproval.Action = .pin
    @State private var category = ""
    @State private var review: CurationReview?
    @State private var related: CurationReview?
    @State private var preview: CurationApproval?
    @State private var status: String?
    @State private var task: Task<Void, Never>?

    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }

    var body: some View {
        DisclosureGroup("Library curation approvals") {
            VStack(alignment: .leading, spacing: 8) {
                Text("An elected curator can review a public entry and authorize an exact editorial action during the current term.")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Action", selection: $action) {
                    ForEach(CurationApproval.Action.allCases) { Text($0.title).tag($0) }
                }.disabled(task != nil || preview != nil || !enabled)
                TextField("Entry UUID", text: $entryID).textFieldStyle(.roundedBorder)
                    .disabled(task != nil || preview != nil || !enabled)
                if action == .link {
                    TextField("Related entry UUID", text: $relatedID).textFieldStyle(.roundedBorder)
                        .disabled(task != nil || preview != nil || !enabled)
                }
                Button("Review current curator term and entries") { load() }
                    .disabled(task != nil || preview != nil || !enabled ||
                              !CurationReview.uuid(entryID.lowercased()) ||
                              (action == .link && !CurationReview.uuid(relatedID.lowercased())))
                if let review, let entry = review.observation.entry {
                    Text(verbatim: entry.title).font(.headline)
                    Text(verbatim: entry.body).font(.caption).textSelection(.enabled)
                    LabeledContent("Category", value: entry.category)
                    LabeledContent("Term ends at tick", value: review.observation.term.endLifetimeTick.formatted())
                    if let relatedEntry = related?.observation.entry {
                        Text(verbatim: relatedEntry.title).font(.headline)
                        Text(verbatim: relatedEntry.body).font(.caption).textSelection(.enabled)
                    }
                    if action == .categorize {
                        Picker("New category", selection: $category) {
                            Text("Select category").tag("")
                            ForEach(review.observation.categories.filter { $0 != entry.category }, id: \.self) { Text(verbatim: $0).tag($0) }
                        }.disabled(preview != nil || task != nil || !enabled)
                    }
                    if let preview {
                        Text(verbatim: preview.preview).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                        HStack {
                            Button("Back") { self.preview = nil }
                            Spacer()
                            Button("Approve \(preview.action.title)") { submit(preview) }.buttonStyle(.borderedProminent)
                                .disabled(!enabled || task != nil || !preview.current(for: snapshot))
                        }
                    } else {
                        Button("Preview exact approval") {
                            preview = CurationApproval.make(review: review, related: related, snapshot: snapshot, action: action, category: category)
                            status = preview == nil ? "The current curator role or editor action is unavailable." : nil
                        }.disabled(!enabled || task != nil)
                    }
                }
                if task != nil { ProgressView().controlSize(.small) }
                if let status { Text(status).font(.caption).foregroundStyle(.secondary) }
            }.padding(.top, 6)
        }
        .onChange(of: entryID) { _, _ in clear() }
        .onChange(of: relatedID) { _, _ in clear() }
        .onChange(of: action) { _, _ in clear() }
        .onChange(of: snapshot.revision) { _, _ in clear() }
        .onChange(of: snapshot.did) { _, _ in clear() }
        .onChange(of: snapshot.paused) { _, _ in clear() }
        .onChange(of: available) { _, value in if !value { clear() } }
        .onDisappear { clear() }
    }

    private func clear() {
        task?.cancel()
        task = nil
        review = nil
        related = nil
        preview = nil
        category = ""
        status = nil
    }
    private func load() {
        clear()
        let entryID = entryID.lowercased(), relatedID = relatedID.lowercased(), action = action
        task = Task {
            defer { if !Task.isCancelled { task = nil } }
            do {
                let first = try await api.curationReview(entryID: entryID, for: snapshot)
                let second = action == .link ? try await api.curationReview(entryID: relatedID, for: snapshot) : nil
                if !Task.isCancelled { review = first; related = second }
            } catch {
                if !Task.isCancelled { status = "Unable to review an eligible curator term and current public entries." }
            }
        }
    }
    private func submit(_ grant: CurationApproval) {
        guard enabled, preview == grant, task == nil, grant.current(for: snapshot) else { return }
        task = Task {
            defer { if !Task.isCancelled { task = nil } }
            do {
                try await api.submitCurationApproval(grant, for: snapshot)
                if !Task.isCancelled { review = nil; related = nil; preview = nil; status = "Approval recorded. The Brain will check the current term and entry before acting." }
            } catch {
                if !Task.isCancelled { status = "Approval held or uncertain. The exact preview is retained." }
            }
        }
    }
}
