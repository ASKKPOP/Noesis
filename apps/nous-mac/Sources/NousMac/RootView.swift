import SwiftUI

struct RootView: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess

    var body: some View {
        NavigationSplitView {
            PaneViewport {
                VStack(spacing: 0) {
                    NousHeader()
                    List(selection: Binding(get: { app.pane }, set: { if let pane = $0 { app.pane = pane } })) {
                        Section {
                            row(.myNous)
                            row(.dashboard)
                            row(.chat)
                        }
                        Section("Grid") {
                            row(.map)
                            row(.grid)
                            row(.works)
                        }
                        Section("This Nous") {
                            row(.profile)
                            row(.memory)
                            row(.wiki)
                            row(.skills)
                            row(.connectors)
                        }
                        Section("Machine") {
                            row(.localAI)
                            row(.logs)
                            row(.config)
                        }
                        Section("Help") {
                            ForEach(Pane.help) { row($0) }
                        }
                    }
                    .listStyle(.sidebar)
                    Divider()
                    WalletFooter().padding(.top, 10)
                    SettingsLink {
                        Label("Settings", systemImage: "gearshape")
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                }
            }
            .navigationSplitViewColumnWidth(min: 210, ideal: 230, max: 280)
        } detail: {
            let navigation = MyNousNavigation(pane: $app.pane, detail: $app.detail)
            PaneViewport {
                VStack(spacing: 0) {
                    if navigation.canGoBack {
                        Button(action: navigation.goBack) {
                            Label("Back to My Nous", systemImage: "chevron.left")
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        Divider()
                    }
                    detail
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .navigationTitle(app.pane.title)
            .navigationSubtitle(app.nousName)
            .toolbar {
                let visible = app.detail ?? app.pane
                if visible != .works {
                    ToolbarItem { DiscussionButton(topic: .pane(visible)) }
                }
            }
        }
    }

    private func row(_ pane: Pane) -> some View {
        Label(pane.title, systemImage: pane.symbol).tag(pane)
    }

    @ViewBuilder private var detail: some View {
        switch app.pane {
        case .dashboard: DashboardPane()
        case .chat: ChatPane()
        case .map: MapPane(browser: app.map)
        case .grid: GridAccessPane()
        case .myNous: MyNousHome()
        case .works: WorksPane()
        case .profile: ProfilePane()
        case .memory: MemoryPane()
        case .wiki: WikiPane()
        case .skills: SkillsPane()
        case .connectors: ConnectorsPane()
        case .localAI: LocalAIPane()
        case .logs: LogsPane()
        case .config: ConfigPane()
        case .helpCenter: HelpCenterPane()
        case .guide: GuidePane()
        case .faq: FAQPane()
        case .glossary: GlossaryPane()
        case .support: SupportPane()
        }
    }
}

/// The Nous this app manages, whether its Brain is running, and the switch for it.
private struct NousHeader: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess

    private var showsProcessButton: Bool {
        let visible = app.detail ?? app.pane
        return visible != .logs && !(app.pane == .myNous && app.detail == nil)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(app.nousName).font(.system(size: 22, weight: .semibold))
            HStack(spacing: 6) {
                Circle().fill(brain.isRunning ? Color.green : Color.secondary.opacity(0.5)).frame(width: 8, height: 8)
                Text(brain.isRunning ? "Brain running" : app.settings.keepBrainRunning ? "Brain restarting" : "Brain stopped").font(.callout).foregroundStyle(.secondary)
                Spacer()
                if showsProcessButton {
                    if app.executingProcess != nil {
                        ProgressView().controlSize(.small)
                    } else if brain.isRunning || app.settings.keepBrainRunning {
                        Button("Stop") { app.processButton(.stop) }.controlSize(.small)
                    } else {
                        Button("Start") { app.processButton(.start) }.controlSize(.small).buttonStyle(.borderedProminent)
                    }
                }
            }
            let notices = [app.startProblem, app.brainNotice, BrainWait.notice(running: brain.isRunning, logs: brain.logs),
                           app.localAINotice, app.emailNotice].compactMap { $0 }
            if !notices.isEmpty { SidebarNotices(notices: notices) }
        }
        .padding(16)
    }
}

/// Keep multiple alerts within the sidebar; scroll to read the rest.
struct SidebarNotices: View {
    let notices: [String]

    var body: some View {
        ViewThatFits(in: .vertical) {
            rows
            ScrollView { rows }
        }
        .frame(maxHeight: 144, alignment: .topLeading)
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(notices.enumerated()), id: \.offset) { _, notice in
                SidebarNotice(text: notice)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A line of the sidebar header's notices. The Brain's own wording can hold a long unbroken key code, and a
/// notice with no line limit made the whole window lay out thousands of points tall (3584 pt for a 712 pt
/// window), pushing the sidebar list out of sight a second after the app opened. The limit keeps the header short.
struct SidebarNotice: View {
    static let lineLimit = 10
    let text: String

    var body: some View {
        Text(text).font(.caption).foregroundStyle(coral)
            .lineLimit(Self.lineLimit)
            .fixedSize(horizontal: false, vertical: true)
            .help(text)
    }
}

/// A screen's standard states: a problem, nothing yet, or content.
struct Notice: View {
    let symbol: String
    let title: String
    let message: String

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 36)).foregroundStyle(.secondary)
            Text(title).font(.title3.weight(.semibold))
            Text(message).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: 440).textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(40)
    }
}

struct Card<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline)
            content
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.15)))
    }
}

struct KeyValue: View {
    let key: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(key).foregroundStyle(.secondary).frame(width: 120, alignment: .leading)
            Text(value.isEmpty ? "—" : value).textSelection(.enabled)
            Spacer(minLength: 0)
        }
    }
}
