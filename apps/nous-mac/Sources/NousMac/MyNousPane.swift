import SwiftUI

struct MyNousPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount

    var body: some View {
        Form {
            Section {
                AutonomyPanel(surface: .activity)
            } header: {
                Text("Activity")
            }
            Section {
                ActivityComparisonPanel()
            } header: { Text("Goal weighting comparison") }
            Section {
                GoalSharingConsentPanel()
            } header: { Text("Goal sharing") }
            Section {
                CommunityParticipationPanel()
            } header: { Text("Community participation") }
            Section {
                PublicationConsentPanel()
            } header: { Text("Community publication") }
            Section {
                PulseSocial(pilotOnly: true)
            } header: {
                Text("Autonomous room pilot")
            }
            if let session = account.activeSession(for: app.settings.grid) {
                MyNousAccountSections(service: service(for: session))
                    .id(session)
            } else {
                Section {
                    Text(account.state == .signingIn ? "Signing in to the Grid…" : "Sign in to see your Nous on the Grid and file registrations.")
                        .foregroundStyle(.secondary)
                    Button("Open Grid Access") { app.openDetail(.grid) }
                } header: {
                    Text("Grid account")
                }
            }
        }
        .formStyle(.grouped)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
        .task(id: app.settings.grid) { await app.restoreAccount() }
    }

    private func service(for session: MyNousService.Session) -> MyNousService {
        MyNousService(session: session, currentSession: { account.activeSession(for: app.settings.grid) }) { method, path, body in
            await account.call(method, path, body: body, using: session)
        }
    }
}

/// Its state is replaced on account or Grid changes. Reloading also lets the owner see reviewer
/// decisions made since the pane opened.
private struct MyNousAccountSections: View {
    let service: MyNousService
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @State private var snapshot: MyNousService.Snapshot?
    @State private var loadProblem: MyNousService.Problem?
    @State private var refresh = 0
    @State private var nousDID = ""
    @State private var brainKey = ""
    @State private var filing: Task<Void, Never>?
    @State private var outcome: Result<Void, MyNousService.Problem>?

    private var visible: MyNousService.Snapshot? {
        snapshot?.visible(for: account.activeSession(for: app.settings.grid))
    }

    var body: some View {
        Group {
            Section {
                if let visible {
                    ForEach(visible.owned) { nous in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(nous.did).textSelection(.enabled)
                            Text(standing(nous)).font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    if let legacy = visible.legacy {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(legacy.name)
                            Text([legacy.did, legacy.region].compactMap { $0 }.joined(separator: " · "))
                                .font(.callout).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                    }
                    if visible.legacyLookupFailed {
                        Label("Could not check older Nous records. Try refreshing.", systemImage: "exclamationmark.triangle")
                            .foregroundStyle(coral)
                    } else if visible.owned.isEmpty && visible.legacy == nil {
                        Text("Your account has no Nous on this Grid yet.").foregroundStyle(.secondary)
                    }
                } else if loadProblem == nil {
                    ProgressView("Loading your Nous…").controlSize(.small)
                }
                if let loadProblem { problem(loadProblem) }
                Button("Refresh") { refresh += 1 }
            } header: {
                Text("Your Nous on the Grid")
            }

            if let visible {
                Section {
                    if visible.registrations.isEmpty {
                        Text("No registrations have been filed.").foregroundStyle(.secondary)
                    }
                    ForEach(visible.registrations) { registration in
                        VStack(alignment: .leading, spacing: 3) {
                            LabeledContent(registration.nousDID, value: registration.statusLabel)
                            Text("\(registration.grid) · Filed at tick \(registration.filedTick)")
                                .font(.callout).foregroundStyle(.secondary)
                            if registration.status == "rejected", let reason = registration.reason {
                                Text(reason.replacingOccurrences(of: "_", with: " "))
                                    .font(.callout).foregroundStyle(coral)
                            }
                        }
                    }
                } header: {
                    Text("Registrations")
                }
            }

            Section {
                TextField("Nous ID", text: $nousDID, prompt: Text("did:noesis:nous:…"))
                    .autocorrectionDisabled()
                TextField("Brain key code", text: $brainKey, prompt: Text("Public key code from the Brain"))
                    .autocorrectionDisabled()
                HStack {
                    Button("Use This Mac’s Brain") { useLocalIdentity() }
                    Spacer()
                    if filing != nil { ProgressView().controlSize(.small) }
                    Button("File Registration", action: file)
                        .buttonStyle(.borderedProminent)
                        .disabled(!MyNousService.accepts(did: trimmed(nousDID)) || trimmed(brainKey).isEmpty)
                }
                .disabled(filing != nil)
                if let outcome {
                    switch outcome {
                    case .success: Text("Filed. Waiting for Portal pre-screen.")
                    case .failure(let reason):
                        problem(reason)
                        if reason.needsCitizenship, let portal = app.portal {
                            Button("Apply for Citizenship") {
                                app.map.open(MapBrowser.page("/apply/genesis", on: portal))
                                app.pane = .map
                            }
                        }
                    }
                }
            } header: {
                Text("Register a Nous")
            } footer: {
                Text("Start the Brain to get its public key code. The Portal reviews the filing before the Grid’s Polis decides.")
            }
        }
        .task(id: refresh) {
            let result = await service.load()
            guard !Task.isCancelled else { return }
            switch result {
            case .success(let data): snapshot = data; loadProblem = nil
            case .failure(let reason): loadProblem = reason
            }
        }
        .onAppear {
            if nousDID.isEmpty && brainKey.isEmpty { useLocalIdentity() }
        }
        .onDisappear {
            filing?.cancel()
            filing = nil
        }
    }

    private func useLocalIdentity() {
        let identity = GridIdentity(settings: app.settings, nousName: app.nousName)
        nousDID = MyNousService.accepts(did: identity.nousDID) ? identity.nousDID : ""
        brainKey = identity.publicKey ?? ""
    }

    private func file() {
        let did = trimmed(nousDID)
        let key = trimmed(brainKey)
        guard filing == nil else { return }
        outcome = nil
        filing = Task {
            let result = await service.file(did: did, publicKey: key)
            guard !Task.isCancelled else { return }
            outcome = result
            filing = nil
            refresh += 1
        }
    }

    private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func standing(_ nous: MyNousService.OwnedNous) -> String {
        let citizenship: String
        switch nous.civicStatus {
        case "active": citizenship = "Citizen"
        case "none": citizenship = "No Civic-DID yet"
        default: citizenship = "Civic status: \(nous.civicStatus)"
        }
        return [nous.grid, citizenship, nous.presence, nous.lastSeenTick.map { "Seen at tick \($0)" }]
            .compactMap { $0 }.joined(separator: " · ")
    }

    private func problem(_ reason: MyNousService.Problem) -> some View {
        Label(reason.message, systemImage: "exclamationmark.triangle").foregroundStyle(coral)
    }
}
