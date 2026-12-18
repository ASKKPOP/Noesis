import AppKit
import SwiftUI
import XCTest
@testable import NousMac

/// Found 2026-12-13 on a Mac whose Nous waited for its Grid registration: the Brain's notice (with its long
/// Brain key code) in the sidebar header made the window lay out 3584 pt tall instead of 712 pt, and the
/// menu vanished a second after opening. A long notice must never change the window's height.
@MainActor
final class SidebarNoticeLayoutTests: XCTestCase {
    private let notice = "Not on the Grid yet: did:noesis:hermes has no approved registration yet. File one in Nous for Mac "
        + "(My Nous → Register a Nous) with this Brain key code: "
        + "DADhdqqGK3dZntSDe8jXRW3cBUwRHHb3car2IDm67iw.NlpALOETeNSxXHc4essB87vU7q0SgjdLzD7bXJSrmK4"
        + " — waiting for approval… Chat works meanwhile, on this Mac only."

    private func windowHeight(_ text: String?) -> CGFloat {
        _ = NSApplication.shared
        let column = VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Hermes").font(.system(size: 22, weight: .semibold))
                if let text { SidebarNotice(text: text) }
            }.padding(16)
            List { ForEach(0..<25) { Text("Row \($0)") } }.listStyle(.sidebar)
        }
        let split = NavigationSplitView {
            column.navigationSplitViewColumnWidth(min: 210, ideal: 230, max: 280)
        } detail: { Text("detail") }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1040, height: 712),
                              styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let host = NSHostingView(rootView: split.frame(minWidth: 1040, minHeight: 660))
        window.contentView = host
        window.orderFrontRegardless()
        RunLoop.main.run(until: Date().addingTimeInterval(1.2))
        defer { window.close() }
        return host.fittingSize.height
    }

    func testALongNoticeDoesNotStretchTheWindow() {
        XCTAssertEqual(windowHeight(notice), windowHeight(nil), accuracy: 1)
    }

    func testAVeryLongNoticeDoesNotStretchTheWindow() {
        XCTAssertEqual(windowHeight(String(repeating: "A", count: 4000)), windowHeight(nil), accuracy: 1)
    }
    /// The Mac Studio showed all three columns vertically clipped when a sidebar
    /// status grew beyond the window. Exercise the combined header and wallet
    /// failure alongside a chat composer and a scrolling inspector.
    func testLongWalletFailureAndConcurrentAlertsKeepTheThreeColumnsInTheWindow() {
        let failure = String(repeating: "The sign-in failed. ", count: 400)
        let alerts = (0..<5).map { _ in String(repeating: "The Brain is waiting for approval. ", count: 400) }
        for height: CGFloat in [660, 712, 960] {
            for typeSize: DynamicTypeSize in [.medium, .xxLarge] {
                var anchors: [String: NSView] = [:]
                func anchor(_ name: String) -> LayoutAnchor { LayoutAnchor { anchors[name] = $0 } }
                let column = VStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Hermes").font(.system(size: 22, weight: .semibold)).background(anchor("sidebar header"))
                        SidebarNotices(notices: alerts)
                    }.padding(16)
                    List { ForEach(0..<25) { Text("Row \($0)") } }.listStyle(.sidebar)
                    SidebarNotice(text: failure).padding(.horizontal, 16)
                    Text("Settings").padding().background(anchor("sidebar settings"))
                }
                let split = NavigationSplitView {
                    column.navigationSplitViewColumnWidth(min: 210, ideal: 230, max: 280)
                } detail: {
                    HStack(spacing: 0) {
                        VStack {
                            ScrollView { ForEach(0..<25) { Text("Message \($0)") } }
                            TextField("Message", text: .constant("")).layoutPriority(1).background(anchor("chat composer"))
                        }.frame(maxHeight: .infinity)
                        ScrollView { ForEach(0..<25) { Text("Inspector \($0)") } }.frame(width: 300).background(anchor("right inspector"))
                    }
                }
                let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1040, height: height),
                                      styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
                window.isReleasedWhenClosed = false
                let host = NSHostingView(rootView: split.frame(minWidth: 1040, minHeight: 660).dynamicTypeSize(typeSize))
                window.contentView = host
                window.setContentSize(NSSize(width: 1040, height: height))
                window.orderFrontRegardless()
                RunLoop.main.run(until: Date().addingTimeInterval(1.2))
                let visible = window.contentLayoutRect.insetBy(dx: -1, dy: -1)
                XCTAssertEqual(anchors.count, 4)
                for (name, view) in anchors {
                    let frame = view.convert(view.bounds, to: nil)
                    XCTAssertFalse(frame.isEmpty, "\(name) disappeared at \(height), \(typeSize)")
                    XCTAssertTrue(visible.contains(frame), "\(name) is clipped at \(height), \(typeSize): \(frame), visible \(visible)")
                }
                window.close()
            }
        }
    }

}


// Record the real AppKit frame of a SwiftUI view after the split view lays out.
private struct LayoutAnchor: NSViewRepresentable {
    let capture: (NSView) -> Void

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        capture(view)
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {}
}
