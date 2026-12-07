import SwiftUI

/// The Nous's connectors (D-MIND-13): outside services it reaches through MCP servers, set up by its owner on this
/// Mac. Writes `NOUS_HOME/mcp.json`; keeps every secret value in this Mac's Keychain (never in a file).
struct ConnectorsPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var doc: [String: Any] = [:]
    @State private var adding = false
    @State private var problem: String?

    private var home: URL { BrainEnv.home(configPath: BrainLaunch.configFile(app.settings)) }
    private var service: String { Connectors.keychainService(nous: app.nousName) }
    private var connectors: [Connectors.Connector] { Connectors.list(doc) }

    var body: some View {
        Form {
            Section {
                if app.settings.configPath.isEmpty {
                    Text("Choose a Nous configuration first.").foregroundStyle(.secondary)
                } else if connectors.isEmpty {
                    Text("No connectors yet. A connector lets \(app.nousName) use an outside service — GitHub, Slack, Google Drive, an image model — through its own account and keys.")
                        .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(connectors) { c in row(c) }
            } header: {
                HStack {
                    Text("Connectors")
                    Spacer()
                    Button("Add connector…") { adding = true }.disabled(app.settings.configPath.isEmpty)
                }
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Kept in \(home.appendingPathComponent("mcp.json").path). Secrets are in this Mac's Keychain only.")
                    Text("Changes apply the next time the Brain starts. The Rust Brain runs them; the Python Brain does not use them.")
                }
                .font(.caption).foregroundStyle(.secondary)
            }
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(coral)
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Connectors")
        .onAppear(perform: reload)
        .onChange(of: app.settings.configPath) { _, _ in reload() }
        .sheet(isPresented: $adding) {
            AddConnectorSheet(existing: connectors.map(\.name)) { connector, values in
                save(connector, values)
            }
        }
    }

    private func row(_ c: Connectors.Connector) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(c.name).font(.headline)
                if !Connectors.isOn(Connectors.servers(doc)[c.name]) {
                    Label("Off — ask \(app.nousName) in chat to turn it on", systemImage: "pause.circle")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Text(describe(c.run)).font(.caption).foregroundStyle(.secondary)
                ForEach(c.secrets, id: \.name) { s in
                    let present = Keychain.read(account: s.name, service: service) != nil
                    Label("\(s.variable) — \(present ? "kept in the Keychain" : "missing: add it again")",
                          systemImage: present ? "key.fill" : "key.slash")
                        .font(.caption).foregroundStyle(present ? Color.secondary : coral)
                }
                if !c.allow.isEmpty {
                    Text("Allowed tools: " + c.allow.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            Button(role: .destructive) { remove(c.name) } label: { Text("Remove") }
                .accessibilityLabel("Remove \(c.name)")
        }
        .padding(.vertical, 2)
    }

    private func describe(_ run: Connectors.Run) -> String {
        switch run {
        case .python(let p): return "Python package \(p), run with the app's uv"
        case .command(let cmd, let args): return ([cmd] + args).joined(separator: " ")
        }
    }

    private func reload() {
        doc = app.settings.configPath.isEmpty ? [:] : Connectors.read(home: home)
    }

    private func save(_ c: Connectors.Connector, _ values: [String: String]) {
        for s in c.secrets {
            guard let v = values[s.variable], !v.isEmpty, Keychain.save(v, account: s.name, service: service) else {
                problem = "Could not keep \(s.variable) in the Keychain; nothing was saved."
                return
            }
        }
        do {
            let next = Connectors.adding(c, to: doc)
            try Connectors.write(next, home: home)
            doc = next
            problem = nil
        } catch {
            problem = "Could not write mcp.json: \(error.localizedDescription)"
        }
    }

    private func remove(_ name: String) {
        let gone = Connectors.secretsToDelete(removing: name, from: doc)
        do {
            let next = Connectors.removing(name, from: doc)
            try Connectors.write(next, home: home)
            for s in gone { Keychain.delete(account: s, service: service) }
            doc = next
            problem = nil
        } catch {
            problem = "Could not write mcp.json: \(error.localizedDescription)"
        }
    }
}

/// The form for one new connector: its name, what runs, its secrets and (optionally) which tools it may use.
private struct AddConnectorSheet: View {
    let existing: [String]
    let onSave: (Connectors.Connector, [String: String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var python = true
    @State private var package = ""
    @State private var command = ""
    @State private var args = ""
    @State private var secrets: [(variable: String, value: String)] = []
    @State private var allow = ""

    private var connector: Connectors.Connector {
        let run: Connectors.Run = python
            ? .python(package: package)
            : .command(command, args: args.split(separator: " ").map(String.init))
        return Connectors.Connector(
            name: name,
            run: run,
            secrets: secrets.map { Connectors.Secret(variable: $0.variable, name: Connectors.secretName(server: name, variable: $0.variable)) },
            allow: allow.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
    }

    private var problem: String? {
        Connectors.problem(connector, existing: existing)
            ?? (secrets.contains { $0.value.isEmpty } ? "Every secret needs a value." : nil)
    }

    var body: some View {
        Form {
            TextField("Name", text: $name, prompt: Text("github"))
            Picker("Runs", selection: $python) {
                Text("A Python package (with the app's uv)").tag(true)
                Text("A command").tag(false)
            }
            if python {
                TextField("Package", text: $package, prompt: Text("mcp-server-github"))
            } else {
                TextField("Command", text: $command, prompt: Text("/usr/local/bin/my-server"))
                TextField("Arguments", text: $args, prompt: Text("--stdio"))
            }
            Section("Secrets (kept in the Keychain)") {
                ForEach(secrets.indices, id: \.self) { i in
                    HStack {
                        TextField("Variable", text: $secrets[i].variable, prompt: Text("GITHUB_TOKEN"))
                        SecureField("Value", text: $secrets[i].value)
                        Button { secrets.remove(at: i) } label: { Image(systemName: "minus.circle") }
                            .buttonStyle(.plain).accessibilityLabel("Remove this secret")
                    }
                }
                Button("Add a secret") { secrets.append((variable: "", value: "")) }
            }
            TextField("Allowed tools (optional)", text: $allow, prompt: Text("search_*, get_*"))
            if let problem { Text(problem).font(.caption).foregroundStyle(coral) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                Button("Add") {
                    onSave(connector, Dictionary(secrets.map { ($0.variable, $0.value) }, uniquingKeysWith: { a, _ in a }))
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(problem != nil)
            }
        }
        .formStyle(.grouped)
        .frame(minWidth: 460)
        .padding()
    }
}
