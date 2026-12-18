import AppKit
import SwiftUI

/// The Settings window (⌘,), laid out like the Claude desktop app's: sections in a sidebar under a
/// Search field, the chosen section's settings as rows on the right. What it lists is `SettingsCatalog`.
struct SettingsWindow: View {
    @State private var selection: SettingsSectionID = .nous
    @State private var query = ""

    private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationSplitView {
            // While searching the results span sections, so no section is highlighted; picking one ends the search.
            List(selection: Binding<SettingsSectionID?>(get: { searching ? nil : selection },
                                                        set: { if let id = $0 { selection = id; query = "" } })) {
                ForEach(SettingsCatalog.sections) { section in
                    Label(section.title, systemImage: section.symbol).tag(section.id)
                }
            }
            .listStyle(.sidebar)
            .searchable(text: $query, placement: .sidebar, prompt: "Search")
            .navigationSplitViewColumnWidth(min: 200, ideal: 220, max: 280)
        } detail: {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if searching {
                        let found = SettingsCatalog.search(query, in: SettingsCatalog.sections)
                        PaneHeader(title: "Search", subtitle: found.isEmpty ? "No setting matches “\(query.trimmingCharacters(in: .whitespacesAndNewlines))”." : "")
                        ForEach(found) { SettingsGroup(title: $0.title, rows: $0.rows) }
                    } else if let section = SettingsCatalog.sections.first(where: { $0.id == selection }) {
                        PaneHeader(title: section.title, subtitle: "")
                        SettingsGroup(title: nil, rows: section.rows)
                    }
                }
                .padding(28)
                .frame(maxWidth: 720, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .navigationTitle("Settings")
            .toolbar {
                ToolbarItem { DiscussionButton(topic: .settings(searching ? nil : selection)) }
            }
        }
        .discussionSearch(.settings(searching ? nil : selection), $query)
        .frame(minWidth: 880, minHeight: 600)
    }
}

/// A box of rows with hairlines between them, under an optional heading. Rows the current settings
/// do not use for the selected provider are left out.
private struct SettingsGroup: View {
    @EnvironmentObject private var app: AppModel
    let title: String?
    let rows: [SettingsRow]

    var body: some View {
        let provider = app.settings.brainProvider
        let shown = rows.filter { row in
            switch row.id {
            case .claudeModel, .anthropicKey: return provider == .claude
            case .omlxKey: return provider == .omlx
            case .cloudModel: return provider == .openai
            case .openAIKey: return provider == .openai
            default: return true
            }
        }
        if !shown.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if let title { Text(title).font(.headline) }
                VStack(spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Divider() }
                        SettingsRowView(row: row)
                    }
                }
                .padding(.horizontal, 16)
                .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.15)))
            }
        }
    }
}

/// One setting: its title and grey detail on the left, its control on the right (or below, for a
/// control that needs the width). Every `SettingsRowID` has a case here.
private struct SettingsRowView: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @EnvironmentObject private var account: GridAccount
    @Environment(\.openWindow) private var openWindow
    let row: SettingsRow

    var body: some View {
        switch row.id {
        case .configFile:
            line(below: true) {
                HStack {
                    TextField("Configuration file", text: $app.settings.configPath, prompt: Text("/path/to/brain/data/nous/sophia.yaml")).labelsHidden()
                    Button("Choose…") { app.chooseConfigFile() }
                }
            }
        case .nousName:
            line { Text(app.nousName).foregroundStyle(.secondary).textSelection(.enabled) }
        case .automationMode:
            line(below: true) { AutonomyPanel(surface: .settings) }
        case .roomSocial:
            line(below: true) { PulseSocial(preferencesOnly: true) }
        case .gridAddress:
            line(below: true) {
                VStack(alignment: .leading, spacing: 6) {
                    TextField("Grid address", text: $app.settings.gridURL, prompt: Text("https://api.noesiis.com")).labelsHidden()
                    if app.settings.grid == nil {
                        Label("A Grid address must start with https://. The Brain refuses any other.", systemImage: "exclamationmark.triangle").foregroundStyle(coral).font(.callout)
                    }
                }
            }
        case .account:
            if case .signedIn = account.state {
                let detail = app.settings.accountEmail.isEmpty ? "Signed in." : "Signed in as \(app.settings.accountEmail)."
                line(detail: detail) {
                    Button("Sign Out") {
                        Task {
                            if let grid = app.settings.grid { await account.signOut(email: app.settings.accountEmail, grid: grid) }
                            app.settings.accountEmail = ""
                        }
                    }
                }
            } else {
                line(detail: "Not signed in. " + row.detail) {
                    Button("Open Grid Access") {
                        app.pane = .grid
                        openWindow(id: "main")
                        NSApp.activate(ignoringOtherApps: true)
                    }
                }
            }
        case .wallet:
            line(below: true) { WalletConnection() }
        case .joinGrid:
            line(detail: app.settings.joinGrid ? row.detail : "Off: this Nous runs on its own and reaches no Grid. Your account works either way.") {
                Toggle("", isOn: $app.settings.joinGrid).labelsHidden().toggleStyle(.switch)
            }
        case .appearance:
            line {
                Picker("", selection: $app.settings.appearance) {
                    ForEach(Appearance.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden().pickerStyle(.segmented).fixedSize()
            }
        case .font:
            line {
                Picker("", selection: $app.settings.fontDesign) {
                    ForEach(FontChoice.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden().pickerStyle(.segmented).fixedSize()
            }
        case .textSize:
            line {
                Picker("", selection: $app.settings.textSize) {
                    ForEach(TextSize.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden().pickerStyle(.segmented).fixedSize()
            }
        case .brainEngine:
            line {
                Text("Rust").foregroundStyle(.secondary)
            } extra: {
                DisclosureGroup("What the Rust Brain does") {
                    Text(rustBrainText).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                }
                .font(.callout)
            }
        case .brainStatus:
            line(detail: app.settings.brainEngine == .rust ? "" : row.detail, below: true) { BrainStatusControl() }
        case .thinksWith:
            line(detail: app.settings.brainProvider.isLocal
                 ? "Choose the local model under Local AI. Applies the next time the Brain starts."
                 : "The selected provider receives prompts, relevant chat history and attached images for inference. Applies the next time the Brain starts.") {
                Picker("", selection: $app.settings.brainProvider) {
                    ForEach(BrainProvider.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden().fixedSize()
            } extra: {
                if app.localModelSettingsPending {
                    HStack {
                        Text(app.chatInferenceProblem).font(.caption).foregroundStyle(coral)
                        Spacer()
                        Button("Restart Brain…") {
                            app.pane = .chat
                            app.detail = nil
                            app.requestProcess(.restart)
                            openWindow(id: "main")
                            NSApp.activate(ignoringOtherApps: true)
                        }
                        .disabled(app.waitingForReply || app.executingProcess != nil || app.consent.pending != nil)
                    }
                }
            }
        case .claudeModel:
            line {
                Picker("", selection: $app.settings.claudeModel) {
                    ForEach(ClaudeModel.all) { Text($0.label).tag($0.id) }
                }
                .labelsHidden().fixedSize()
            }
        case .cloudModel:
            line {
                Picker("OpenAI model", selection: $app.settings.openAIModel) {
                    ForEach(OpenAIModel.allCases) { Text($0.label).tag($0) }
                }
                .labelsHidden().fixedSize()
            }
        case .anthropicKey:
            brainKey(.anthropic)
        case .openAIKey:
            brainKey(.openai)
        case .omlxKey:
            brainKey(.omlx)
        case .voiceInput:
            line { Toggle("", isOn: $app.settings.voiceInput).labelsHidden().toggleStyle(.switch) }
        case .cohereKey:
            line(below: true) { KeychainKeyControl(placeholder: "Cohere API key", read: CohereKey.read, save: CohereKey.save, forget: CohereKey.forget) }
        case .mapAddress:
            line(below: true) {
                TextField("Map address", text: $app.settings.mapURL, prompt: Text(AppSettings.defaultMapURL)).labelsHidden()
            }
        case .alerts:
            line { Toggle("", isOn: $app.settings.alerts).labelsHidden().toggleStyle(.switch) }
        case .keepRunning:
            line(detail: app.settings.keepNousRunningAfterQuit
                 ? "Closing the window or quitting the app leaves \(app.nousName) running: it keeps its clock, thinks and remembers. The app takes it back when it opens again, and the menu-bar icon shows it is running. Stop in the app always stops it."
                 : "Quitting the app stops the Brain. Closing the window alone keeps it running while the app stays open in the menu bar.") {
                Toggle("", isOn: $app.settings.keepNousRunningAfterQuit).labelsHidden().toggleStyle(.switch)
            }
        case .localSecret:
            line(below: true) { SecretControl() }
        case .dataFolder:
            line(below: true) {
                HStack {
                    Text(AppFiles.directory.path).font(.system(.callout, design: .monospaced)).textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                    Spacer()
                    Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([AppFiles.directory]) }
                }
            }
        case .staysHere:
            line { EmptyView() }
        case .brainDirectory:
            line(below: true) {
                HStack {
                    TextField("Brain directory", text: $app.settings.brainDir, prompt: Text("/path/to/Noesis/brain")).labelsHidden()
                    Button("Choose…") { app.chooseBrainDirectory() }
                }
            }
        case .python:
            line { TextField("Python", text: $app.settings.pythonPath, prompt: Text(".venv/bin/python")).labelsHidden().frame(width: 260) }
        case .localPort:
            line { TextField("Local port", value: $app.settings.httpPort, format: .number.grouping(.never)).labelsHidden().frame(width: 90) }
        case .extraEnvironment:
            line(below: true) {
                TextEditor(text: $app.settings.extraEnv)
                    .font(.system(.callout, design: .monospaced))
                    .frame(height: 70)
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.secondary.opacity(0.25)))
                    .accessibilityLabel("Extra environment")
            }
        case .version:
            line { Text(appVersion).foregroundStyle(.secondary).textSelection(.enabled) }
        case .releases:
            line {
                Button("Releases") { NSWorkspace.shared.open(URL(string: "https://github.com/ASKKPOP/Noesis/releases")!) }
            }
        case .brainVersion:
            line {
                Text(app.settings.brainEngine == .rust ? "Rust, built into the app"
                     : app.settings.managedBrainVersion.isEmpty ? "Your own folder" : app.settings.managedBrainVersion)
                    .foregroundStyle(.secondary).textSelection(.enabled)
            }
        }
    }

    private var appVersion: String {
        let info = Bundle.main.infoDictionary
        guard let short = info?["CFBundleShortVersionString"] as? String else { return "Not an app bundle (a development build)" }
        return (info?["CFBundleVersion"] as? String).map { "\(short) (\($0))" } ?? short
    }

    private func brainKey(_ key: BrainAPIKey) -> some View {
        line(below: true) {
            KeychainKeyControl(placeholder: key.label, read: key.read, save: { value in
                guard key.save(value) else { return false }
                if key == .omlx { app.omlxKeyRevision += 1 }
                return true
            }, forget: {
                key.forget()
                if key == .omlx { app.omlxKeyRevision += 1 }
            })
                .id(key)
        }
    }

    private func line<Control: View>(detail: String? = nil, below: Bool = false, @ViewBuilder control: () -> Control) -> some View {
        line(detail: detail, below: below, control: control) { EmptyView() }
    }

    private func line<Control: View, Extra: View>(detail: String? = nil, below: Bool = false,
                                                  @ViewBuilder control: () -> Control, @ViewBuilder extra: () -> Extra) -> some View {
        let text = detail ?? row.detail
        let titles = VStack(alignment: .leading, spacing: 3) {
            Text(row.title)
            if !text.isEmpty {
                Text(text).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        return VStack(alignment: .leading, spacing: 8) {
            if below {
                titles
                control()
            } else {
                HStack(alignment: .center, spacing: 16) {
                    titles
                    Spacer(minLength: 16)
                    control()
                }
            }
            extra()
        }
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private let rustBrainText = "The Rust Brain ships with this app. Nous starts permitted work in 100% Automatic mode. My Nous Activity can pause or resume work and shows the current goal and evidence. A joined Nous can check a reachable Grid visit, work on eligible Work Card steps, and receive Grid messages. Public research requires separate permission. Chat and local work also run off the Grid. Optional research tools use the signed Brain tools package."
}

/// Which Brain is installed and the buttons that install, check and update it.
private struct BrainStatusControl: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var installer: BrainInstaller

    private var status: String {
        if app.settings.brainEngine == .rust {
            return BrainLaunch.bundledRustProgram() == nil ? "Rust: not in this copy of the app" : "Rust, built into the app"
        }
        switch installer.phase {
        case .working(let step): return step
        case .failed(let why): return why
        case .updateAvailable(let tag): return "\(app.settings.managedBrainVersion) (newer: \(tag))"
        case .installed(let tag): return "\(tag), installed by the app"
        case .idle:
            if !app.settings.managedBrainVersion.isEmpty { return "\(app.settings.managedBrainVersion), installed by the app" }
            return app.settings.brainDir.isEmpty ? "Not installed" : "Your own folder"
        }
    }

    private var working: Bool { if case .working = installer.phase { return true } else { return false } }

    var body: some View {
        HStack {
            Text(status).foregroundStyle(.secondary).textSelection(.enabled)
            if working { ProgressView().controlSize(.small) }
            Spacer()
            Button(app.settings.managedBrainVersion.isEmpty ? "Install the Brain" : "Check for a newer Brain") {
                Task {
                    if app.settings.managedBrainVersion.isEmpty { await app.installBrain() }
                    else { await installer.check(installedTag: app.settings.managedBrainVersion) }
                }
            }
            .disabled(working)
            if case .updateAvailable(let tag) = installer.phase {
                Button("Update to \(tag)") { Task { await app.installBrain() } }.buttonStyle(.borderedProminent).disabled(working)
            }
        }
    }
}

/// An API key in the Keychain: saved (Forget), or a secure field to save one.
private struct KeychainKeyControl: View {
    let placeholder: String
    let read: () -> String?
    let save: (String) -> Bool
    let forget: () -> Void
    @State private var newKey = ""
    @State private var keySaved: Bool
    @State private var keyNote: String?

    init(placeholder: String, read: @escaping () -> String?, save: @escaping (String) -> Bool, forget: @escaping () -> Void) {
        self.placeholder = placeholder
        self.read = read
        self.save = save
        self.forget = forget
        _keySaved = State(initialValue: read() != nil)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                if keySaved {
                    Text("Saved in this Mac's Keychain").foregroundStyle(.secondary)
                    Spacer()
                    Button("Forget") { forget(); keySaved = false; keyNote = nil }
                } else {
                    SecureField(placeholder, text: $newKey).labelsHidden()
                    Button("Save") {
                        let k = newKey.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !k.isEmpty else { return }
                        if save(k) { keySaved = true; keyNote = nil } else { keyNote = "The key could not be saved in the Keychain." }
                        newKey = ""
                    }
                    .disabled(newKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            if let keyNote { Text(keyNote).foregroundStyle(.red).font(.caption) }
        }
    }
}

/// The local secret, hidden until shown, and Make New (not while the Brain runs with the old one).
private struct SecretControl: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var showSecret = false

    var body: some View {
        HStack {
            Text(showSecret ? app.secret : String(repeating: "•", count: 24))
                .font(.system(.callout, design: .monospaced))
                .textSelection(.enabled)
                .lineLimit(1)
                .truncationMode(.middle)
            Spacer()
            Button(showSecret ? "Hide" : "Show") { showSecret.toggle() }
            Button("Make New") { app.regenerateSecret() }.disabled(brain.isRunning)
        }
    }
}

extension Appearance {
    /// The look the whole app takes (every window, the menu-bar menu, open panels); nil follows this Mac.
    var nsAppearance: NSAppearance? {
        switch self {
        case .system: return nil
        case .light: return NSAppearance(named: .aqua)
        case .dark: return NSAppearance(named: .darkAqua)
        }
    }
}

extension FontChoice {
    var design: Font.Design {
        switch self {
        case .system: return .default
        case .serif: return .serif
        case .rounded: return .rounded
        case .monospaced: return .monospaced
        }
    }
}

extension TextSize {
    /// The Mac's own default is `.large`; the others step from it.
    var dynamicTypeSize: DynamicTypeSize {
        switch self {
        case .small: return .medium
        case .standard: return .large
        case .large: return .xLarge
        case .extraLarge: return .xxLarge
        }
    }
}

/// The owner's font and text size (Settings → Appearance), for a whole window.
struct OwnerTypography: ViewModifier {
    @EnvironmentObject private var app: AppModel
    func body(content: Content) -> some View {
        content
            .fontDesign(app.settings.fontDesign.design)
            .dynamicTypeSize(app.settings.textSize.dynamicTypeSize)
    }
}
