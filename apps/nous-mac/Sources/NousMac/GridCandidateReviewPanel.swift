import SwiftUI

struct GridCandidateReviewPanel: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    let scope: ActivityComparisonScope
    private var api: BrainAPI { BrainAPI(port: scope.port, secret: scope.secret) }
    private var isCurrent: Bool { ActivityComparisonScope.current(app: app, brain: brain) == scope }
    let tick: UInt64?
    @State private var kind: ActivityCandidateKind = .move
    @State private var input = ActivityCandidateInput()
    @State private var review: ActivityCandidateReview?
    @State private var preview: ActivityCandidateApproval?
    @State private var work: Task<Void, Never>?
    @State private var submitting = false
    @State private var message: String?
    @State private var problem: String?

    private var changing: Bool { work != nil || preview != nil }

    var body: some View {
        DisclosureGroup("Review Grid comparison plan") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Register an exact candidate for comparison. Grid dispatch and activity ranking remain disabled.")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Action", selection: $kind) {
                    ForEach(ActivityCandidateKind.allCases) { Text($0.title).tag($0) }
                }.disabled(changing)
                if kind != .physics {
                    TextField(kind == .move ? "Destination region ID" : "Parcel ID", text: $input.target)
                        .textFieldStyle(.roundedBorder).disabled(changing)
                }
                Button("Read current Grid evidence") { load() }
                    .disabled(changing || (kind != .physics && !kind.validTarget(input.target)))
                if let review {
                    VStack(alignment: .leading, spacing: 8) {
                        LabeledContent("Grid", value: review.grid)
                        LabeledContent("Civic identity", value: review.civic).textSelection(.enabled)
                        LabeledContent("Policy revision", value: review.revision.formatted())
                        if let lifetime = review.lifetimeTick { LabeledContent("Grid lifetime tick", value: lifetime.formatted()) }
                        if !review.eligible {
                            Label("Current role, permission or evidence does not allow this candidate.", systemImage: "lock")
                                .font(.callout).foregroundStyle(.secondary)
                        } else {
                            planForm(review)
                        }
                    }.disabled(changing)
                    if let preview {
                        approvalCard(preview)
                    } else if review.eligible {
                        Button("Review exact candidate") { makePreview() }
                            .disabled(work != nil || input.approval(review: review, tick: tick) == nil)
                    }
                }
                if work != nil {
                    ProgressView(submitting ? "Registering comparison…" : "Reading the Grid…").controlSize(.small)
                }
                if let problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(coral).font(.caption) }
                if let message { Label(message, systemImage: "checkmark.circle").font(.caption) }
            }.padding(.top, 6)
        }
        .onChange(of: kind) { _, _ in reset(keepTarget: false) }
        .onChange(of: input.target) { _, _ in
            if kind != .physics && review != nil && review?.movement["target"] != .string(input.target) {
                reset(keepTarget: true)
            }
        }
        .onChange(of: input.goalID) { _, _ in input.taskID = 0 }
        .onDisappear { work?.cancel(); work = nil; review = nil; preview = nil }
    }

    @ViewBuilder
    private func planForm(_ review: ActivityCandidateReview) -> some View {
        if review.goals.isEmpty {
            Text("No active goal has a pending task.").font(.caption).foregroundStyle(.secondary)
        } else {
            Picker("Goal", selection: $input.goalID) {
                Text("Select a goal").tag("")
                ForEach(review.goals) { goal in Text(goal.description).tag(goal.id) }
            }
            if let goal = review.goals.first(where: { $0.id == input.goalID }) {
                LabeledContent("Goal revision", value: goal.goalRevision.formatted())
                LabeledContent("Goal deadline", value: goal.deadlineTick.map { "Tick \($0)" } ?? "None")
                if let now = review.clockTick ?? tick { LabeledContent("Observed clock tick", value: now.formatted()) }
                Picker("Pending task", selection: $input.taskID) {
                    Text("Select a task").tag(UInt64(0))
                    ForEach(goal.tasks) { task in Text(task.description).tag(task.id) }
                }
            }
            if kind == .physics { physicsForm(review) } else { movementForm(review) }
            TextField(kind == .physics ? "Remaining physics check budget" : "Remaining movement action budget", text: $input.actionBudget)
                .textFieldStyle(.roundedBorder)
            if kind != .physics {
                TextField("Remaining travel tick budget", text: $input.travelBudget).textFieldStyle(.roundedBorder)
                Text("All movement plans for the same goal and task use the same total movement and travel budgets.").font(.caption).foregroundStyle(.secondary)
            }
            TextField("Relevance (0–10000)", text: $input.relevance).textFieldStyle(.roundedBorder)
            Toggle(kind == .physics ? "Approve the numeric specification as public Grid data" : "Approve the exact route or parcel action and shown visibility", isOn: $input.consent)
        }
    }

    @ViewBuilder
    private func physicsForm(_ review: ActivityCandidateReview) -> some View {
        Picker("Environment", selection: $input.target) {
            Text("Select an environment").tag("")
            ForEach(review.environments, id: \.text) { row in
                Text(row["environment"]["name"].text).tag(row["environment"]["name"].text)
            }
        }
        if let row = review.environment(input.target) {
            let fieldLabels = ["gravity_ms2": "Gravity (m/s²)", "solar_constant_wm2": "Solar constant (W/m²)",
                               "orbital_ref_radius_km": "Orbital reference radius (km)", "light_delay_ms": "Light delay (ms)",
                               "min_stable_altitude_km": "Minimum stable altitude (km)"]
            ForEach(row["environment"].fields.filter { fieldLabels[$0.key] != nil }, id: \.key) { field in
                LabeledContent(fieldLabels[field.key] ?? field.key, value: field.value.text)
            }
            ForEach(ActivityCandidateInput.physicsFields, id: \.key) { field in
                TextField(field.title, text: Binding(get: { input.spec[field.key] ?? "" },
                                                   set: { input.spec[field.key] = $0 }))
                    .textFieldStyle(.roundedBorder)
            }
        }
    }

    private func movementForm(_ review: ActivityCandidateReview) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if !review.movement["origin_region"].isNull { LabeledContent("Current region", value: review.movement["origin_region"].text) }
            LabeledContent("Target", value: review.movement["target"].text)
            LabeledContent("Current permission", value: review.movement["permission"].text.replacingOccurrences(of: "_", with: " "))
            if !review.movement["structure_visibility"].isNull {
                LabeledContent("Structure visibility", value: review.movement["structure_visibility"].text)
            }
            LabeledContent("Nous hidden", value: review.movement["hidden"].text)
            if kind != .move { LabeledContent("Currently present", value: review.movement["present"].text) }
            LabeledContent("Travel ticks", value: review.movement["travel_budget_ticks"].text)
            LabeledContent("Monetary cost", value: "0 wei")
        }
    }

    private func approvalCard(_ approval: ActivityCandidateApproval) -> some View {
        GroupBox("Confirm exact comparison plan") {
            VStack(alignment: .leading, spacing: 6) {
                LabeledContent("Action", value: approval.kind.title)
                LabeledContent("Target", value: approval.target).textSelection(.enabled)
                LabeledContent("Goal", value: approval.goal.description)
                LabeledContent("Task", value: approval.goal.tasks.first(where: { $0.id == approval.taskID })?.description ?? "")
                LabeledContent("Goal revision", value: approval.goal.goalRevision.formatted())
                LabeledContent("Deadline", value: approval.goal.deadlineTick.map { "Tick \($0)" } ?? "None")
                LabeledContent("Action budget", value: approval.budget.formatted())
                LabeledContent("Relevance", value: approval.relevance.formatted())
                if approval.kind == .physics {
                    ForEach(ActivityCandidateInput.physicsFields, id: \.key) { field in
                        if let n = approval.spec[field.key] { LabeledContent(field.title, value: String(n)) }
                    }
                    Text("These exact numeric fields have been approved for public Grid disclosure.").font(.caption)
                } else {
                    LabeledContent("Travel budget", value: approval.travelBudget.formatted())
                    Text("Exact reviewed visibility and zero monetary spend.").font(.caption)
                }
                LabeledContent("Grid evidence fingerprint", value: approval.hash).font(.caption).textSelection(.enabled)
                HStack {
                    Button("Back") { preview = nil }.disabled(work != nil)
                    Button("Confirm comparison plan") { submit(approval) }
                        .disabled(work != nil || review.map { !approval.stillCurrent($0, tick: tick) } != false)
                }
            }
        }
    }

    private func reset(keepTarget: Bool) {
        work?.cancel(); work = nil; submitting = false
        review = nil; preview = nil; message = nil; problem = nil
        let target = keepTarget ? input.target : ""
        input = ActivityCandidateInput(target: target)
    }

    private func load() {
        guard !changing, isCurrent else { return }
        let action = kind, target = input.target
        review = nil; preview = nil; message = nil; problem = nil
        input = ActivityCandidateInput(target: target)
        work = Task {
            defer { if !Task.isCancelled { work = nil } }
            do {
                let result = try await api.activityCandidateReview(action, did: scope.did, target: target)
                guard !Task.isCancelled, isCurrent else { return }
                review = result
            } catch {
                guard !Task.isCancelled, isCurrent else { return }
                problem = "The current Grid evidence could not be reviewed. Use a running, configured Brain."
            }
        }
    }

    private func makePreview() {
        guard let review, work == nil, isCurrent else { return }
        preview = input.approval(review: review, tick: tick)
    }

    private func submit(_ approval: ActivityCandidateApproval) {
        guard let review, preview == approval, approval.stillCurrent(review, tick: tick), work == nil, isCurrent else { return }
        submitting = true
        work = Task {
            defer { if !Task.isCancelled { work = nil; submitting = false } }
            do {
                try await api.approveActivityCandidate(approval, tick: tick, scopeIsCurrent: { isCurrent })
                guard !Task.isCancelled, isCurrent else { return }
                self.review = nil; preview = nil; input = ActivityCandidateInput(target: input.target)
                message = "Comparison plan registered. Wait for the next comparison observation."
            } catch {
                guard !Task.isCancelled, isCurrent else { return }
                self.review = nil; preview = nil
                problem = "Registration could not be confirmed. Read the current Grid evidence again."
            }
        }
    }
}
