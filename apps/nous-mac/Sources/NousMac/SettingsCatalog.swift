import Foundation

/// The Settings window's sections, in sidebar order.
enum SettingsSectionID: String, CaseIterable {
    case nous, account, appearance, brain, chat, map, notifications, background, privacy, advanced, app
}

/// One setting. The Settings window draws a control for every case (an exhaustive switch), so a row
/// in the catalog is always drawn and nothing is drawn without a row (P-SETTINGS-02).
enum SettingsRowID: String, CaseIterable {
    case configFile, nousName, automationMode, roomSocial
    case gridAddress, account, wallet, joinGrid
    case appearance, font, textSize
    case brainEngine, brainStatus, thinksWith, claudeModel, anthropicKey, omlxKey, cloudModel, openAIKey
    case voiceInput, cohereKey
    case mapAddress
    case alerts
    case keepRunning
    case localSecret, dataFolder, staysHere
    case brainDirectory, python, localPort, extraEnvironment
    case version, releases, brainVersion
}

struct SettingsRow: Identifiable, Equatable {
    let id: SettingsRowID
    let title: String
    /// One grey line under the title, searched with it; "" for none.
    let detail: String
}

struct SettingsSection: Identifiable, Equatable {
    let id: SettingsSectionID
    let title: String
    let symbol: String
    let rows: [SettingsRow]
}

/// Every setting the app has, by section, and the Settings search (P-SETTINGS-01, P-SETTINGS-02).
enum SettingsCatalog {
    static let sections: [SettingsSection] = [
        SettingsSection(id: .nous, title: "Nous", symbol: "brain.head.profile", rows: [
            SettingsRow(id: .configFile, title: "Configuration file", detail: "The Nous's YAML file. This app manages the Nous it names."),
            SettingsRow(id: .nousName, title: "Nous name", detail: "Read from the configuration file."),
            SettingsRow(id: .automationMode, title: "Autonomy", detail: "Nous starts permitted work automatically. Pause or resume in My Nous Activity."),
            SettingsRow(id: .roomSocial, title: "Room social preferences", detail: "Share my avatar and automatic friendship apply to the Genesis B-01-d1 room pilot."),
        ]),
        SettingsSection(id: .account, title: "Account", symbol: "person.crop.circle", rows: [
            SettingsRow(id: .gridAddress, title: "Grid address", detail: "Your account and the Grid the Nous may join. It must start with https://."),
            SettingsRow(id: .account, title: "Your account", detail: "Sign in under Grid Access in the main window."),
            SettingsRow(id: .wallet, title: "Wallet", detail: "Connect Wallet or disconnect your wallet for this Grid account."),
            SettingsRow(id: .joinGrid, title: "This Nous joins the Grid", detail: "Used the next time the Brain starts. Until its registration is approved the Nous chats with you on this Mac only and does nothing on the Grid."),
        ]),
        SettingsSection(id: .appearance, title: "Appearance", symbol: "circle.lefthalf.filled", rows: [
            SettingsRow(id: .appearance, title: "Appearance", detail: "System follows this Mac's light or dark setting."),
            SettingsRow(id: .font, title: "Font", detail: "The typeface of every window: the system's, a serif, a rounded or a monospaced design."),
            SettingsRow(id: .textSize, title: "Text size", detail: "How large the text of every window is."),
        ]),
        SettingsSection(id: .brain, title: "Brain", symbol: "cpu", rows: [
            SettingsRow(id: .brainEngine, title: "Brain engine", detail: "The Rust Brain is built into the app and is the only engine; the Python Brain is switched off."),
            SettingsRow(id: .brainStatus, title: "Brain", detail: "The app downloads the latest Brain by itself, checks that Noēsis signed it, and sets up its Python. Your Nous's memory is kept apart and stays when the Brain is updated."),
            SettingsRow(id: .thinksWith, title: "What your Nous thinks with", detail: "Choose Local AI (Ollama or oMLX), Claude, or OpenAI. Applies the next time the Brain starts."),
            SettingsRow(id: .claudeModel, title: "Claude model", detail: "By task lets the Brain pick a model for each task."),
            SettingsRow(id: .anthropicKey, title: "Anthropic API key", detail: "Kept in this Mac's Keychain and given only to the Brain this app starts, never to the Grid. Anthropic bills your account."),
            SettingsRow(id: .omlxKey, title: "oMLX API key", detail: "Optional for a server without authentication. Kept in this Mac’s Keychain."),
            SettingsRow(id: .cloudModel, title: "OpenAI model", detail: "Applies after restarting the Brain. Tools stay within the simulation. External connectors, hooks and research are paused."),
            SettingsRow(id: .openAIKey, title: "OpenAI API key", detail: "Use a key from your own OpenAI account for inference and billing. The key is saved in the Mac Keychain."),
        ]),
        SettingsSection(id: .chat, title: "Chat", symbol: "bubble.left.and.bubble.right", rows: [
            SettingsRow(id: .voiceInput, title: "Voice input", detail: "A microphone button in the chat. What you say is turned into text by Cohere Transcribe 2.0 with your own Cohere key and put in the message box for you to read and send. The recording goes to Cohere; nothing else leaves this Mac. Off by default."),
            SettingsRow(id: .cohereKey, title: "Cohere API key", detail: "Kept in this Mac's Keychain and sent only to the Brain this app starts, with each recording, never to the Grid. Cohere bills your account."),
        ]),
        SettingsSection(id: .map, title: "Map", symbol: "globe", rows: [
            SettingsRow(id: .mapAddress, title: "Map address", detail: "The Portal page the Map screen opens."),
        ]),
        SettingsSection(id: .notifications, title: "Notifications", symbol: "bell", rows: [
            SettingsRow(id: .alerts, title: "Tell me when the Brain or the local AI keeps failing", detail: "A Notification Center message, and an email to your Grid account when you are signed in. The notices in the main window always show."),
        ]),
        SettingsSection(id: .background, title: "Background", symbol: "moon.zzz", rows: [
            SettingsRow(id: .keepRunning, title: "Keep the Nous running when the app quits", detail: "Closing the window or quitting the app leaves the Nous running: it keeps its clock, thinks and remembers. Off: quitting the app stops the Brain."),
        ]),
        SettingsSection(id: .privacy, title: "Privacy", symbol: "lock", rows: [
            SettingsRow(id: .localSecret, title: "Local secret", detail: "This app made the secret and hands it to the Brain when it starts it, so only this app can read your Nous through the local port. It is kept in a file only you can read."),
            SettingsRow(id: .dataFolder, title: "Where your data lives", detail: "Settings, chats and each Nous's memory, in Application Support."),
            SettingsRow(id: .staysHere, title: "What stays on this Mac", detail: "The app keeps settings, chat history and memories on this Mac. Claude and OpenAI receive prompts, relevant context and attached images for inference. API keys and your Grid password stay in the Keychain."),
        ]),
        SettingsSection(id: .advanced, title: "Advanced", symbol: "wrench.and.screwdriver", rows: [
            SettingsRow(id: .brainDirectory, title: "Brain directory", detail: "Your own Brain folder, in place of the Brain the app installs."),
            SettingsRow(id: .python, title: "Python", detail: "Absolute, or inside the Brain directory."),
            SettingsRow(id: .localPort, title: "Local port", detail: "Where this app reaches the Brain on this Mac."),
            SettingsRow(id: .extraEnvironment, title: "Extra environment", detail: "One KEY=VALUE per line, for example GRID_URL. Enter OpenAI API keys under Brain. Changes apply the next time the Brain starts."),
        ]),
        SettingsSection(id: .app, title: "Desktop app", symbol: "info.circle", rows: [
            SettingsRow(id: .version, title: "Version", detail: ""),
            SettingsRow(id: .releases, title: "Releases", detail: "Every version of the app and the Brain, on GitHub."),
            SettingsRow(id: .brainVersion, title: "Brain in use", detail: ""),
        ]),
    ]

    /// The sections and rows a search shows. A blank query shows everything. Otherwise a row is kept
    /// when the query (trimmed, any case) is in its title or detail, a section whose title holds the
    /// query keeps all its rows, a section with no row left is dropped, and order is kept.
    static func search(_ query: String, in sections: [SettingsSection]) -> [SettingsSection] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return sections }
        func has(_ text: String) -> Bool { text.lowercased().contains(q) }
        return sections.compactMap { section in
            let rows = has(section.title) ? section.rows : section.rows.filter { has($0.title) || has($0.detail) }
            return rows.isEmpty ? nil : SettingsSection(id: section.id, title: section.title, symbol: section.symbol, rows: rows)
        }
    }
}
