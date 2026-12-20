import SwiftUI

struct DeckDraftReview: Decodable, Equatable {
    struct Draft: Decodable, Equatable {
        struct Proposal: Decodable, Equatable {
            struct Candidate: Decodable, Equatable {
                let grid_name: String
                let deck: Int
                let missing_rooms: [String]
                let title: String
                let body: String
                let category: String
            }
            let candidate: Candidate
            let candidate_sha256: String
        }
        let operation_key: String
        let proposal: Proposal
        let state: String
        let revision: Int64
    }
    let did: String
    let revision: Int64
    let draft: Draft?

    struct Approval: Encodable {
        let did: String
        let revision: Int64
        let operation_key: String
        let candidate_sha256: String
        let approve: Bool
    }

    func approval(for snapshot: AutonomySnapshot, approved: Bool) -> Approval? {
        guard did == snapshot.did, revision == snapshot.revision, snapshot.automaticActive,
              !snapshot.paused, let draft, draft.state == "review" || draft.state == "approved" else { return nil }
        return Approval(did: did, revision: revision, operation_key: draft.operation_key,
                        candidate_sha256: draft.proposal.candidate_sha256, approve: approved)
    }
}

struct DeckDraftPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var reviewed: DeckDraftReview?
    @State private var message: String?
    @State private var busy = false
    @State private var confirmation = false

    var body: some View {
        DisclosureGroup("Independent Polis draft") {
            VStack(alignment: .leading, spacing: 8) {
                Button("Check proposed bill") {
                    Task { await refresh() }
                }.disabled(!available || busy || snapshot.paused)
                if let draft = reviewed?.draft {
                    Text(draft.proposal.candidate.title).font(.headline)
                    Text("Crew-built rooms remaining: \(draft.proposal.candidate.missing_rooms.count)").font(.caption)
                    Text("Public bill text")
                        .font(.caption).foregroundStyle(.secondary)
                    Text(draft.proposal.candidate.body).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    Text("Category: \(draft.proposal.candidate.category)").font(.caption)
                    if reviewed?.approval(for: snapshot, approved: true) != nil {
                        Text("The Nous independently chose this bill. Approval authorizes disclosure of this exact draft to the Polis.")
                            .font(.caption).foregroundStyle(.secondary)
                        HStack {
                            Button("Approve public disclosure") { confirmation = true }
                                .disabled(!available || busy)
                            Button("Decline disclosure") { Task { await submit(false) } }
                                .disabled(!available || busy)
                        }
                    } else {
                        Text(draft.state.capitalized).font(.caption).foregroundStyle(.secondary)
                    }
                }
                if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
            }
            .confirmationDialog("Publish this exact independently drafted bill?", isPresented: $confirmation, titleVisibility: .visible) {
                Button("Approve public disclosure") { Task { await submit(true) } }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    @MainActor private func refresh() async {
        busy = true
        defer { busy = false }
        do {
            reviewed = try await api.deckDraftReview(for: snapshot)
            message = reviewed?.draft == nil ? "No independently proposed bill is awaiting disclosure." : nil
        } catch { reviewed = nil; message = error.localizedDescription }
    }

    @MainActor private func submit(_ approve: Bool) async {
        guard let approval = reviewed?.approval(for: snapshot, approved: approve) else {
            message = "The review changed. Check the proposed bill again."
            return
        }
        busy = true
        defer { busy = false }
        do {
            reviewed = try await api.approveDeckDraft(approval, for: snapshot)
            message = approve ? "Disclosure approval recorded. The Nous will recheck eligibility before dispatch." : "Disclosure declined."
        } catch { reviewed = nil; message = error.localizedDescription }
    }
}
