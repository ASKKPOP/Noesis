import AppKit
import SwiftUI

/// A Help row of the sidebar: one of the Portal's own help pages (Help Center, Getting Started,
/// FAQ, Glossary, Support), shown live in the app. This app writes none of the help itself.
struct HelpPane: View {
    @EnvironmentObject private var app: AppModel
    let pane: Pane
    @ObservedObject var browser: MapBrowser

    private var address: URL? {
        guard let portal = app.portal, let path = pane.portalPath else { return nil }
        return MapBrowser.page(path, on: portal)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button { browser.web.goBack() } label: { Image(systemName: "chevron.left") }
                    .disabled(!browser.canGoBack)
                    .accessibilityLabel("Back")
                Button { open() } label: { Image(systemName: "house") }
                    .accessibilityLabel("Back to \(pane.title)")
                Button { browser.web.reload() } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("Reload")
                Text(browser.current?.absoluteString ?? address?.absoluteString ?? "")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .textSelection(.enabled)
                if browser.loading { ProgressView().controlSize(.small) }
                Spacer()
                Button("Open in Browser") {
                    if let url = browser.current ?? address { NSWorkspace.shared.open(url) }
                }
                .disabled(address == nil)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            Divider()
            if address == nil {
                Notice(symbol: "questionmark.circle", title: "No Portal address",
                       message: "Set the Portal's map address under Settings, for example https://noesiis.com/worldmap/orbital. The help pages are on that site.")
            } else if let problem = browser.problem {
                VStack(spacing: 14) {
                    Notice(symbol: "wifi.exclamationmark", title: "\(pane.title) could not be opened", message: problem)
                        .frame(maxHeight: 220)
                    Button("Try Again") { open() }.buttonStyle(.borderedProminent)
                    Spacer()
                }
            } else {
                WebView(web: browser.web)
            }
        }
        // Each row is its own page: choosing another row opens that page.
        .task(id: pane) { open() }
        .onChange(of: app.settings.mapURL) { _, _ in open() }
    }

    private func open() {
        if let address { browser.open(address) }
    }
}
