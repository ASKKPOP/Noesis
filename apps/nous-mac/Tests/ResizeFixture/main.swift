import AppKit
import SwiftUI

@MainActor
final class Recorder {
    var anchors: [String: NSView] = [:]
    var failed = false

    func check(_ window: NSWindow, _ name: String) {
        let visible = window.contentLayoutRect.insetBy(dx: -2, dy: -2)
        for tag in ["header", "settings", "controls", "composer", "inspector"] {
            guard let view = anchors[tag] else {
                failed = true
                print("\(name): \(tag) missing")
                continue
            }
            let frame = view.convert(view.bounds, to: nil)
            if frame.isEmpty || !visible.contains(frame) {
                failed = true
                print("\(name): \(tag) escaped \(frame); visible \(visible)")
            }
        }
        print("checked \(name)")
    }
}

struct Probe: NSViewRepresentable {
    let capture: (NSView) -> Void

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        capture(view)
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {}
}

struct Fixture: View {
    @State private var recorder = Recorder()
    @State private var count = 70

    private func anchor(_ tag: String) -> Probe {
        Probe { recorder.anchors[tag] = $0 }
    }

    var body: some View {
        NavigationSplitView {
            PaneViewport {
                VStack(spacing: 0) {
                    Text("Hermes").font(.system(size: 22, weight: .semibold))
                        .padding(16).background(anchor("header"))
                    List { ForEach(0..<25) { Text("Item \($0)") } }.listStyle(.sidebar)
                    Divider()
                    Text("Settings").padding().background(anchor("settings"))
                }
            }
            .navigationSplitViewColumnWidth(min: 210, ideal: 230, max: 280)
        } detail: {
            PaneViewport {
                HStack(spacing: 0) {
                    VStack(spacing: 0) {
                        Text("Controls").padding(.vertical, 10).background(anchor("controls"))
                        ScrollViewReader { proxy in
                            ScrollView {
                                LazyVStack(alignment: .leading, spacing: 18) {
                                    ForEach(0..<count, id: \.self) { i in
                                        Text(String(repeating: "Question and answer about the Grid \(i). ", count: 8))
                                            .textSelection(.enabled).id(i)
                                    }
                                }
                                .padding(24)
                                .frame(maxWidth: 760)
                                .frame(maxWidth: .infinity)
                            }
                            .onAppear { proxy.scrollTo(count - 1, anchor: .bottom) }
                        }
                        VStack {
                            TextField("Message", text: .constant(""), axis: .vertical)
                                .textFieldStyle(.plain).lineLimit(2...8)
                            HStack {
                                Text("Add image")
                                Spacer()
                                Text("Send")
                            }
                            Text("Prompts and relevant chat history go to the model for inference.")
                                .font(.caption).fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(20)
                        .layoutPriority(1)
                        .background(anchor("composer"))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    Divider()
                    ScrollView {
                        VStack(alignment: .leading, spacing: 22) {
                            ForEach(0..<28, id: \.self) { i in
                                Text("Inspector section \(i)")
                                Text(String(repeating: "Information about the Nous. ", count: 25))
                                    .font(.caption).fixedSize(horizontal: false, vertical: true)
                                Divider()
                            }
                        }
                        .padding(18)
                    }
                    .frame(width: 300)
                    .background(anchor("inspector"))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .navigationTitle("Chat")
            .navigationSubtitle("Hermes")
            .toolbar {
                ToolbarItem { Button("Discuss with Nous") {} }
                ToolbarItem { Button("Clear") {} }
                ToolbarItem { Button("Inspector") {} }
            }
        }
        .frame(minWidth: 1040, minHeight: 660)
        .task {
            try? await Task.sleep(for: .seconds(1))
            guard let window = NSApp.windows.first(where: { $0.isVisible }) else {
                print("No native window opened")
                exit(1)
            }
            window.setContentSize(CGSize(width: 1450, height: 900))
            try? await Task.sleep(for: .milliseconds(400))
            recorder.check(window, "initial")
            let sizes = [
                CGSize(width: 1040, height: 660),
                CGSize(width: 1380, height: 760),
                CGSize(width: 1040, height: 660),
                CGSize(width: 1120, height: 890),
                CGSize(width: 1040, height: 660),
            ]
            for (index, size) in sizes.enumerated() {
                window.setContentSize(size)
                count += 1  // The conversation updates while the same window resizes.
                try? await Task.sleep(for: .milliseconds(400))
                recorder.check(window, "resize \(index)")
            }
            window.zoom(nil)
            try? await Task.sleep(for: .milliseconds(700))
            recorder.check(window, "zoom")
            window.zoom(nil)
            try? await Task.sleep(for: .milliseconds(700))
            recorder.check(window, "restore")
            // The green window control also enters and leaves native full screen.
            NSApp.setActivationPolicy(.regular)
            NSApp.activate(ignoringOtherApps: true)
            window.collectionBehavior.insert(.fullScreenPrimary)
            window.makeKeyAndOrderFront(nil)
            window.toggleFullScreen(nil)
            for _ in 0..<60 where !window.styleMask.contains(.fullScreen) {
                try? await Task.sleep(for: .milliseconds(100))
            }
            try? await Task.sleep(for: .seconds(1))
            guard window.styleMask.contains(.fullScreen) else {
                // Hosted CI has no interactive macOS Space. Preserve the resize
                // failures and report the unavailable native transition separately.
                if ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true", !recorder.failed {
                    print("Native full-screen unavailable on hosted runner")
                    fflush(stdout)
                    exit(77)
                }
                print("Native full-screen transition did not occur")
                exit(1)
            }
            recorder.check(window, "full screen")
            window.toggleFullScreen(nil)
            for _ in 0..<60 where window.styleMask.contains(.fullScreen) {
                try? await Task.sleep(for: .milliseconds(100))
            }
            try? await Task.sleep(for: .seconds(1))
            guard !window.styleMask.contains(.fullScreen) else {
                print("Native full-screen restore did not occur")
                exit(1)
            }
            recorder.check(window, "full-screen restore")
            fflush(stdout)
            exit(recorder.failed ? 1 : 0)
        }
    }
}

// A real SwiftUI WindowGroup is essential: a standalone NSHostingView window
// did not reproduce the same intrinsic-column resize failure.
@main
struct LayoutFixtureApp: App {
    var body: some Scene {
        WindowGroup("Nous Resize Test") { Fixture() }
    }
}
