import SwiftUI
import WebKit

/// The Portal's map of Grids, shown live from the Portal itself. The map is the Portal's page; its side panel is
/// drawn by this app (MapPanel, D-APP-11), like the Chat panel, and shown or hidden with the same button.
struct MapPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @ObservedObject var browser: MapBrowser
    @AppStorage("detailsPanelShown") private var panelShown = true

    private var address: URL? {
        guard let url = URL(string: app.settings.mapURL.trimmingCharacters(in: .whitespaces)),
              let scheme = url.scheme, ["http", "https"].contains(scheme), url.host != nil else { return nil }
        return url
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button { browser.web.goBack() } label: { Image(systemName: "chevron.left") }
                    .disabled(!browser.canGoBack)
                    .accessibilityLabel("Back")
                Button { open() } label: { Image(systemName: "house") }
                    .accessibilityLabel("Back to the map")
                Button { browser.web.reload() } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("Reload")
                if browser.loading { ProgressView().controlSize(.small) }
                Spacer()
                if case .signedIn = account.state {
                    Label("Signed in", systemImage: "person.crop.circle.badge.checkmark").foregroundStyle(.secondary)
                } else {
                    Button("Sign In") { app.pane = .grid }
                }
                Button("Open in Browser") {
                    if let url = browser.current ?? address { NSWorkspace.shared.open(url) }
                }
                .disabled(address == nil)
                DetailsPanelButton(shown: $panelShown)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            Divider()
            if let target = browser.assetLocation {
                HStack {
                    Label(target.address, systemImage: "mappin").textSelection(.enabled)
                    Text(target.room.isEmpty ? "No room supplied." : "Entry requires Grid access and a listed room.")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Dismiss") { browser.assetLocation = nil }
                }.padding(10)
            }
            if address == nil {
                Notice(symbol: "globe", title: "No map address",
                       message: "Set the Portal's map address under Settings, for example \(AppSettings.defaultMapURL).")
            } else if let problem = browser.problem {
                VStack(spacing: 14) {
                    Notice(symbol: "wifi.exclamationmark", title: "The map could not be opened", message: problem)
                        .frame(maxHeight: 220)
                    Button("Try Again") { open() }.buttonStyle(.borderedProminent)
                    Spacer()
                }
            } else {
                // Pinned to the space left: the panel's scroll view must not grow the row past the window, or the
                // whole screen (this bar included) slides up under the title bar.
                HStack(spacing: 0) {
                    WebView(web: browser.web)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay(alignment: browser.avatarRoom == RoomPilotSnapshot.room ? .bottomLeading : .topLeading) {
                            if MapBridge.isGuide(browser.current), let room = browser.avatarRoom {
                                PulseSocial(place: room, onRoomMap: true)
                                    .padding(12)
                                    .frame(width: 264, alignment: .leading)
                                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                                    .padding(.leading, 16)
                                    .padding(.top, room == RoomPilotSnapshot.room ? 0 : 88)
                                    .padding(.bottom, room == RoomPilotSnapshot.room ? 64 : 0)
                            }
                        }
                    if panelShown {
                        Divider()
                        MapPanel(browser: browser)
                            .frame(maxHeight: .infinity)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task {
            // Sign in again first if the stored session ran out, so the page opens signed in.
            await app.restoreAccount()
            if !browser.started { open() }
        }
        .onChange(of: account.state) { old, new in
            // Signing in or out changes what the Portal shows.
            if old != new, new != .signingIn, browser.started { browser.web.reload() }
        }
        .onDisappear { browser.assetLocation = nil }
        .onChange(of: app.settings.mapURL) { _, _ in open() }
    }

    private func open() {
        if let address { browser.open(MapBridge.appURL(address)) }
    }
}

/// One web view and what it is doing.
@MainActor
final class MapBrowser: NSObject, ObservableObject, WKNavigationDelegate {
    let web: WKWebView
    /// What the map page's panel shows, as the page sent it (MapBridge); nil on any other page.
    @Published var panel: JSON?
    @Published var assetLocation: AssetLocation?
    @Published private(set) var guideRoom: String?

    var avatarRoom: String? {
        if let guideRoom { return guideRoom }
        guard let panel, panel["passed"] == .bool(true), panel["grid"].text.lowercased() == "genesis" else { return nil }
        let inside = panel["inside"].text
        return panel["rooms"].items.contains { $0["id"] == .string(inside) } ? inside : nil
    }
    @Published var loading = false
    @Published var canGoBack = false
    @Published var current: URL?
    @Published var problem: String?
    /// Something has been asked for, so the pane need not open the map itself.
    private(set) var started = false
    /// The site the app opened; only its pages may send the panel (MapBridge.accepts).
    private(set) var site: String?

    /// The Portal knows this app by its user agent and shows a page as content only (D-EMBED-01).
    static let userAgentName = "NousMac"

    override init() {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = Self.userAgentName
        let relay = MessageRelay()
        config.userContentController.add(relay, name: MapBridge.handler)
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        relay.browser = self
        web.navigationDelegate = self
    }

    fileprivate func received(_ body: Any, on page: URL) {
        guard let state = MapBridge.state(body) else { return }
        if MapBridge.isGuide(page) {
            guideRoom = MapBridge.guideRoom(state)
        } else {
            panel = state
            if let command = assetLocation?.roomCommand(state) {
                assetLocation = nil
                web.evaluateJavaScript(command.script)
            }
        }
    }

    func showFloorAvatars(_ markers: [RoomFloorAvatar], in room: String) {
        guard MapBridge.acceptsFloorAvatars(page: web.url, room: room),
              markers.isEmpty || (!loading && guideRoom == room) else { return }
        web.callAsyncJavaScript(
            """
            if (window.location.origin === "https://noesiis.com" &&
                ["/grids/map", "/grids/map.html"].includes(window.location.pathname)) {
              window.NoesisRoomView?.setPresence(room, markers);
            }
            """,
            arguments: ["room": room, "markers": markers.map(\.object)],
            in: nil, in: .page, completionHandler: nil
        )
    }

    func open(_ url: URL, asset: AssetLocation? = nil) {
        assetLocation = asset
        started = true
        site = url.host
        problem = nil
        web.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true
        panel = nil // the next page sends its own, if it is the map
        guideRoom = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        (loading, canGoBack, current) = (false, webView.canGoBack, webView.url)
    }

    /// A page of the same site as `address`.
    static func page(_ path: String, on address: URL) -> URL {
        var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) ?? URLComponents()
        (parts.path, parts.query, parts.fragment) = (path, nil, nil)
        return parts.url ?? address
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        loading = false
        // A navigation replaced by a newer one is not a failure.
        if (error as NSError).code != NSURLErrorCancelled { problem = error.localizedDescription }
    }
}

/// The page's messages, passed on without the web view keeping the browser alive (WKUserContentController holds its
/// handlers strongly).
private final class MessageRelay: NSObject, WKScriptMessageHandler {
    weak var browser: MapBrowser?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the map page's own frame, on the site the map was opened from, may speak to the app.
        guard message.frameInfo.isMainFrame, let page = message.webView?.url, let browser else { return }
        let body = message.body
        Task { @MainActor in
            if MapBridge.accepts(page: page, site: browser.site) { browser.received(body, on: page) }
        }
    }
}

struct WebView: NSViewRepresentable {
    let web: WKWebView

    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
