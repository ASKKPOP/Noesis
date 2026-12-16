import JavaScriptCore
import XCTest
@testable import NousMac

/// The map's panel in the app (P-APPMAP-03). Generated inputs: MAPB_SEED / MAPB_RUNS repeat a run; the seed is printed.
final class MapBridgeTests: XCTestCase {
    typealias Gen = NousHomeTests.Gen
    let seed = UInt64(ProcessInfo.processInfo.environment["MAPB_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["MAPB_RUNS"] ?? "") ?? 1500

    func testGuideRoomAcceptsOnlyValidRoomIDs() throws {
        var gen = Gen(state: seed)
        for i in 0..<runs {
            let room = "B-\(i)-d\(gen.int(4) + 1)"
            let candidate = gen.int(2) == 0 ? room : room + "/"
            let encoded = try JSONSerialization.data(withJSONObject: ["v": 1, "guideRoom": candidate])
            let state = try XCTUnwrap(MapBridge.state(String(decoding: encoded, as: UTF8.self)))
            XCTAssertEqual(MapBridge.guideRoom(state), candidate == room ? room : nil)
        }
        let closed = try XCTUnwrap(MapBridge.state(#"{"v":1,"guideRoom":null}"#))
        XCTAssertNil(MapBridge.guideRoom(closed))
    }

    /// Text that tries to break out of a script: quotes, backslashes, a closing call, line separators, emoji.
    private func nasty(_ g: inout Gen) -> String {
        let parts = ["\"", "'", "\\", ")", "});alert(1);(", "</script>", "\u{2028}", "\u{2029}", "\n", "${x}", "`", "한글", "🙂", "a", "A-01-d1", " ", "\0"]
        return (0..<g.int(8)).map { _ in g.pick(parts) }.joined()
    }

    private func command(_ g: inout Gen) -> MapBridge.Command {
        switch g.int(6) {
        case 0: return .camera(nasty(&g))
        case 1: return .grid(nasty(&g))
        case 2: return .labels
        case 3: return .enter(g.int(3) == 0 ? nil : nasty(&g))
        case 4: return .show
        default: return .search(nasty(&g))
        }
    }

    // P-APPMAP-03: a command reaches the page as exactly that command, as data — run in a JavaScript engine against a
    // stub page, whatever its text holds; with no bridge on the page, nothing happens and nothing throws.
    func testCommandsArriveAsData() throws {
        print("[P-APPMAP-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let js = try XCTUnwrap(JSContext())
        var thrown: String?
        js.exceptionHandler = { _, e in thrown = e?.toString() }
        js.evaluateScript("var got = null, hits = 0; var window = { __nousMap: { command: function (c) { hits++; got = JSON.stringify(c); } } };")
        for _ in 0..<runs {
            let c = command(&g)
            thrown = nil
            js.evaluateScript("got = null; hits = 0;")
            js.evaluateScript(c.script)
            XCTAssertNil(thrown, c.script)
            XCTAssertEqual(js.evaluateScript("hits").toInt32(), 1, c.script)
            let got = try XCTUnwrap(js.evaluateScript("got").toString())
            let back = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(got.utf8)) as? NSDictionary)
            XCTAssertEqual(back, c.object as NSDictionary, c.script)
        }
        js.evaluateScript("window = {};")
        js.evaluateScript(MapBridge.Command.search("x\");boom()//").script)
        XCTAssertNil(thrown, "no bridge on the page: nothing happens")
    }

    // P-APPMAP-03: the map address gets app=1 exactly once; every other query item, the path and the fragment stay.
    func testAppURL() throws {
        var g = Gen(state: seed &+ 1)
        for _ in 0..<runs {
            var parts = URLComponents()
            parts.scheme = "https"
            parts.host = g.pick(["noesiis.com", "example.org"])
            parts.path = g.pick(["/worldmap/orbital", "/map", "/", ""])
            let items = (0..<g.int(4)).map { _ in URLQueryItem(name: g.pick(["app", "grid", "x", "embed"]), value: g.pick(["1", "0", "genesis", "a b", "&="])) }
            parts.queryItems = items.isEmpty ? nil : items
            if g.int(3) == 0 { parts.fragment = "top" }
            let url = try XCTUnwrap(parts.url)
            let out = try XCTUnwrap(URLComponents(url: MapBridge.appURL(url), resolvingAgainstBaseURL: false))
            let q = out.queryItems ?? []
            XCTAssertEqual(q.filter { $0.name == "app" }, [URLQueryItem(name: "app", value: "1")], url.absoluteString)
            XCTAssertEqual(q.filter { $0.name != "app" }, items.filter { $0.name != "app" }, url.absoluteString)
            XCTAssertEqual(out.host, parts.host)
            XCTAssertEqual(out.path, parts.path)
            XCTAssertEqual(out.fragment, parts.fragment)
        }
    }

    // P-APPMAP-03: the guide map opens on the same site as the map (scheme, host, port), at /grids/map for the Grid,
    // whatever the map's own path, query or fragment; only that path counts as the guide map.
    func testGuideMap() throws {
        var g = Gen(state: seed &+ 4)
        for _ in 0..<runs {
            var parts = URLComponents()
            parts.scheme = g.pick(["https", "http"])
            parts.host = g.pick(["noesiis.com", "localhost", "example.org"])
            if g.int(3) == 0 { parts.port = g.pick([8080, 3000]) }
            parts.path = g.pick(["/worldmap/orbital", "/grids/map", "/", "/portal/auth"])
            if g.int(2) == 0 { parts.queryItems = [URLQueryItem(name: g.pick(["app", "x"]), value: "1")] }
            if g.int(3) == 0 { parts.fragment = "f" }
            let base = try XCTUnwrap(parts.url)
            let grid = g.pick(["genesis", "moon"])
            let out = try XCTUnwrap(URLComponents(url: MapBridge.guideURL(on: base, grid: grid), resolvingAgainstBaseURL: false))
            XCTAssertEqual(out.scheme, parts.scheme)
            XCTAssertEqual(out.host, parts.host)
            XCTAssertEqual(out.port, parts.port)
            XCTAssertEqual(out.path, "/grids/map")
            XCTAssertEqual(out.queryItems, [URLQueryItem(name: "grid", value: grid)])
            XCTAssertNil(out.fragment)
            XCTAssertTrue(MapBridge.isGuide(out.url))
            XCTAssertEqual(MapBridge.isGuide(base), parts.path == "/grids/map")
        }
        XCTAssertFalse(MapBridge.isGuide(nil))
        XCTAssertFalse(MapBridge.isGuide(URL(string: "https://noesiis.com/grids/map/x")))
        XCTAssertTrue(MapBridge.isGuide(URL(string: "https://noesiis.com/grids/map.html")))
    }

    // P-APPMAP-03: only the site the app opened, over https (http only on this Mac), may send the panel; a message
    // that is not the map's state (wrong shape, wrong version, not text) is dropped and never crashes.
    func testOnlyTheMapSiteSpeaks() throws {
        var g = Gen(state: seed &+ 2)
        let hosts = ["noesiis.com", "NOESIIS.com", "evil.io", "noesiis.com.evil.io", "localhost", "127.0.0.1"]
        for _ in 0..<runs {
            let scheme = g.pick(["https", "http", "file", "javascript"]), host = g.pick(hosts), site = g.pick(hosts + [""])
            guard let page = URL(string: "\(scheme)://\(host)/worldmap/orbital") else { continue }
            let ok = MapBridge.accepts(page: page, site: site.isEmpty ? nil : site)
            let want = !site.isEmpty && host.lowercased() == site.lowercased()
                && (scheme == "https" || (scheme == "http" && ["localhost", "127.0.0.1"].contains(host)))
            XCTAssertEqual(ok, want, "\(page) on \(site)")
        }
        for body: Any in [1, NSNull(), "", "{", "[]", #"{"v":2,"grid":"genesis"}"#, #"{"grid":"genesis"}"#, ["v": 1]] {
            XCTAssertNil(MapBridge.state(body), "\(body)")
        }
        XCTAssertEqual(MapBridge.state(#"{"v":1,"grid":"genesis","rooms":[]}"#)?["grid"].text, "genesis")
    }
}
