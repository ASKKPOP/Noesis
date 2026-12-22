import SwiftUI

struct ActivityComparisonScope: Hashable {
    let did: String
    let port: Int
    let secret: String
    let pid: Int32
    let startedAt: Double

    @MainActor static func current(app: AppModel, brain: BrainProcess) -> ActivityComparisonScope? {
        guard let record = brain.runningRecord, record.port == app.settings.httpPort,
              let did = NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) else { return nil }
        return ActivityComparisonScope(did: did, port: record.port, secret: app.secret, pid: record.pid, startedAt: record.startedAt)
    }
}


/// Current activity choices, exact reviewed plans and confirmed weighted dispatch status.
struct ActivityComparisonPanel: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var snapshot: JSON?
    @State private var profile: TelosProfile?
    @State private var problem: String?
    @State private var loadedScope: ActivityComparisonScope?

    private var scope: ActivityComparisonScope? { ActivityComparisonScope.current(app: app, brain: brain) }
    private func goal(_ id: String) -> String {
        profile?.goals.first(where: { $0.id == id })?.description ?? id
    }
    private func number(_ json: JSON) -> Double? {
        if case .number(let value) = json { return value }
        return nil
    }
    private func method(_ id: String) -> String {
        switch id { case "local_writing": return "Private writing"; case "review_plan": return "Review local plan"; case "local_note_save": return "Save private notebook entry"; default: return ActivityCandidateKind(rawValue: id)?.title ?? "Unknown method" }
    }
    private func cognitiveNode(_ id: String) -> String {
        let parts = id.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return id }
        switch parts[0] {
        case "goal": return goal(parts[1])
        case "method": return method(parts[1])
        default: return parts[1].capitalized
        }
    }
    private let weights: [(String, String, Int)] = [
        ("goal_fit", "Goal fit", 35), ("evidence", "Evidence", 25), ("urgency", "Urgency", 20),
        ("method_success", "Strategy and method", 10), ("queue_age", "Waiting age", 10), ("resource_cost", "Resource cost", -10)
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(snapshot?["ranking_active"] == .bool(true) ? "Weighted selection active" : "Activity comparison", systemImage: "chart.bar.xaxis").foregroundStyle(.secondary)
            if let snapshot, !snapshot["last_ranked_tick"].isNull {
                LabeledContent("Last confirmed weighted activity",value:snapshot["last_ranked_tick"].text).font(.caption)
            }
            Text("Approvals apply to the exact reviewed plan. Selected activities require current paired release verification before execution.")
                .font(.caption).foregroundStyle(.secondary)
            if let problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(coral) }
            if let snapshot, loadedScope == scope {
                if snapshot["latest"].isNull {
                    Text("Waiting for the next configured Brain tick.").foregroundStyle(.secondary)
                } else {
                    let latest = snapshot["latest"]
                    LabeledContent("Observed tick", value: snapshot["tick"].text)
                    if latest["reserved_turn"] == .bool(true) { Text("Oldest eligible plan receives this comparison’s reserved slot.").font(.caption) }
                    if latest["chosen"].isNull { Text("No eligible positive review.").foregroundStyle(.secondary) }
                    ForEach(Array(latest["assessments"].items.enumerated()), id: \.offset) { _, row in
                        DisclosureGroup {
                            if !row["blocked"].isNull {
                                LabeledContent("Held", value: row["blocked"].text.replacingOccurrences(of: "_", with: " ").capitalized)
                            } else {
                                ForEach(weights, id: \.0) { field, name, weight in
                                    if let units = number(row["components"][field]) {
                                        LabeledContent(name, value: String(format:"%+.2f", units * Double(weight) / 10000))
                                    }
                                }
                                if row["components"]["evidence_known"] == .bool(false) {
                                    Text("Evidence unknown · safe local review only").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            LabeledContent("Eligible observations waited", value: row["eligible_wait"].text)
                        } label: {
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(goal(row["goal_id"].text)).font(.callout.weight(.medium)).lineLimit(2)
                                    Text(method(row["method"].text)).font(.caption).foregroundStyle(.secondary)
                                    if !row["strategy"].isNull {
                                        Text(row["strategy"].text.capitalized).font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                if row["id"].text == latest["chosen"].text { Badge(text: "Proposed", tint: .blue) }
                                else if row["id"].text == latest["strongest_alternative"].text { Badge(text: "Alternative", tint: .secondary) }
                                if let score = number(row["score"]) { Text(String(format: "%.2f",score / 10000)).monospacedDigit() }
                            }
                        }
                    }
                }
                Divider()
                LabeledContent("Confirmed discretionary completions", value: snapshot["completed_slots"].text)
                ForEach(snapshot["methods"].fields, id: \.key) { methodName, estimate in
                    if let value = number(estimate) { LabeledContent(method(methodName), value: String(format:"%.0f%%",value/100)) }
                }
                if !snapshot["writing_outcomes"].items.isEmpty {
                    DisclosureGroup("Private writing outcomes") {
                        ForEach(Array(snapshot["writing_outcomes"].items.enumerated()), id: \.offset) { _, row in
                            let outcome = row["outcome"].text == "verified_failure" ? "Failed" : "Succeeded"
                            LabeledContent(goal(row["goal_id"].text) + " · " + outcome, value: row["count"].text)
                        }
                    }
                }
                if !snapshot["strategies"].fields.isEmpty {
                    DisclosureGroup("Learned cognitive weights") {
                        ForEach(snapshot["strategies"].fields, id: \.key) { name, estimate in
                            if let value = number(estimate) {
                                LabeledContent(name.capitalized, value: String(format: "%.1f%%", value / 100))
                            }
                        }
                        ForEach(Array(snapshot["associations"].items.enumerated()), id: \.offset) { _, association in
                            if let value = number(association["weight"]) {
                                LabeledContent(goal(association["goal_id"].text) + " · " + method(association["method"].text),
                                               value: String(format: "%.1f%%", value / 100))
                            }
                        }
                    }
                    DisclosureGroup("Functional activity network") {
                        if snapshot["network"].items.isEmpty {
                            Text("Waiting for confirmed activity.").font(.caption).foregroundStyle(.secondary)
                        }
                        ForEach(Array(snapshot["network"].items.enumerated()), id: \.offset) { _, edge in
                            if let value = number(edge["weight"]) {
                                LabeledContent(cognitiveNode(edge["from"].text) + " → " + cognitiveNode(edge["to"].text),
                                               value: String(format: "%.1f%%", value / 100) + " · " + edge["count"].text)
                            }
                        }
                    }
                }
                if snapshot["confirmed_completions"].items.isEmpty {
                    Text("No confirmed goal activity yet.").font(.caption).foregroundStyle(.secondary)
                } else {
                    ForEach(Array(snapshot["confirmed_completions"].items.enumerated()), id: \.offset) { _, receipt in
                        LabeledContent(goal(receipt["goal_id"].text), value: receipt["count"].text + " confirmed actions")
                    }
                    Text("These receipts confirm private note storage or exact acknowledged Grid actions. Goal milestones and occupied ticks are separate measures.").font(.caption).foregroundStyle(.secondary)
                }
                DisclosureGroup("Observed turn states") {
                    ForEach(snapshot["counts"].fields, id: \.key) { name, count in
                        LabeledContent(name.capitalized, value: count.text)
                    }
                }
                if let current = scope {
                    GridCandidateReviewPanel(scope: current, tick: ActivityCandidateReview.uint(snapshot["tick"]))
                        .id(current)
                }
            } else if scope != nil && problem == nil { ProgressView("Reading comparison…").controlSize(.small) }
            else if scope == nil { Text("Start the Brain to see its private comparison.").foregroundStyle(.secondary) }
        }
        .task(id: scope) {
            let current=scope
            snapshot=nil;profile=nil;problem=nil;loadedScope=current
            guard let current else {return}
            while !Task.isCancelled && current == scope {
                do {
                    let api=BrainAPI(port:current.port,secret:current.secret)
                    let value=try await api.get("/local/activity-comparison",timeout:5)
                    guard value["did"].text==current.did,
                          [JSON.bool(true),JSON.bool(false)].contains(value["ranking_active"]),
                          value["comparison_only"] != value["ranking_active"] else {
                        throw BrainAPIError(message:"The running Brain did not return this Nous’s read-only comparison.")
                    }
                    let goals=try? await api.telos(for:current.did)
                    guard !Task.isCancelled && current==scope else {return}
                    snapshot=value;profile=goals;problem=nil
                } catch {
                    guard !Task.isCancelled && current==scope else {return}
                    snapshot=nil;profile=nil;problem=error.localizedDescription
                }
                do {try await Task.sleep(for:.seconds(4))} catch {return}
            }
        }
    }
}
