import SwiftUI

struct WorkApprovalPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var action: WorkApproval.Action = .create
    @State private var workID = ""
    @State private var review: WorkApprovalReview?
    @State private var payload = WorkApproval.Action.create.example
    @State private var preview: WorkApproval?
    @State private var status: String?
    @State private var task: Task<Void,Never>?

    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }
    var body: some View {
        DisclosureGroup("Work approvals") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Explicitly approve public Work Card changes. Build, Test and Deploy use independent evidence automatically when eligible.")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Action", selection: $action) {
                    ForEach(WorkApproval.Action.allCases) { Text($0.title).tag($0) }
                }.disabled(task != nil || preview != nil || !enabled)
                HStack {
                    if action != .create {
                        TextField("Work Card UUID", text: $workID).textFieldStyle(.roundedBorder)
                            .disabled(task != nil || preview != nil || !enabled)
                    }
                    Button(action == .create ? "Review my Grid identity" : "Review Work Card") { read() }
                        .disabled(!enabled || task != nil || preview != nil || (action != .create && UUID(uuidString: workID) == nil))
                }
                if let review, review.current(for: snapshot) {
                    LabeledContent("Grid identity", value: review.observation.civicDid).font(.caption).textSelection(.enabled)
                    if let card = review.observation.work {
                        Text(card.goal).font(.callout).textSelection(.enabled)
                        LabeledContent("Card", value: "\(card.stage) · version \(card.version)")
                        LabeledContent("Owner", value: card.owner).font(.caption)
                        LabeledContent("Builder", value: card.builder).font(.caption)
                    }
                    Text("Public action fields (JSON)").font(.caption)
                    TextEditor(text: $payload).font(.system(.caption, design: .monospaced)).frame(minHeight: 85,maxHeight: 160)
                        .disabled(preview != nil || task != nil || !enabled)
                    if let preview {
                        Text("Exact public approval").fontWeight(.medium)
                        ScrollView {
                            Text(verbatim: preview.preview).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }.frame(minHeight: 100,maxHeight: 200)
                        HStack {
                            Button("Back to editing") { self.preview = nil }
                            Spacer()
                            Button("Approve \(preview.action.title)") { approve(preview) }.buttonStyle(.borderedProminent)
                                .disabled(!preview.current(for: snapshot) || !enabled || task != nil)
                        }
                    } else {
                        Button("Preview exact approval") {
                            preview = WorkApproval.make(review: review,snapshot: snapshot,action: action,publicJSON: payload)
                            status = preview == nil ? "The public fields or current role are invalid." : nil
                        }.disabled(!enabled || task != nil)
                    }
                }
                if let status { Text(status).font(.caption).foregroundStyle(.secondary) }
                if task != nil { ProgressView().controlSize(.small) }
            }.padding(.top,6)
        }
        .onChange(of: action) { _, new in clear(); payload = new.example }
        .onChange(of: workID) { _, _ in clear() }
        .onChange(of: snapshot.revision) { _, _ in clear() }
        .onChange(of: snapshot.did) { _, _ in clear() }
        .onDisappear { clear() }
    }
    private func clear() { task?.cancel(); task = nil; review = nil; preview = nil; status = nil }
    private func read() {
        clear()
        let target = action == .create ? nil : workID.lowercased()
        task = Task {
            defer { if !Task.isCancelled { task = nil } }
            do {
                let result = try await api.workApprovalReview(workID: target, for: snapshot)
                if !Task.isCancelled { review = result }
            } catch { if !Task.isCancelled { status = "Unable to review the current Work record." } }
        }
    }
    private func approve(_ grant: WorkApproval) {
        guard enabled, preview == grant, grant.current(for: snapshot), task == nil else { return }
        task = Task {
            defer { if !Task.isCancelled { task = nil } }
            do {
                try await api.submitWorkApproval(grant, for: snapshot)
                if !Task.isCancelled { preview = nil; review = nil; status = "Approval recorded. The Brain checks the current Grid before execution." }
            } catch { if !Task.isCancelled { status = "Approval held or uncertain. Keep the exact preview for retry." } }
        }
    }
}
