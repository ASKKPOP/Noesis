import SwiftUI

/// The local models this Nous can think with, and which one it uses.
struct LocalAIPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var catalog = LocalModels.Catalog()

    private var server: LocalModels.Server? { app.localModelServer }
    private var models: [LocalModels.Model] {
        catalog.request?.server == server ? catalog.models : []
    }
    private var loaded: Bool { catalog.request?.server == server && catalog.loaded }
    private var problem: String? { catalog.request?.server == server ? catalog.problem : nil }
    private var isOMLX: Bool { app.settings.brainProvider == .omlx }
    private var effectiveModel: String {
        isOMLX ? app.settings.omlxModel : (app.settings.model.isEmpty ? "qwen3:4b" : app.settings.model)
    }
    private var effectiveInstalled: Bool { models.contains { $0.name == effectiveModel } }

    var body: some View {
        Form {
            Section {
                Picker("Local model server", selection: $app.settings.brainProvider) {
                    if !app.settings.brainProvider.isLocal {
                        Text(app.settings.brainProvider.label).tag(app.settings.brainProvider)
                    }
                    Text("Ollama").tag(BrainProvider.ollama)
                    Text("oMLX").tag(BrainProvider.omlx)
                }
                if server != nil {
                    LabeledContent("Configured local model", value: effectiveModel.isEmpty ? "Choose a model" : effectiveModel)
                }
                if server != nil && loaded && problem == nil && !effectiveModel.isEmpty && !effectiveInstalled {
                    Label("\(effectiveModel) is not installed on this Mac, so the Nous cannot think with it. Choose an installed model below.",
                          systemImage: "exclamationmark.triangle")
                        .foregroundStyle(coral)
                        .fixedSize(horizontal: false, vertical: true)
                }
            } header: {
                Text("Thinking model")
            } footer: {
                if server == nil {
                    Text("Choose a local model server to find installed models.")
                } else if brain.isRunning {
                    Text("A change applies the next time the Brain starts.")
                }
            }
            if app.settings.brainProvider == .ollama { LocalAIUsageSection() }
            if server != nil {
                Section("Installed on this Mac") {
                    if let problem {
                        Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
                    } else if !loaded {
                        ProgressView().controlSize(.small)
                    } else if models.isEmpty {
                        Text("The model server is running but has no models. Install a model in the server first.").foregroundStyle(.secondary)
                    }
                    ForEach(models) { model in
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(model.name)
                                Text([model.parameters, model.sizeBytes > 0 ? String(format: "%.1f GB", model.sizeBytes / 1e9) : ""]
                                    .filter { !$0.isEmpty }.joined(separator: " · "))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if model.name == effectiveModel {
                                Image(systemName: "checkmark").foregroundStyle(coral).accessibilityLabel("Selected")
                            } else {
                                Button("Use") { _ = select(model.name) }
                                    .accessibilityLabel("Use \(model.name)")
                            }
                        }
                    }
                }
                Section("Model server") {
                    LabeledContent("Address") {
                        HStack {
                            TextField("Address", text: isOMLX ? $app.settings.omlxHost : $app.settings.ollamaHost).labelsHidden()
                            Button("Refresh") { Task { await load() } }
                        }
                    }
                }
            }
            if brain.isRunning { BrainAIStatus() }
        }
        .formStyle(.grouped)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
        .discussionEdit(.pane(.localAI)) {
            guard case .model(let name) = $0 else { return false }
            return select(name)
        }
        .task(id: server) { await load() }
    }

    private func select(_ name: String) -> Bool {
        guard catalog.accepts(name, active: server) else { return false }
        if isOMLX { app.settings.omlxModel = name }
        else { app.settings.model = name }
        return true
    }

    private func load() async {
        guard let server else { return }
        let request = catalog.begin(server)
        let result: Result<[LocalModels.Model], Error>
        do {
            result = .success(try await LocalModels.installed(server))
        } catch {
            result = .failure(error)
        }
        guard !Task.isCancelled else { return }
        catalog.finish(request, active: self.server, result: result)
    }
}

/// What the running Brain itself reports about its model provider.
private struct BrainAIStatus: View {
    @EnvironmentObject private var app: AppModel
    @StateObject private var data = LiveData()

    var body: some View {
        Section("As the running Brain sees it") {
            if let status = data.value {
                ForEach(status.fields, id: \.key) { key, value in
                    LabeledContent(key.replacingOccurrences(of: "_", with: " ").capitalized, value: value.text.isEmpty ? "—" : value.text)
                }
            } else {
                Text(data.problem ?? "Asking the Brain…").foregroundStyle(.secondary)
            }
        }
        .task { await data.poll("/local-ai/status", every: 5) { app.api } }
    }
}
