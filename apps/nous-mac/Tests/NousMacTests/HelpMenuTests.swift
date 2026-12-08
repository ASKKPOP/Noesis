import XCTest
@testable import NousMac

/// P-HELP-01 on generated Portal addresses (a seeded generator; NOUS_TEST_SEED fixes it, the seed is
/// printed): every Help row of the sidebar opens its own page on the Portal the map address names —
/// same scheme and host, the row's path, nothing else — and Connect Wallet opens the Portal's wallet page.
final class HelpMenuTests: XCTestCase {
    struct Gen: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; return state }
    }
    static let cases = 2_000

    static func randomLabel(_ g: inout Gen) -> String {
        let a = Array("abcdefghijklmnopqrstuvwxyz0123456789")
        return String((0..<Int.random(in: 1...12, using: &g)).map { _ in a[Int.random(in: 0..<a.count, using: &g)] })
    }

    /// A Portal address as the owner may type it: any scheme of the two, a host, maybe a port,
    /// maybe a page with a query and fragment.
    static func randomPortal(_ g: inout Gen) -> URL {
        var s = Bool.random(using: &g) ? "https://" : "http://"
        s += randomLabel(&g) + "." + randomLabel(&g)
        if Bool.random(using: &g) { s += ":\(Int.random(in: 1...65535, using: &g))" }
        if Bool.random(using: &g) { s += "/" + randomLabel(&g) + "/" + randomLabel(&g) }
        if Bool.random(using: &g) { s += "?" + randomLabel(&g) + "=" + randomLabel(&g) }
        if Bool.random(using: &g) { s += "#" + randomLabel(&g) }
        return URL(string: s)!
    }

    @MainActor func testP_HELP_01_everyHelpRowOpensItsPageOnThePortal() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("P-HELP-01 seed=\(seed) cases=\(Self.cases)")
        var g = Gen(state: seed)
        let expected: [Pane: String] = [
            .helpCenter: "/portal/help", .guide: "/portal/help/guide", .faq: "/portal/help/faq",
            .glossary: "/portal/help/glossary", .support: "/portal/help/contact",
        ]
        XCTAssertEqual(Pane.help, [.helpCenter, .guide, .faq, .glossary, .support], "the five rows, in the menu's order")
        for pane in Pane.allCases {
            XCTAssertEqual(pane.portalPath, expected[pane], "\(pane): only a Help row has a Portal page")
        }
        for _ in 0..<Self.cases {
            let portal = Self.randomPortal(&g)
            for pane in Pane.help {
                let page = MapBrowser.page(pane.portalPath!, on: portal)
                XCTAssertEqual(page.scheme, portal.scheme, "\(pane) on \(portal)")
                XCTAssertEqual(page.host, portal.host, "\(pane) on \(portal)")
                XCTAssertEqual(page.port, portal.port, "\(pane) on \(portal)")
                XCTAssertEqual(page.path, pane.portalPath, "\(pane) on \(portal)")
                XCTAssertNil(page.query, "\(pane) on \(portal)")
                XCTAssertNil(page.fragment, "\(pane) on \(portal)")
            }
            let wallet = MapBrowser.page(GridAccount.walletPage, on: portal)
            XCTAssertEqual(wallet.host, portal.host, "wallet on \(portal)")
            XCTAssertEqual(wallet.path, "/portal/wallet", "wallet on \(portal)")
        }
    }
}
