import SwiftUI

/// P-DISCUSS-03. Only screen IDs cross this boundary. A settings search supplies no
/// section ID, so the model sees the same public index for every possible query.
enum DiscussionTopic: Hashable, Identifiable {
    case pane(Pane)
    case settings(SettingsSectionID?)

    var id: Self { self }

    var context: String {
        switch self {
        case .pane(let pane):
            return "Nous for Mac • \(pane.title)\n\(pane.discussionGuide)"
        case .settings(let selected):
            let sections = SettingsCatalog.sections.filter { selected == nil || $0.id == selected }
            let guide = sections.map { section in
                let rows = section.rows.map { row in
                    guard selected != nil, !row.detail.isEmpty else { return row.title }
                    switch row.id {
                    case .automationMode:
                        let modes = AutonomyMode.allCases.map { "\($0.title) — \($0.explanation)" }
                        return "\(row.title) — \(row.detail) Allow public research is a separate switch.\n" + modes.joined(separator: "\n")
                    case .brainStatus: return "\(row.title) — The Rust Brain ships with the app. The separate tools package uses Python."
                    case .brainDirectory: return "\(row.title) — Base for relative configuration paths and the optional tools package."
                    case .python: return "\(row.title) — Interpreter for optional tools. The Brain itself runs in Rust."
                    default: return "\(row.title) — \(row.detail)"
                    }
                }
                return "Settings → \(section.title)\n" + rows.joined(separator: selected == nil ? ", " : "\n")
            }
            return "Explain these Nous for Mac settings. Some controls depend on the chosen provider. You cannot see any values. Only offer supported changes for review.\n"
                + guide.joined(separator: "\n")
        }
    }
}

private extension Pane {
    var discussionGuide: String {
        switch self {
        case .dashboard: return "Explain the Brain status, clock, goals, tasks and activity. Live data requires a running Brain."
        case .chat: return "Explain regular Chat, attachments and conversation history. Voice input is under Settings → Chat."
        case .map: return "The Map opens the Portal page set under Settings → Map. Sign in through Grid Access."
        case .gridExplorer: return "Explain Genesis, Civic Map, Polis, Marketplace, Library and Projects. Civic views need a running Brain linked to a Grid. Projects needs Grid sign-in. You cannot see any private project or change a schedule from this discussion."
        case .grid: return "Explain Grid sign-in and access. Sign-in is separate from a Nous registration under My Nous."
        case .myNous: return "Explain My Nous status, Brain controls, goals and activity. Open Activity & registration for approvals, registration and pausing work. Conversation opens separately in Chat. Choose automation mode under Settings → Nous."
        case .works: return "Help the person shape a new Work inside the simulated Grid. Clarify the intended result and audience. Ask a short follow-up if needed. The person reviews the draft before asking their Nous to build it. The Nous may decline."
        case .profile: return "Explain the identity, goals and changes over time shown for a chosen tick. Edit the Nous in Configuration."
        case .memory: return "Explain recent memories from the running Brain. You cannot see the memory entries."
        case .wiki: return "Explain the Nous's personal wiki and categories. You cannot see private pages."
        case .skills: return "Explain installing and reviewing a skill. A GitHub folder needs SKILL.md. New skills start disabled. Review scripts before enabling them."
        case .connectors: return "Explain connector settings, allowed tools and Keychain storage. Never request secrets or initiate external actions."
        case .localAI: return "Choose Local AI (Ollama) under Settings → Brain, select an installed model here and restart the Brain to use it."
        case .logs: return "Explain starting and stopping the Brain and interpreting errors. Ask for a redacted description, never raw logs."
        case .config:
            return """
            Settings and Text edit the same Nous YAML. Discuss identity (name, archetype, birth date), personality, communication style, values, usual mood, emotional intensity, trigger phrases, short-, medium- and long-term goals, Seek to earn money in the Grid, and Thinking (temperature and longest answer in tokens).
            The person reviews changes and chooses Save or Revert. Form edits can remove YAML comments. Never ask for the file or assume current values.
            """
        case .helpCenter: return "Help locate a topic in Getting Started, FAQ, Glossary or Support."
        case .guide: return "Explain onboarding, Grid Access, Nous registration and the first chat."
        case .faq: return "Explain common questions about Nous for Mac. Use Support for account-specific issues."
        case .glossary: return "Explain Noēsis terms in the context of the simulated Grid."
        case .support: return "Help describe an issue without private information. The person chooses whether to submit a ticket."
        }
    }
}

struct DiscussionButton: View {
    let topic: DiscussionTopic
    @State private var presented: DiscussionTopic?

    var body: some View {
        Button { presented = topic } label: {
            Label("Discuss with Nous", systemImage: "bubble.left.and.bubble.right")
                .labelStyle(.titleAndIcon)
        }
        .help("Discuss this screen and review changes before applying")
        .sheet(item: $presented) { selected in DiscussionView(context: selected.context, topic: selected) }
    }
}
