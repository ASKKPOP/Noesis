import SwiftUI

struct DesktopDetail: View {
    let pane: Pane

    @ViewBuilder var body: some View {
        switch pane {
        case .grid: GridAccessPane()
        case .works: WorksPane()
        case .memory: MemoryPane()
        case .localAI: LocalAIPane()
        case .logs: LogsPane()
        case .skills: SkillsPane()
        case .wiki: WikiPane()
        case .connectors: ConnectorsPane()
        case .config: ConfigPane()
        case .myNous: MyNousPane()
        default: EmptyView()
        }
    }
}

struct ProcessNotice: View {
    @EnvironmentObject private var app: AppModel

    var body: some View {
        if let command = app.consent.pending {
            HStack {
                Text(command == .start ? "Start the Brain and keep it running?" :
                    "\(command.rawValue) the Brain? This interrupts active work.")
                Spacer()
                Button("Cancel") { app.consent.cancel() }
                Button(command.rawValue) { app.confirmProcess() }.buttonStyle(.borderedProminent)
            }
        } else if let command = app.executingProcess {
            HStack {
                ProgressView().controlSize(.small)
                Text("\(command.rawValue) Brain in progress…")
            }
        } else if let result = app.processResult {
            HStack {
                Text(result).textSelection(.enabled)
                Spacer()
                Button("Dismiss") { app.processResult = nil }
            }
        }
    }
}

// P-MYNAV-01. Toolbar destinations replace the current pane, including any open registration detail.
struct MyNousNavigation {
    static let destinations: [Pane] = [.myNous, .profile, .memory, .wiki, .skills,
                                       .connectors, .localAI, .logs, .config]
    @Binding var pane: Pane
    @Binding var detail: Pane?

    // P-MYNAV-02. All toolbar subpages share a return path to the overview.
    var canGoBack: Bool { pane != .myNous && Self.destinations.contains(pane) }

    func goBack() {
        guard canGoBack else { return }
        select(.myNous)
    }

    func select(_ destination: Pane) {
        detail = nil
        pane = destination
    }
}

struct MyNousHome: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var showAssets = false

    var body: some View {
        VStack(spacing: 0) {
            if app.detail == nil {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 2) { tools }.fixedSize(horizontal: true, vertical: false)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 8), spacing: 4) {
                        tools
                    }
                }
                .buttonStyle(.plain)
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(Color(nsColor: .controlBackgroundColor))
                Divider()
            }
            ProcessNotice().padding(.horizontal, 20).padding(.vertical, 6)
            if let detail = app.detail {
                HStack {
                    Button { app.detail = nil } label: { Label("Back to My Nous", systemImage: "chevron.left") }
                    Text(DesktopCommand.title(detail)).font(.headline)
                    Spacer()
                }.padding(.horizontal, 20).padding(.vertical, 8)
                DesktopDetail(pane: detail)
            } else {
                DashboardPane(myNous: true).id(brain.runningRecord?.startedAt)
                    .toolbar {
                        ToolbarItem {
                            Button("Activity & registration") { app.openRegistration() }
                        }
                    }
            }
        }.sheet(isPresented: $showAssets) {
            MyAssets().id(brain.runningRecord?.startedAt)
        }
    }

    @ViewBuilder private var tools: some View {
        let navigation = MyNousNavigation(pane: $app.pane, detail: $app.detail)
        ForEach(MyNousNavigation.destinations) { pane in
            Button { navigation.select(pane) } label: {
                tool(pane.symbol, pane.title, selected: pane == app.pane)
            }
            .help(pane.title)
            if pane == .myNous {
                Button { showAssets = true } label: { tool("shippingbox", "My Assets") }.help("My Assets")
            }
        }
    }

    private func tool(_ icon: String, _ title: String, selected: Bool = false) -> some View {
        VStack(spacing: 5) {
            Image(systemName: icon).font(.system(size: 17)).frame(height: 20)
            Text(title).font(.system(size: 11, weight: .medium)).lineLimit(1).minimumScaleFactor(0.85)
        }
        .padding(.horizontal, 5).padding(.vertical, 7)
        .frame(minWidth: 53, maxWidth: .infinity)
        .foregroundStyle(selected ? coral : Color.primary.opacity(0.8))
        .background(selected ? coral.opacity(0.13) : .clear, in: RoundedRectangle(cornerRadius: 9))
        .contentShape(Rectangle())
    }
}

struct MyNousMetric: View {
    let pane: Pane
    let value: String
    let caption: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(pane.title, systemImage: pane.symbol).font(.headline)
            Text(value).font(.title2.weight(.semibold))
            Text(caption).font(.caption).foregroundStyle(.secondary)
        }
        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}

extension View {
    func nousSurface(_ color: Color, radius: CGFloat = 16, intensity: Double = 0.12) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background {
            shape.fill(Color(nsColor: .controlBackgroundColor))
                .overlay(shape.fill(LinearGradient(
                    colors: [color.opacity(intensity), color.opacity(intensity * 0.55)],
                    startPoint: .topLeading, endPoint: .bottomTrailing)))
                .overlay(shape.strokeBorder(color.opacity(0.25)))
        }
    }
}

struct MyNousCard<Content: View>: View {
    var accent: Color = .teal
    var symbol: String = "waveform.path.ecg"
    let title: String
    let action: String
    let open: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .frame(width: 32, height: 32)
                    .background(accent.opacity(0.19), in: RoundedRectangle(cornerRadius: 9))
                Text(title).font(.system(size: 17, weight: .semibold))
                Spacer()
                Button(action: open) {
                    Text(action + " ›").font(.callout.weight(.medium))
                        .padding(.horizontal, 10).padding(.vertical, 5)
                        .background(accent.opacity(0.11), in: Capsule())
                }.buttonStyle(.plain)
            }
            content
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .nousSurface(accent)
    }
}
