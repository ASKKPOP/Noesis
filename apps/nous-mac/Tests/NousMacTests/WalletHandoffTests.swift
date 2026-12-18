import XCTest
@testable import NousMac

/// Connect Wallet: the app asks the Grid for a hand-off, opens the Portal's sign-in page in the
/// browser with it, and takes the session the Grid hands back once the person signed in there.
@MainActor
final class WalletHandoffTests: XCTestCase {
    private let grid = URL(string: "https://grid.test")!
    private let portal = URL(string: "https://portal.test/map?x=1#here")!
    private let id = String(repeating: "A", count: 42) + "_"
    private let address = "0xabc0000000000000000000000000000000000def"
    private var installed: [HTTPCookie] = []
    private var removed: [String] = []
    private var opened: [URL] = []

    private func account() -> GridAccount {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubGrid.self]
        return GridAccount(session: URLSession(configuration: config), service: "com.noesiis.nous.tests.wallet",
                           install: { self.installed.append($0) }, remove: { self.removed.append($0) })
    }

    private func connect(_ account: GridAccount, timeout: Duration = .seconds(5)) async {
        await account.connectWallet(grid: grid, portal: portal, open: { self.opened.append($0) },
                                    every: .milliseconds(5), timeout: timeout)
    }

    private static func json(_ status: Int, _ text: String) -> (Int, [String: String], Data) {
        (status, ["Content-Type": "application/json"], Data(text.utf8))
    }

    /// The Grid: `start` answers the hand-off; each GET answers the next of `polls` (the last repeats).
    private func serve(start: (Int, [String: String], Data)? = nil, polls: [(Int, [String: String], Data)]) {
        let started = start ?? Self.json(201, #"{"handoff":"\#(id)","expires_in_s":300}"#)
        var left = polls
        StubGrid.answer = { request in
            if request.httpMethod == "POST" { return started }
            return left.count > 1 ? left.removeFirst() : left[0]
        }
    }

    private var pending: (Int, [String: String], Data) { Self.json(200, #"{"status":"pending"}"#) }
    private var ready: (Int, [String: String], Data) {
        Self.json(200, #"{"status":"ready","token":"tokW","did":"did:noesis:human:0xabc","eth_address":"\#(address)","email":null}"#)
    }

    override func setUp() async throws {
        StubGrid.requests = []
    }

    func testTheBrowserSignInComesBackAsTheAppsSession() async {
        serve(polls: [pending, ready])
        let account = account()
        await connect(account)

        XCTAssertEqual(opened.map(\.absoluteString), ["https://portal.test/portal/auth?handoff=\(id)&next=%2Fportal%2Fwallet"])
        XCTAssertEqual(installed.map(\.name), ["noesis_portal_token"])
        XCTAssertEqual(installed.first?.value, "tokW")
        XCTAssertEqual(installed.first?.domain, "grid.test")
        XCTAssertEqual(installed.first?.isSecure, true)
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:0xabc"))
        XCTAssertEqual(account.wallet, address)
        XCTAssertEqual(account.handoff, .idle)
        XCTAssertEqual(StubGrid.requests.first?.httpMethod, "POST")
        XCTAssertEqual(StubGrid.requests.first?.url?.path, "/api/v1/portal/auth/handoff/start")
        let polled = StubGrid.requests.dropFirst()
        XCTAssertEqual(polled.count, 2)
        XCTAssertEqual(Set(polled.map { $0.url?.path }), ["/api/v1/portal/auth/handoff/\(id)"])
    }

    func testAnEmailSignInInTheBrowserHasNoWallet() async {
        serve(polls: [Self.json(200, #"{"status":"ready","token":"tokE","did":"did:noesis:human:e","eth_address":"","email":"e@x.test"}"#)])
        let account = account()
        await connect(account)
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:e"))
        XCTAssertNil(account.wallet)
        XCTAssertTrue(account.signedInWithoutWallet, "the footer says the sign-in arrived without a wallet")
        XCTAssertEqual(account.handoff, .idle)
        StubGrid.answer = { _ in Self.json(200, #"{"ok":true}"#) }
        await account.signOut(email: "", grid: grid)
        XCTAssertFalse(account.signedInWithoutWallet, "sign-out forgets the hand-off")
    }

    func testAHandoffThatRanOutSaysSoAndKeepsNothing() async {
        serve(polls: [pending, Self.json(404, #"{"error":"handoff_unknown"}"#)])
        let account = account()
        await connect(account)
        XCTAssertEqual(account.handoff, .failed("The sign-in in the browser ran out. Try again."))
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertNil(account.wallet)
        XCTAssertTrue(installed.isEmpty)
    }

    func testAGridWithoutHandoffsOpensTheWalletPageInstead() async {
        let fastify = Self.json(404, #"{"message":"Route POST:/api/v1/portal/auth/handoff/start not found","error":"Not Found","statusCode":404}"#)
        let said = GridAccount.Handoff.failed("This Grid does not hand a sign-in to the app yet; the wallet page was opened in your browser instead.")

        // Such a Grid has neither route: the very first request says so.
        serve(start: fastify, polls: [pending])
        let first = account()
        await connect(first)
        XCTAssertEqual(opened.map(\.absoluteString), ["https://portal.test/portal/wallet"])
        XCTAssertEqual(first.handoff, said)
        XCTAssertEqual(StubGrid.requests.count, 1)

        // And should only the poll be missing, the same.
        opened = []
        serve(polls: [Self.json(404, #"{"message":"Route GET:/api/v1/portal/auth/handoff/x not found","error":"Not Found","statusCode":404}"#)])
        let second = account()
        await connect(second)
        XCTAssertEqual(opened.last?.absoluteString, "https://portal.test/portal/wallet")
        XCTAssertEqual(second.handoff, said)
        XCTAssertEqual(second.state, .signedOut)
        XCTAssertTrue(installed.isEmpty)
    }

    func testNoSignInBeforeTheTimeoutEndsTheWait() async {
        serve(polls: [pending])
        let account = account()
        await connect(account, timeout: .milliseconds(30))
        XCTAssertEqual(account.handoff, .failed("No sign-in arrived from the browser in five minutes."))
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertTrue(installed.isEmpty)
    }

    func testAGridErrorEndsTheWaitWithItsReason() async {
        serve(polls: [pending, Self.json(503, #"{"error":"unavailable"}"#)])
        let account = account()
        await connect(account)
        XCTAssertEqual(account.handoff, .failed("The Grid's account service is not available right now."))
    }

    func testCancelStopsWaiting() async {
        serve(polls: [pending])
        let account = account()
        let waiting = Task { await connect(account, timeout: .seconds(30)) }
        while true {
            if case .waiting(let waitingID, _) = account.handoff { XCTAssertEqual(waitingID, id); break }
            await Task.yield()
        }
        account.cancelConnectWallet()
        XCTAssertEqual(account.handoff, .idle)
        await waiting.value
        // A request already in flight at the cancel may still reach the Grid; none follows it
        // (a live poll every 5 ms would ask about ten more times in 50 ms).
        try? await Task.sleep(for: .milliseconds(20))
        let asked = StubGrid.requests.count
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(StubGrid.requests.count, asked, "no request after cancel")
        XCTAssertEqual(account.handoff, .idle)
        XCTAssertEqual(account.state, .signedOut)
    }

    func testSignOutForgetsTheWalletAndTheHandoff() async {
        serve(polls: [ready])
        let account = account()
        await connect(account)
        XCTAssertEqual(account.wallet, address)
        XCTAssertFalse(account.signedInWithoutWallet)
        StubGrid.answer = { _ in Self.json(200, #"{"ok":true}"#) }
        await account.signOut(email: "", grid: grid)
        XCTAssertNil(account.wallet)
        XCTAssertEqual(account.handoff, .idle)
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertEqual(removed, ["noesis_portal_token"])

        // A failed hand-off is forgotten too.
        serve(polls: [Self.json(404, #"{"error":"handoff_unknown"}"#)])
        await connect(account)
        XCTAssertNotEqual(account.handoff, .idle)
        StubGrid.answer = { _ in Self.json(200, #"{"ok":true}"#) }
        await account.signOut(email: "", grid: grid)
        XCTAssertEqual(account.handoff, .idle)
    }

    func testTheFooterShortensAnAddress() {
        XCTAssertEqual(WalletConnection.short("0x1234567890abcdef1234567890abcdef12345678"), "0x1234…5678")
        XCTAssertEqual(WalletConnection.short("0x12"), "0x12")
    }

    /// For generated Portal addresses (HelpMenuTests' seeded generator; NOUS_TEST_SEED fixes it):
    /// the sign-in page keeps the Portal's scheme, host and port, and carries exactly the hand-off
    /// and the page to go on to.
    func testTheSignInPageIsOnThePortalWithOnlyTheHandoff() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("wallet hand-off page seed=\(seed) cases=\(HelpMenuTests.cases)")
        var g = HelpMenuTests.Gen(state: seed)
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        for _ in 0..<HelpMenuTests.cases {
            let portal = HelpMenuTests.randomPortal(&g)
            let handoff = String((0..<43).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &g)] })
            let page = GridAccount.handoffPage(handoff, on: portal)
            XCTAssertEqual(page.scheme, portal.scheme, "\(portal)")
            XCTAssertEqual(page.host, portal.host, "\(portal)")
            XCTAssertEqual(page.port, portal.port, "\(portal)")
            XCTAssertEqual(page.path, "/portal/auth", "\(portal)")
            XCTAssertNil(page.fragment, "\(portal)")
            let items = URLComponents(url: page, resolvingAgainstBaseURL: false)?.queryItems
            XCTAssertEqual(items, [URLQueryItem(name: "handoff", value: handoff), URLQueryItem(name: "next", value: "/portal/wallet")], "\(portal)")
            XCTAssertEqual(page.query, "handoff=\(handoff)&next=%2Fportal%2Fwallet", "\(portal)")
        }
    }
}
