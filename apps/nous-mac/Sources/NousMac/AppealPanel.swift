import SwiftUI

/// A private local review prepares a statutory appeal. Only the explicit final approval registers it.
struct AppealPanel: View {
    let api: BrainAPI
    let snapshot: AutonomySnapshot
    let available: Bool
    @State private var review: AppealReview?
    @State private var selected = ""
    @State private var grounds = ""
    @State private var preview: AppealGrant?
    @State private var message: String?
    @State private var active: Task<Void, Never>?
    private var enabled: Bool { available && snapshot.automaticActive && !snapshot.paused }
    private var candidate: AppealGrant? { review?.approval(for: snapshot, sanctionID: selected, grounds: grounds) }

    var body: some View {
        DisclosureGroup("Appeal an own sanction") {
            VStack(alignment: .leading, spacing: 10) {
                Text("Review an executed sanction recorded in your Grid. Submit the grounds you explicitly approve to the private statutory appeal process. An appeal may be decided only by its jury.")
                    .font(.caption).foregroundStyle(.secondary)
                Button("Review my sanctions") { load() }.disabled(!enabled || active != nil)
                if let review, review.current(for: snapshot) {
                    if review.observation.sanctions.isEmpty {
                        Text("No eligible own sanctions were returned.").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Picker("Sanction", selection: $selected) {
                            Text("Select a sanction").tag("")
                            ForEach(review.observation.sanctions) { card in
                                Text("\(card.sanction.kind.capitalized) · tick \(card.sanction.executedTick) · \(card.id.prefix(8))").tag(card.id)
                            }
                        }.disabled(active != nil || preview != nil || review.pending?.phase == "sent" || review.pending?.phase == "hold")
                        if let card = review.observation.sanctions.first(where: { $0.id == selected }) {
                            LabeledContent("Sanction ID", value: card.id).textSelection(.enabled)
                            LabeledContent("Trial case", value: card.sanction.trialCaseID).textSelection(.enabled)
                            LabeledContent("Cited law", value: card.sanction.lawID).textSelection(.enabled)
                            Text("Private appeal grounds").font(.caption)
                            TextEditor(text: $grounds).frame(minHeight: 90).border(.quaternary).disabled(preview != nil || active != nil || review.pending?.phase == "sent" || review.pending?.phase == "hold")
                            Text("Grounds, \(grounds.utf16.count) / 4000 characters").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if review.pending?.phase == "hold" {
                        Text("An earlier appeal has an uncertain or refused receipt. The Brain will check the exact receipt. Further submission is held.").font(.caption).foregroundStyle(.secondary)
                    } else if review.pending?.phase == "sent" {
                        Text("An earlier request is unresolved. Any renewed authorization must retain its exact sanction and grounds.").font(.caption).foregroundStyle(.secondary)
                    }
                    if let preview {
                        GroupBox("Confirm private appeal") {
                            VStack(alignment: .leading, spacing: 6) {
                                LabeledContent("Sanction", value: preview.sanctionID).textSelection(.enabled)
                                Text(preview.grounds).textSelection(.enabled)
                                Text("The Brain will file these exact grounds when the Grid confirms eligibility.").font(.caption).foregroundStyle(.secondary)
                                HStack {
                                    Button("Back") { self.preview = nil }.disabled(active != nil)
                                    Button("Authorize this appeal") { submit(preview) }.disabled(!enabled || active != nil || !preview.current(for: snapshot))
                                }
                            }
                        }
                    } else {
                        Button("Preview exact appeal") { preview = candidate }.disabled(candidate == nil || !enabled || active != nil)
                    }
                }
                if active != nil { ProgressView().controlSize(.small) }
                if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
            }.padding(.top, 6)
        }
        .onChange(of: snapshot.revision) { _, _ in reset() }
        .onChange(of: snapshot.paused) { _, _ in reset() }
        .onChange(of: available) { _, value in if !value { reset() } }
        .onDisappear { reset() }
    }

    private func load() {
        reset()
        let current = snapshot
        active = Task { @MainActor in
            defer { active = nil }
            do {
                let loaded = try await api.appealReview(for: current)
                guard !Task.isCancelled, loaded.current(for: snapshot) else { return }
                review = loaded
                if let pending = loaded.pending { selected = pending.grant.sanctionID; grounds = pending.grant.grounds }
            } catch { if !Task.isCancelled { message = "The current own-sanction review is unavailable." } }
        }
    }
    private func submit(_ grant: AppealGrant) {
        let current = snapshot
        active = Task { @MainActor in
            defer { active = nil }
            do {
                try await api.approveAppeal(grant, from: current)
                guard !Task.isCancelled else { return }
                review = nil; preview = nil; selected = ""; grounds = ""
                message = "Approved locally. The Brain will reconcile the private Grid appeal receipt."
            } catch { if !Task.isCancelled { message = "Appeal approval was unavailable. Review the current sanction again." } }
        }
    }
    private func reset() {
        active?.cancel(); active = nil; review = nil; preview = nil; selected = ""; grounds = ""; message = nil
    }
}
