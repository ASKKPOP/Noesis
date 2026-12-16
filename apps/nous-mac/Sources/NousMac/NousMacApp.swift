import AppKit
import SwiftUI

/// The app's own life, apart from its window (P-BGRUN-02): macOS tells the delegate when the app has opened and
/// when it quits, with or without a window.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, ObservableObject {
    let app = AppModel()

    func applicationDidFinishLaunching(_ notification: Notification) { app.happened(.launched) }
    func applicationWillTerminate(_ notification: Notification) { app.happened(.terminating) }
}

@main
struct NousMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    private var app: AppModel { delegate.app }

    var body: some Scene {
        WindowGroup("Nous", id: "main") {
            RootView()
                .modifier(OwnerTypography())
                .environmentObject(app)
                .environmentObject(app.viewer)
                .environmentObject(app.brain)
                .environmentObject(app.account)
                .environmentObject(app.localAI)
                .environmentObject(app.installer)
                .frame(minWidth: 1040, minHeight: 660)
                .tint(coral)
                .onAppear {
                    app.applyAppearance()
                    NSApp.setActivationPolicy(.regular)
                    NSApp.activate(ignoringOtherApps: true)
                    app.happened(.windowOpened)
                }
                .onDisappear { app.happened(.windowClosed) }
        }
        .commands {
            CommandGroup(after: .help) {
                Button("Apple Setup Guide…") { NSWorkspace.shared.open(AppleSetupGuide.url) }
            }
            CommandGroup(replacing: .newItem) {
                Button("Choose Nous Configuration…") { app.chooseConfigFile() }.keyboardShortcut("o")
            }
            // The Mac's own Cut, Copy, Paste, Delete and Select All, with one change: Paste offers a copied
            // image to the chat first (D-APP-17, P-CHATIMG-05).
            CommandGroup(replacing: .pasteboard) {
                Button("Cut") { NSApp.sendAction(#selector(NSText.cut(_:)), to: nil, from: nil) }.keyboardShortcut("x")
                Button("Copy") { NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: nil) }.keyboardShortcut("c")
                Button("Paste") { ChatPaste.paste() }.keyboardShortcut("v")
                Button("Delete") { NSApp.sendAction(#selector(NSText.delete(_:)), to: nil, from: nil) }
                Button("Select All") { NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: nil) }.keyboardShortcut("a")
            }
        }
        // Its own window, like the Claude desktop app's; ⌘, and the app menu's Settings… open it.
        Settings {
            SettingsWindow()
                .modifier(OwnerTypography())
                .environmentObject(app)
                .environmentObject(app.viewer)
                .environmentObject(app.brain)
                .environmentObject(app.account)
                .environmentObject(app.localAI)
                .environmentObject(app.installer)
                .tint(coral)
        }
        // Shows that the Nous is still running when its window is closed (D-APP-12).
        MenuBarExtra {
            NousMenu().environmentObject(app).environmentObject(app.brain)
        } label: {
            NousMenuIcon(brain: app.brain)
        }
    }
}

private struct NousMenuIcon: View {
    @ObservedObject var brain: BrainProcess
    var body: some View { Image(systemName: brain.isRunning ? "brain.head.profile.fill" : "brain.head.profile") }
}

/// The menu-bar menu: whether the Nous runs, and the way back to its window.
private struct NousMenu: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Text(brain.isRunning ? "\(app.nousName) is running" : "\(app.nousName) is stopped")
        Button("Open Nous") {
            NSApp.setActivationPolicy(.regular)
            openWindow(id: "main")
            NSApp.activate(ignoringOtherApps: true)
        }
        Divider()
        if brain.isRunning || app.settings.keepBrainRunning {
            Button("Stop \(app.nousName)") { app.stopBrain() }
                .disabled(app.executingProcess != nil || app.consent.pending != nil)
        } else {
            Button("Start \(app.nousName)") { app.startBrain() }
                .disabled(app.executingProcess != nil || app.consent.pending != nil)
        }
        Divider()
        Button(app.settings.keepNousRunningAfterQuit && brain.isRunning ? "Quit the App (\(app.nousName) keeps running)" : "Quit Nous") {
            NSApp.terminate(nil)
        }
    }
}

/// The Rust core's view of the configured Nous at a chosen tick.
final class ViewerModel: ObservableObject {
    static let maxTick = 5000

    @Published private(set) var view: NousView?
    @Published private(set) var problem: String?
    @Published var tick: Double = 0 { didSet { if Int(tick) != Int(oldValue) { refresh() } } }

    private var yaml: String?

    /// Show the configuration at `path`; an empty path shows nothing.
    func load(path: String) {
        guard !path.isEmpty else {
            yaml = nil
            view = nil
            problem = nil
            return
        }
        do {
            yaml = try String(contentsOfFile: path, encoding: .utf8)
            if tick != 0 { tick = 0 } else { refresh() }
        } catch {
            yaml = nil
            view = nil
            problem = "Could not read \((path as NSString).lastPathComponent): \(error.localizedDescription)"
        }
    }

    private func refresh() {
        guard let yaml else { return }
        do {
            view = try BrainCore.view(yaml: yaml, tick: Int(tick))
            problem = nil
        } catch {
            view = nil
            problem = error.localizedDescription
        }
    }
}
