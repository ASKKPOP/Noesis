import SwiftUI

/// Owner-local goal management. Only explicit actions submit commands; refreshes are read-only.
struct DurableTelosPanel: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @Environment(\.dismiss) private var dismiss

    private struct Scope: Equatable {
        let did: String
        let port: Int
        let secret: String
        let pid: Int32
        let startedAt: Double
    }
    @State private var loadedScope: Scope?
    @State private var profile: TelosProfile?
    @State private var pending: TelosCommand?
    @State private var busy = false
    @State private var problem: String?
    @State private var editing: TelosProfile.Goal?
    @State private var name = ""
    @State private var priority = 0.5
    @State private var horizon = "short_term"
    @State private var dismissal: TelosProfile.Goal?
    @State private var confirmDismiss = false

    private var scope: Scope? {
        guard let record = brain.runningRecord, record.port == app.settings.httpPort,
              let did = NousID.did(name: app.nousName, override: app.settings.environment["NOUS_DID"]) else { return nil }
        return Scope(did: did, port: record.port, secret: app.secret, pid: record.pid, startedAt: record.startedAt)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Private goals").font(.title2.weight(.semibold))
                Spacer()
                Button("Close") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            if let problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(coral).fixedSize(horizontal: false, vertical: true) }
            if let pending, loadedScope == scope {
                HStack {
                    Text("A goal change has no confirmed receipt.").foregroundStyle(.secondary)
                    Spacer()
                    Button("Retry") { send(pending) }.disabled(busy)
                    Button("Discard") { self.pending = nil }.disabled(busy)
                }
            }
            if let profile, let scope, scope == loadedScope {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if profile.goals.isEmpty { Text("No goals yet.").foregroundStyle(.secondary) }
                        ForEach(profile.goals) { goal in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(alignment: .firstTextBaseline) {
                                    Text(goal.description).font(.headline).textSelection(.enabled)
                                    Spacer()
                                    Badge(text: goal.status, tint: goal.status == "active" ? .green : .secondary)
                                }
                                HStack {
                                    Text("\(goal.goalType.replacingOccurrences(of: "_", with: "-")) · priority \(goal.priority, specifier: "%.2f")")
                                        .font(.caption).foregroundStyle(.secondary)
                                    Spacer()
                                    if goal.blockedReason == "legacy_profile_requires_review" {
                                        Button("Activate reviewed goal") { send(.change("activate", in: profile, goal: goal)) }
                                    }
                                    if goal.status != "abandoned" {
                                        Button("Edit") { editing = goal; name = goal.description; priority = goal.priority }
                                        Button("Dismiss", role: .destructive) { dismissal = goal; confirmDismiss = true }
                                    }
                                }
                                if goal.blockedReason == "legacy_profile_requires_review" {
                                    Text("This older goal needs owner review before it can resume.").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .disabled(busy || pending != nil)
                            Divider()
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(editing == nil ? "Add a goal" : "Edit goal").font(.headline)
                        Spacer()
                        if editing != nil { Button("Cancel edit") { resetDraft() } }
                    }
                    TextField("Goal description", text: $name).textFieldStyle(.roundedBorder)
                    if editing == nil {
                        Picker("Horizon", selection: $horizon) {
                            Text("Short term").tag("short_term")
                            Text("Medium term").tag("medium_term")
                            Text("Long term").tag("long_term")
                        }
                    }
                    HStack {
                        Text("Priority")
                        Slider(value: $priority, in: 0...1, step: 0.05)
                        Text(priority, format: .number.precision(.fractionLength(2))).monospacedDigit()
                        Button("Save") {
                            let text = name.trimmingCharacters(in: .whitespacesAndNewlines)
                            let command = editing.map { TelosCommand.change("edit", in: profile, goal: $0, description: text, priority: priority) }
                                ?? .add(to: profile, description: text, goalType: horizon, priority: priority)
                            send(command)
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.count > 4000)
                    }
                }
                .disabled(busy || pending != nil)
                HStack { Button("Refresh") { Task { await refresh(scope) } }.disabled(busy); Spacer(); Text("Revision \(profile.revision)").font(.caption).foregroundStyle(.secondary) }
            } else if scope == nil {
                Text("Start the Brain for this Nous to manage its private goals.").foregroundStyle(.secondary)
            } else if problem == nil {
                ProgressView("Reading private goals…")
            }
        }
        .padding(24)
        .frame(minWidth: 560, idealWidth: 680, minHeight: 420, idealHeight: 640)
        .task(id: scope) {
            let current = scope
            if loadedScope != current { profile = nil; pending = nil; problem = nil; busy = false; resetDraft() }
            loadedScope = current
            if let current { await refresh(current) }
        }
        .confirmationDialog("Dismiss this goal?", isPresented: $confirmDismiss, titleVisibility: .visible) {
            Button("Dismiss goal", role: .destructive) {
                if let profile, let dismissal { send(.change("dismiss", in: profile, goal: dismissal)) }
                dismissal = nil
            }
            Button("Cancel", role: .cancel) { dismissal = nil }
        } message: { Text("The goal is kept in your private history and will no longer be pursued.") }
    }

    private func resetDraft() { editing = nil; name = ""; priority = 0.5; horizon = "short_term" }

    private func refresh(_ current: Scope) async {
        do {
            let next = try await BrainAPI(port: current.port, secret: current.secret).telos(for: current.did)
            guard current == scope, !Task.isCancelled else { return }
            profile = next
            if pending == nil { problem = nil }
        } catch {
            guard current == scope, !Task.isCancelled else { return }
            problem = error.localizedDescription
        }
    }

    private func send(_ command: TelosCommand) {
        guard let current = scope, current == loadedScope, current.did == command.did, !busy else { return }
        pending = command
        busy = true
        problem = nil
        Task {
            do {
                _ = try await BrainAPI(port: current.port, secret: current.secret).mutateTelos(command)
                guard current == scope, pending == command else { return }
                pending = nil
                resetDraft()
            } catch {
                guard current == scope, pending == command else { return }
                problem = error.localizedDescription
            }
            await refresh(current)
            if current == scope { busy = false }
        }
    }
}
