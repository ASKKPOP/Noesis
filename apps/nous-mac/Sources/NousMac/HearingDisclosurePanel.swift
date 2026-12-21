import SwiftUI

struct HearingReview: Decodable {
    struct Job: Decodable, Identifiable, Equatable {
        struct Proposal: Decodable, Equatable {
            struct Candidate: Decodable, Equatable {
                struct Bill: Decodable, Equatable {
                    let title: String
                    let body_text: String
                }
                let bill: Bill
                let opened_tick: Int64
                let deadline_tick: Int64
                let closed_tick: Int64?
            }
            let candidate: Candidate
            let hearing_sha256: String
        }
        let kind: String
        let operation_key: String
        let proposal: Proposal
        let state: String
        let revision: Int64
        let choice: String
        var id: String { operation_key }
        var publicText: String {
            switch (kind, choice) {
            case ("argument", "support"): return "I support this exact bill as written."
            case ("argument", "oppose"): return "I oppose this exact bill as written."
            case ("proposal", "propose"): return proposal.candidate.bill.body_text
            default: return ""
            }
        }
    }
    let did: String
    let revision: Int64
    let jobs: [Job]
    struct Approval: Encodable {
        let did: String
        let revision: Int64
        let operation_key: String
        let hearing_sha256: String
        let approve: Bool
    }
    func approval(_ job: Job, approved: Bool, for snapshot: AutonomySnapshot) -> Approval? {
        guard did == snapshot.did, revision == snapshot.revision, snapshot.automaticActive, !snapshot.paused,
              jobs.contains(job),
              !job.publicText.isEmpty, ["review", "approved"].contains(job.state) else { return nil }
        return Approval(did: did, revision: revision, operation_key: job.operation_key,
                        hearing_sha256: job.proposal.hearing_sha256, approve: approved)
    }
}

struct HearingDisclosurePanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var review: HearingReview?
    @State private var message: String?
    @State private var busy = false
    @State private var pending: HearingReview.Job?
    @State private var confirmation = false

    var body: some View {
        DisclosureGroup("Polis hearing disclosures") {
            VStack(alignment: .leading, spacing: 8) {
                Button("Check hearing decisions") { Task { await refresh() } }
                    .disabled(!available || busy || snapshot.paused)
                ForEach(review?.jobs ?? []) { job in
                    VStack(alignment: .leading, spacing: 5) {
                        Text(job.proposal.candidate.bill.title).font(.headline)
                        Text(job.kind == "argument" ? "Independent hearing testimony" : "Independent vote proposal")
                            .font(.caption)
                        Text(job.publicText).textSelection(.enabled)
                        if job.kind == "argument" {
                            Text(job.proposal.candidate.bill.body_text).font(.caption).textSelection(.enabled)
                            Text("Debate ends at lifetime tick \(job.proposal.candidate.deadline_tick)").font(.caption)
                        }
                        if job.kind == "proposal" {
                            Text("Voting window: \(job.proposal.candidate.deadline_tick - job.proposal.candidate.opened_tick) ticks").font(.caption)
                        }
                        Text(job.state.capitalized).font(.caption)
                        HStack {
                            Button("Decline disclosure", role: .destructive) { Task { await submit(job, false) } }
                            Button("Review approval") { pending = job; confirmation = true }
                        }.disabled(!available || busy || review?.approval(job, approved: true, for: snapshot) == nil)
                    }
                    Divider()
                }
                if let message { Text(message).font(.caption) }
            }
            .confirmationDialog("Approve this exact public disclosure?", isPresented: $confirmation, titleVisibility: .visible) {
                Button("Approve public disclosure") { if let pending { Task { await submit(pending, true) } } }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    @MainActor private func refresh() async {
        busy = true
        defer { busy = false }
        do {
            review = try await api.hearingReview(for: snapshot)
            message = review?.jobs.isEmpty == true ? "No independent hearing decisions are awaiting disclosure." : nil
        } catch { review = nil; message = error.localizedDescription }
    }

    @MainActor private func submit(_ job: HearingReview.Job, _ approved: Bool) async {
        guard let approval = review?.approval(job, approved: approved, for: snapshot) else { return }
        busy = true
        defer { busy = false }
        do {
            review = try await api.approveHearing(approval, for: snapshot)
            message = approved ? "Disclosure approved. Current authority will be checked before sending." : "Disclosure declined."
        } catch { review = nil; message = error.localizedDescription }
    }
}
