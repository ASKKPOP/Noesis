import Foundation

/// The map inside the app (D-APP-11). The Portal's map page, opened with `app=1`, hides its own side panel and
/// sends this app what that panel shows (dashboard/src/components/worldmap/app-bridge.ts `appMapState`); the
/// app's panel sends back what the person pressed. Pure parts here; P-APPMAP-03.
enum MapBridge {
    /// The Grid Builder Crew's flat guide map of a Grid (`/grids/map`), on the same site as the map.
    static func guideURL(on base: URL, grid: String = "genesis") -> URL {
        var parts = URLComponents()
        parts.scheme = base.scheme
        parts.host = base.host
        parts.port = base.port
        parts.path = "/grids/map"
        parts.queryItems = [URLQueryItem(name: "grid", value: grid)]
        return parts.url ?? base
    }

    /// The page shown is the guide map.
    static func isGuide(_ url: URL?) -> Bool {
        guard let path = url?.path else { return false }
        return path == "/grids/map" || path == "/grids/map.html"
    }

    static func acceptsFloorAvatars(page: URL?, room: String) -> Bool {
        guard room == RoomPilotSnapshot.room, let page, isGuide(page) else { return false }
        return page.scheme == "https" && page.host == "noesiis.com" && (page.port == nil || page.port == 443)
    }

    /// The handler name the page posts to (`window.webkit.messageHandlers.nous`).
    static let handler = "nous"

    static func guideRoom(_ state: JSON) -> String? {
        guard case .string(let room) = state["guideRoom"], RoomSharing.valid(room) else { return nil }
        return room
    }

    /// The map address with `app=1` added (kept once; every other query item and the fragment unchanged).
    static func appURL(_ address: URL) -> URL {
        guard var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return address }
        var items = (parts.queryItems ?? []).filter { $0.name != "app" }
        items.append(URLQueryItem(name: "app", value: "1"))
        parts.queryItems = items
        return parts.url ?? address
    }

    /// What the panel can ask the page to do — the same buttons the page's own panel has.
    enum Command: Equatable {
        case camera(String)
        case grid(String)
        case labels
        case enter(String?)
        case show
        case search(String)

        var object: [String: Any] {
            switch self {
            case .camera(let k): return ["do": "camera", "key": k]
            case .grid(let g): return ["do": "grid", "id": g]
            case .labels: return ["do": "labels"]
            case .enter(let r): return ["do": "enter", "room": r.map { $0 as Any } ?? NSNull()]
            case .show: return ["do": "show"]
            case .search(let q): return ["do": "search", "q": q]
            }
        }

        /// The script that hands the command to the page: the command is a JSON literal, never spliced text, so no
        /// value can become code. Nothing happens on a page without the bridge.
        var script: String {
            let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
            return MapBridge.prefix + String(decoding: data, as: UTF8.self) + ")"
        }
    }

    static let prefix = "window.__nousMap&&window.__nousMap.command("

    /// Only an https page (http on this Mac for development) on the exact site the app opened may send the panel.
    static func accepts(page: URL, site: String?) -> Bool {
        guard let site, let host = page.host, host.lowercased() == site.lowercased() else { return false }
        return page.scheme == "https" || (page.scheme == "http" && ["localhost", "127.0.0.1"].contains(host))
    }

    /// The page's message: its state, or nil when it is not the map's (wrong shape or version).
    static func state(_ body: Any) -> JSON? {
        guard let text = body as? String, let data = text.data(using: .utf8),
              let json = try? JSONDecoder().decode(JSON.self, from: data), json["v"].text == "1" else { return nil }
        return json
    }
}
