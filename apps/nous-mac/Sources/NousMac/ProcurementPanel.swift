import SwiftUI

/// A local owner enters a public bid or a concrete hall design, reviews the bound grant,
/// then expressly authorizes the independent executor. Reviewing does not issue a grant.
struct ProcurementPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool

    @State private var contracts = false
    @State private var noticeID = ""
    @State private var review: ProcurementReview?
    @State private var contractID = ""
    @State private var price = ""
    @State private var artifact = ""
    @State private var design = ""
    @State private var preview: ProcurementGrant?
    @State private var problem: String?
    @State private var result: String?
    @State private var active: Task<Void, Never>?
    @State private var submitting = false

    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }
    private var target: ProcurementReview.Target {
        contracts ? .contracts : .notice(noticeID.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
    }
    private var selectedContract: ProcurementReview.Contract? {
        review?.observation.contracts?.first { $0.id == contractID && $0.eligible }
    }

    var body: some View {
        DisclosureGroup("Procurement approvals") {
            VStack(alignment: .leading, spacing: 10) {
                Text("Review a specific Grid notice or your own build contract. Approvals authorize exact public content and may create contractual duties.")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Review", selection: $contracts) {
                    Text("Notice").tag(false)
                    Text("My contracts").tag(true)
                }
                .pickerStyle(.segmented)
                .disabled(active != nil || preview != nil || !enabled)
                HStack {
                    if !contracts {
                        TextField("Notice UUID", text: $noticeID)
                            .textFieldStyle(.roundedBorder)
                            .disabled(active != nil || preview != nil || !enabled)
                    }
                    Button(contracts ? "Review my contracts" : "Review notice") { loadReview() }
                        .disabled(target.path == nil || active != nil || preview != nil || !enabled)
                }
                if !enabled {
                    Text("Resume automatic work and refresh the Brain connection before granting approval.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let review, review.current(for: snapshot) {
                    VStack(alignment: .leading, spacing: 10) {
                        LabeledContent("Grid identity", value: review.observation.civicDid)
                            .font(.caption).textSelection(.enabled)
                        if let notice = review.observation.notice {
                            noticeForm(notice, review: review)
                        } else if let rows = review.observation.contracts {
                            contractForm(rows)
                        }
                    }
                    .disabled(active != nil || preview != nil || !enabled)
                    if let preview {
                        previewCard(preview)
                    } else {
                        Button("Preview exact approval") { makePreview() }
                            .disabled(active != nil || !enabled || input == nil || !canApprove)
                    }
                }
                if active != nil {
                    ProgressView(submitting ? "Submitting approval…" : "Reading the Grid…").controlSize(.small)
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(coral)
                }
                if let result {
                    Label(result, systemImage: "checkmark.circle").font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(.top, 6)
        }
        .onChange(of: contracts) { _, _ in resetReview() }
        .onChange(of: noticeID) { _, _ in resetReview() }
        .onChange(of: contractID) { _, _ in design = ""; preview = nil }
        .onChange(of: snapshot.revision) { _, _ in resetReview() }
        .onChange(of: snapshot.paused) { _, _ in resetReview() }
        .onChange(of: available) { _, value in if !value { resetReview() } }
        .onDisappear { resetReview() }
    }

    private func noticeForm(_ notice: ProcurementReview.Notice, review: ProcurementReview) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: notice.title).font(.headline)
            Text(verbatim: notice.spec).textSelection(.enabled)
            LabeledContent("Notice ID", value: notice.id).font(.caption).textSelection(.enabled)
            LabeledContent("Zone", value: notice.zone)
            LabeledContent("Function", value: notice.functionType)
            LabeledContent("Budget (Wei)", value: notice.budgetWei).textSelection(.enabled)
            LabeledContent("Status", value: notice.status)
            LabeledContent("Deadline tick", value: notice.deadlineTick.formatted())
            LabeledContent("Observed Grid tick", value: review.observation.lifetimeTick.formatted())
            if review.noticeEligible(notice) {
                if let parcel = notice.parcelId {
                    LabeledContent("Build parcel", value: parcel).textSelection(.enabled)
                    Text("Taking this job commits to the displayed wage and authorizes the exact design below. The Brain reports completion only after an accepted design receipt.")
                        .font(.caption).foregroundStyle(.secondary)
                    designEditor
                } else {
                    TextField("Bid price in Wei", text: $price)
                        .textFieldStyle(.roundedBorder)
                    Text("Public artifact specification").font(.caption)
                    TextEditor(text: $artifact)
                        .font(.body).frame(minHeight: 64, maxHeight: 120)
                        .border(Color.secondary.opacity(0.35))
                    Text("Enter the exact public deliverable you intend to offer.").font(.caption).foregroundStyle(.secondary)
                    if !price.isEmpty && !ProcurementReview.withinBudget(price, notice.budgetWei) {
                        Text("Enter a whole Wei amount within the notice budget.").font(.caption).foregroundStyle(coral)
                    }
                }
            } else {
                Text("This notice is no longer eligible for a new approval.").foregroundStyle(coral)
            }
        }
    }

    private func contractForm(_ rows: [ProcurementReview.Contract]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            let eligible = rows.filter(\.eligible)
            if eligible.isEmpty {
                Text("No active build contracts are available for design approval.").foregroundStyle(.secondary)
            } else {
                Picker("Active build contract", selection: $contractID) {
                    Text("Select contract").tag("")
                    ForEach(eligible) { row in
                        Text(verbatim: "\(row.title) · \(row.id)").tag(row.id)
                    }
                }
                if let row = selectedContract {
                    LabeledContent("Contract ID", value: row.id).font(.caption).textSelection(.enabled)
                    LabeledContent("Notice ID", value: row.noticeId).font(.caption).textSelection(.enabled)
                    LabeledContent("Build parcel", value: row.parcelId ?? "")
                    LabeledContent("Agreed wage (Wei)", value: row.awardWei).textSelection(.enabled)
                    LabeledContent("Returned designs", value: row.returnedCount.formatted())
                    if let hash = row.designHash {
                        LabeledContent("Current design SHA-256", value: hash).font(.caption).textSelection(.enabled)
                    }
                    if let note = row.designNote, !note.isEmpty {
                        Text("Grid Builder Crew feedback").font(.caption).fontWeight(.medium)
                        Text(verbatim: note).textSelection(.enabled)
                    }
                    if let brief = row.designBrief, !brief.isNull {
                        DisclosureGroup("Design brief") { Text(verbatim: brief.text).textSelection(.enabled).font(.caption) }
                    }
                    designEditor
                }
            }
        }
    }

    private var designEditor: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Public hall design items (JSON array)").font(.caption)
            TextEditor(text: $design)
                .font(.system(.body, design: .monospaced)).frame(minHeight: 90, maxHeight: 180)
                .border(Color.secondary.opacity(0.35))
            Text("Enter 1–400 parts. Each has kind, pos [x,y,z], and size [x,y,z] in metres. Optional fields are rotY, color and label. Geometry uses up to six decimal places.")
                .font(.caption).foregroundStyle(.secondary)
            Text("One part example").font(.caption).foregroundStyle(.secondary)
            Text(verbatim: "[{\"kind\":\"door\",\"pos\":[-19.85,1.1,0],\"size\":[0.3,2.2,1]}]")
                .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            if !design.isEmpty && ProcurementDesignItem.parse(design) == nil {
                Text("The design JSON is invalid or outside the supported geometry limits.").font(.caption).foregroundStyle(coral)
            }
        }
    }

    private func previewCard(_ grant: ProcurementGrant) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Approve these exact fields").font(.headline)
            Text("The payload is bound to this Nous, the current policy revision and the reviewed Grid record. Bid text and design items will be sent to the Grid.")
                .font(.caption).foregroundStyle(.secondary)
            ScrollView {
                Text(verbatim: grant.preview)
                    .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 90, maxHeight: 250)
            HStack {
                Button("Back to editing") { preview = nil }.disabled(active != nil)
                Spacer()
                Button("Approve \(grant.action.title)") { submit(grant) }
                    .buttonStyle(.borderedProminent)
                    .disabled(!enabled || active != nil || !grant.confirmed(by: preview, for: snapshot))
            }
        }
        .padding(10)
        .background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
    }

    private var input: ProcurementGrant.Input? {
        if let notice = review?.observation.notice {
            if notice.parcelId == nil { return .bid(price: price, artifact: artifact) }
            return ProcurementDesignItem.parse(design).map(ProcurementGrant.Input.take)
        }
        guard let row = selectedContract, let items = ProcurementDesignItem.parse(design) else { return nil }
        return .design(row.id, items)
    }
    private var canApprove: Bool {
        guard let input, let review else { return false }
        return review.approval(for: snapshot, input: input) != nil
    }

    private func resetReview() {
        active?.cancel()
        active = nil
        submitting = false
        review = nil
        contractID = ""
        price = ""
        artifact = ""
        design = ""
        preview = nil
        problem = nil
        result = nil
    }

    private func loadReview() {
        guard enabled, active == nil, target.path != nil else { return }
        let requested = target
        resetReview()
        active = Task {
            defer { if !Task.isCancelled { active = nil } }
            do {
                let loaded = try await api.procurementReview(requested, for: snapshot)
                guard !Task.isCancelled else { return }
                review = loaded
            } catch {
                guard !Task.isCancelled else { return }
                problem = "The exact Grid record could not be reviewed. Try again when the Brain is available."
            }
        }
    }

    private func makePreview() {
        guard enabled, active == nil, let input, let review else { return }
        preview = review.approval(for: snapshot, input: input)
        problem = preview == nil ? "Review the Grid record and enter valid public approval fields." : nil
    }

    private func submit(_ grant: ProcurementGrant) {
        guard enabled, active == nil, grant.confirmed(by: preview, for: snapshot) else { return }
        problem = nil
        submitting = true
        active = Task {
            defer { if !Task.isCancelled { active = nil; submitting = false } }
            do {
                try await api.approveProcurement(grant, from: snapshot)
                guard !Task.isCancelled else { return }
                review = nil
                preview = nil
                price = ""
                artifact = ""
                design = ""
                result = "Approval registered. Check the private duty alerts for Grid acknowledgment."
            } catch {
                guard !Task.isCancelled else { return }
                preview = nil
                review = nil
                problem = "Approval could not be confirmed. Check private duty alerts and review fresh Grid records before approving again."
            }
        }
    }
}
