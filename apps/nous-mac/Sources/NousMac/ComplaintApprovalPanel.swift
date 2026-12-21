import SwiftUI

struct ComplaintApprovalPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var accused=""
    @State private var law=""
    @State private var evidence=""
    @State private var review: ComplaintReview?
    @State private var grant: ComplaintGrant?
    @State private var active: Task<Void,Never>?
    @State private var message: String?
    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }
    private var selection: ComplaintSelection? {
        let raw=evidence.split(whereSeparator:{$0.isWhitespace || $0 == ","})
        let ids=raw.compactMap { Int64($0) }
        guard ids.count == raw.count else { return nil }
        let selection=ComplaintSelection(accused_civic_did:accused.trimmingCharacters(in:.whitespacesAndNewlines),
            cited_law_id:law.trimmingCharacters(in:.whitespacesAndNewlines),evidence_event_ids:ids.sorted())
        return selection.valid ? selection : nil
    }
    var body: some View {
        DisclosureGroup("File a civic complaint") {
            VStack(alignment:.leading,spacing:8) {
                TextField("Accused Civic-DID",text:$accused).disabled(review != nil || active != nil)
                TextField("Enacted law ID",text:$law).disabled(review != nil || active != nil)
                TextField("Audit event IDs (1–10)",text:$evidence).disabled(review != nil || active != nil)
                if let review,let grant {
                    GroupBox("Review private evidence") {
                        VStack(alignment:.leading,spacing:6) {
                            Text(review.observation.candidate.source_json).font(.caption.monospaced()).textSelection(.enabled)
                            Text("Filing a complaint requests an investigation. The evidence does not establish guilt.").font(.caption).foregroundStyle(.secondary)
                            HStack {
                                Button("Back") { clearReview() }.disabled(active != nil)
                                Button("Authorize exact complaint") { submit(grant) }.disabled(!enabled || active != nil || !grant.current(for:snapshot))
                            }
                        }
                    }
                } else {
                    Button("Review cited law and evidence") { if let selection { load(selection) } }.disabled(!enabled || active != nil || selection == nil)
                }
                if active != nil { ProgressView().controlSize(.small) }
                if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
            }.padding(.top,6)
        }
        .onChange(of:snapshot.revision) { _,_ in reset() }
        .onChange(of:snapshot.paused) { _,_ in reset() }
        .onChange(of:available) { _,value in if !value { reset() } }
        .onDisappear { reset() }
    }
    private func clearReview() { review=nil; grant=nil }
    private func reset() { active?.cancel(); active=nil; clearReview(); accused=""; law=""; evidence=""; message=nil }
    private func load(_ selection: ComplaintSelection) {
        let current=snapshot
        message=nil
        active=Task { @MainActor in
            defer { active=nil }
            do {
                let result=try await api.complaintReview(selection,for:current)
                guard !Task.isCancelled,let approval=result.approval(for:snapshot,selection:selection) else {return}
                review=result; grant=approval
            } catch { if !Task.isCancelled { message="The exact cited law or evidence is unavailable." } }
        }
    }
    private func submit(_ approval: ComplaintGrant) {
        let current=snapshot
        active=Task { @MainActor in
            defer { active=nil }
            do {
                try await api.approveComplaint(approval,from:current)
                guard !Task.isCancelled else {return}
                clearReview(); accused=""; law=""; evidence=""; message="Approved locally. The Brain will reconcile the exact private complaint receipt."
            } catch { if !Task.isCancelled { message="Approval could not be confirmed. Review the current evidence again." } }
        }
    }
}
