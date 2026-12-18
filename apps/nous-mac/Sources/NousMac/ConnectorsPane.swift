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
                    if app.settings.brainProvider.simulationToolsOnly {
                        Text("The Brain pauses external connectors when using \(app.settings.brainProvider.label).")
                    }
                    Text("Connector changes apply the next time the Brain starts.")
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
        switch Connectors.save(c, values: values, to: doc, home: home, service: service) {
        case .success(let next): doc = next; problem = nil
        case .failure(let failed): problem = failed.why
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

extension Connectors {
    struct Unsaved: Error { let why: String }

    /// Save a new connector, as the pane and a change confirmed in chat both do: every secret value into the
    /// Keychain first, then `mcp.json` with `c` added to `doc`. The written file, or why it was not written.
    static func save(_ c: Connector, values: [String: String], to doc: [String: Any], home: URL, service: String) -> Result<[String: Any], Unsaved> {
        for s in c.secrets {
            guard let v = values[s.variable], !v.isEmpty, Keychain.save(v, account: s.name, service: service) else {
                return .failure(Unsaved(why: "Could not keep \(s.variable) in the Keychain; nothing was saved."))
            }
        }
        do {
            let next = adding(c, to: doc)
            try write(next, home: home)
            return .success(next)
        } catch {
            return .failure(Unsaved(why: "Could not write mcp.json: \(error.localizedDescription)"))
        }
    }
}

/// The form for one new connector: its name, what runs, its secrets and (optionally) which tools it may use.
/// Opened empty from the pane, or filled in from a change confirmed in chat with only the secret values left to type.
struct AddConnectorSheet: View {
    let existing: [String]
    let onSave: (Connectors.Connector, [String: String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var python: Bool
    @State private var package: String
    @State private var command: String
    @State private var args: String
    @State private var secrets: [(variable: String, value: String)]
    @State private var allow: String
    /// The arguments chat asked for, kept exactly while the field still shows them (an argument may hold a space).
    private let askedArgs: [String]

    init(existing: [String], prefill c: Connectors.Connector? = nil, onSave: @escaping (Connectors.Connector, [String: String]) -> Void) {
        self.existing = existing
        self.onSave = onSave
        var python = true, package = "", command = "", asked: [String] = []
        switch c?.run {
        case .python(let p)?: package = p
        case .command(let cmd, let a)?: python = false; command = cmd; asked = a
        case nil: break
        }
        askedArgs = asked
        _name = State(initialValue: c?.name ?? "")
        _python = State(initialValue: python)
        _package = State(initialValue: package)
        _command = State(initialValue: command)
        _args = State(initialValue: asked.joined(separator: " "))
        _secrets = State(initialValue: c?.secrets.map { (variable: $0.variable, value: "") } ?? [])
        _allow = State(initialValue: c?.allow.joined(separator: ", ") ?? "")
    }

    private var connector: Connectors.Connector {
        let run: Connectors.Run = python
            ? .python(package: package)
            : .command(command, args: args == askedArgs.joined(separator: " ") ? askedArgs : args.split(separator: " ").map(String.init))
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
                DiscussionButton(topic: .pane(.connectors))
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
