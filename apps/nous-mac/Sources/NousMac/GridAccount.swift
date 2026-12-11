import AppKit
import Foundation
import Security
import WebKit

/// Passwords in the Mac's Keychain. Nothing here is ever written to the settings file or a log.
enum Keychain {
    static func save(_ password: String, account: String, service: String) -> Bool {
        delete(account: account, service: service)
        let item: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account,
            kSecValueData: Data(password.utf8),
        ]
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func read(account: String, service: String) -> String? {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account,
            kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne,
        ]
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(account: String, service: String) {
        let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account]
        SecItemDelete(query as CFDictionary)
    }
}

/// The human's account on a Grid's Portal. Sign in once here; the password is kept in the
/// Keychain and the app signs in again by itself whenever the Portal's session (24 hours)
/// has run out, so the Map and every Portal page open already signed in.
@MainActor
final class GridAccount: ObservableObject {
    enum State: Equatable {
        case signedOut
        case signingIn
        case signedIn(did: String)
        case failed(String)
    }

    /// The Portal's session cookie (COOKIE_NAME in grid/src/api/portal/auth.ts).
    nonisolated static let cookieName = "noesis_portal_token"
    /// Sign in again once a session is this old; the Portal ends it at 24 hours.
    static let renewAfter: TimeInterval = 20 * 60 * 60

    @Published private(set) var state = State.signedOut
    private var signedInAt: Date?
    private var signingOut = false
    /// The session, kept to sign this app's own requests to the Grid.
    private var sessionCookie: HTTPCookie?
    @Published private var signedInSession: MyNousService.Session?

    func activeSession(for grid: URL?) -> MyNousService.Session? {
        guard case .signedIn = state, let signedInSession, signedInSession.grid == grid else { return nil }
        return signedInSession
    }

    private let session: URLSession
    private let service: String
    private let install: (HTTPCookie) async -> Void
    private let remove: (String) async -> Void

    /// The defaults are the real ones; tests pass their own.
    init(session: URLSession = URLSession(configuration: .ephemeral),
         service: String = "com.noesiis.nous.grid-account",
         install: ((HTTPCookie) async -> Void)? = nil,
         remove: ((String) async -> Void)? = nil) {
        self.session = session
        self.service = service
        let store = { WKWebsiteDataStore.default().httpCookieStore }
        self.install = install ?? { await store().setCookie($0) }
        self.remove = remove ?? { name in
            for cookie in await store().allCookies() where cookie.name == name { await store().deleteCookie(cookie) }
        }
    }

    /// Sign in with an email and password. On success the password goes to the Keychain
    /// and the session cookie to the app's web view. Returns whether it worked.
    @discardableResult
    func signIn(email: String, password: String, grid: URL) async -> Bool {
        state = .signingIn
        var request = URLRequest(url: grid.appendingPathComponent("api/v1/portal/auth/email/signin"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["email": email, "password": password])
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return fail("The Grid gave no answer.") }
            guard http.statusCode == 200 else { return fail(Self.reason(http.statusCode)) }
            let fields = http.allHeaderFields.reduce(into: [String: String]()) { $0["\($1.key)"] = "\($1.value)" }
            guard let cookie = HTTPCookie.cookies(withResponseHeaderFields: fields, for: grid).first(where: { $0.name == Self.cookieName }),
                  let did = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["did"] as? String else {
                return fail("The Grid's answer could not be read.")
            }
            guard Keychain.save(password, account: Self.key(email, grid), service: service) else {
                return fail("The password could not be saved in the Keychain.")
            }
            await install(cookie)
            sessionCookie = cookie
            signedInAt = Date()
            signedInSession = MyNousService.Session(did: did, grid: grid)
            state = .signedIn(did: did)
            return true
        } catch {
            return fail(error.localizedDescription)
        }
    }

    /// Sign in again by itself when there is no session, or it is about to run out: with the
    /// stored password, else with the Google refresh token kept from a Google sign-in.
    func restore(email: String, grid: URL) async {
        guard !signingOut else { return }
        if case .signingIn = state { return }
        if activeSession(for: grid) != nil, let signedInAt, Date().timeIntervalSince(signedInAt) < Self.renewAfter { return }
        guard !email.isEmpty else { return }
        if let password = Keychain.read(account: Self.key(email, grid), service: service) {
            await signIn(email: email, password: password, grid: grid)
        } else if let kept = keptGoogle(email, grid) {
            await googleRefresh(kept, email: email, grid: grid)
        }
    }

    // MARK: - Sign in with Google (GoogleSignIn.swift)

    /// Shows Google's sign-in page for an attempt and returns the redirect it ended on (nil =
    /// closed). The real one is an ASWebAuthenticationSession; tests pass their own.
    typealias Authorize = @MainActor (GoogleAttempt) async -> URL?

    private var googleFlow = GoogleFlow()

    /// Sign in with Google. On success the account's email is returned (from Google's token), the
    /// refresh token goes to the Keychain so the app can sign in again by itself, and the session
    /// cookie to the app's web view, exactly as email sign-in does.
    @discardableResult
    func signInWithGoogle(grid: URL, clientID: String?, replacing previous: String = "", authorize: Authorize) async -> String? {
        guard let clientID else { return failGoogle("Google sign-in is not set up in this copy of the app (it has no Google client ID).") }
        var rng = SystemRandomNumberGenerator()
        guard let attempt = GoogleAttempt.make(clientID: clientID, using: &rng) else {
            return failGoogle("The app's Google client ID is not a native client's.")
        }
        state = .signingIn
        googleFlow.start(attempt)
        let redirect = await authorize(attempt)
        switch googleFlow.callback(redirect, for: attempt) {
        case .code(let code):
            guard let (data, response) = try? await session.data(for: attempt.tokenRequest(code: code)),
                  let http = response as? HTTPURLResponse else { return failGoogle("Google could not be reached.") }
            let tokens: GoogleOAuth.Tokens
            switch googleFlow.tokenAnswer(status: http.statusCode, body: data, nowSec: Date().timeIntervalSince1970, for: attempt) {
            case .ok(let t): tokens = t
            case .refused(let why): return failGoogle(why)
            }
            guard await postToGrid(tokens.idToken, grid: grid, attempt: attempt) != nil else { return nil }
            // The Grid drops a password set without proof of the email (P-GOOGLE-05); so does the app.
            // A different account signed in before is forgotten too: one account per Grid in the app.
            for old in Set([tokens.email, previous]) where !old.isEmpty {
                Keychain.delete(account: Self.key(old, grid), service: service)
                if old != tokens.email { Keychain.delete(account: Self.googleKey(old, grid), service: service) }
            }
            if let refresh = tokens.refreshToken {
                _ = Keychain.save(Self.keep(clientID, refresh), account: Self.googleKey(tokens.email, grid), service: service)
            }
            return tokens.email
        case .cancelled:
            state = .signedOut
            return nil
        case .denied(let why):
            return failGoogle(why == "access_denied" ? "Google sign-in was not allowed." : "Google refused the sign-in (\(why)).")
        case .wrongState, .malformed:
            return failGoogle("Google's answer did not belong to this sign-in.")
        }
    }

    /// Hand Google's ID token to the Grid; on success install its session. Returns the DID.
    private func postToGrid(_ idToken: String, grid: URL, attempt: GoogleAttempt?) async -> String? {
        var request = URLRequest(url: grid.appendingPathComponent(GoogleOAuth.gridPath))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["id_token": idToken])
        guard let (data, response) = try? await session.data(for: request), let http = response as? HTTPURLResponse else {
            return failGoogle("The Grid gave no answer.")
        }
        let headers = http.allHeaderFields.reduce(into: [String: String]()) { $0["\($1.key)"] = "\($1.value)" }
        let verdict = attempt.map { googleFlow.gridAnswer(status: http.statusCode, headers: headers, body: data, grid: grid, for: $0) }
            ?? GoogleOAuth.judgeGridAnswer(status: http.statusCode, headers: headers, body: data, grid: grid)
        switch verdict {
        case .signedIn(let did, let cookie):
            await install(cookie)
            sessionCookie = cookie
            signedInAt = Date()
            signedInSession = MyNousService.Session(did: did, grid: grid)
            state = .signedIn(did: did)
            return did
        case .refused(let why):
            return failGoogle(why)
        }
    }

    /// Sign in again with the refresh token Google gave at sign-in (no nonce: Google sends none).
    private func googleRefresh(_ kept: (clientID: String, refresh: String), email: String, grid: URL) async {
        state = .signingIn
        let request = GoogleOAuth.refreshRequest(clientID: kept.clientID, refreshToken: kept.refresh)
        guard let (data, response) = try? await session.data(for: request), let http = response as? HTTPURLResponse else {
            _ = failGoogle("Google could not be reached.")
            return
        }
        switch GoogleOAuth.judgeTokenAnswer(status: http.statusCode, body: data, clientID: kept.clientID, nonce: nil, nowSec: Date().timeIntervalSince1970) {
        case .ok(let tokens) where tokens.email == email.lowercased():
            _ = await postToGrid(tokens.idToken, grid: grid, attempt: nil)
        case .ok:
            _ = failGoogle("Google answered for a different account. Sign in again.")
        case .refused:
            // A revoked or expired refresh token: forget it; the person signs in again.
            if http.statusCode == 400 { Keychain.delete(account: Self.googleKey(email, grid), service: service) }
            _ = failGoogle("Google sign-in has run out. Sign in with Google again.")
        }
    }

    private func keptGoogle(_ email: String, _ grid: URL) -> (clientID: String, refresh: String)? {
        guard let text = Keychain.read(account: Self.googleKey(email, grid), service: service) else { return nil }
        let parts = text.split(separator: "\n", maxSplits: 1).map(String.init)
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    private static func keep(_ clientID: String, _ refresh: String) -> String { clientID + "\n" + refresh }
    private static func googleKey(_ email: String, _ grid: URL) -> String { "google:" + key(email, grid) }

    private func failGoogle(_ message: String) -> String? {
        state = .failed(message)
        return nil
    }

    // MARK: - Sign in from the browser (a wallet lives there, as a browser extension)

    /// Where a sign-in handed over from the browser stands. Success is `state == .signedIn`;
    /// the hand-off then goes back to `.idle`, as it does when cancelled.
    enum Handoff: Equatable {
        case idle
        case starting
        case waiting(id: String, since: Date)
        case failed(String)
    }

    @Published private(set) var handoff = Handoff.idle
    /// The account the browser last handed over, and the wallet the Portal named for it: nil when
    /// the sign-in there was by email or Google.
    @Published private var linked: (did: String, address: String?)?
    private var handoffTask: Task<Void, Never>?

    /// The account the browser handed over, while it is the signed-in one.
    private var handedOver: (did: String, address: String?)? {
        guard case .signedIn(let did) = state, let linked, linked.did == did else { return nil }
        return linked
    }

    /// The 0x address of the signed-in account, when a hand-off from the browser named one.
    var wallet: String? { handedOver?.address }

    /// The browser handed this sign-in over, but it was by email or Google, so no wallet is linked.
    var signedInWithoutWallet: Bool { handedOver.map { $0.address == nil } ?? false }

    /// The Portal's wallet page: where the browser goes on to once signed in, and what it
    /// opens instead on a Grid from before hand-offs.
    static let walletPage = "/portal/wallet"

    /// The Portal page the browser opens to sign in for a hand-off.
    static func handoffPage(_ id: String, on portal: URL) -> URL {
        var parts = URLComponents(url: MapBrowser.page("/portal/auth", on: portal), resolvingAgainstBaseURL: false) ?? URLComponents()
        parts.queryItems = [URLQueryItem(name: "handoff", value: id), URLQueryItem(name: "next", value: walletPage)]
        // URLComponents leaves "/" bare in a query value; the Portal reads it either way, but encode it.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "/", with: "%2F")
        return parts.url ?? portal
    }

    /// Sign in through the Portal in the Mac's browser (wallet or email) and take the session
    /// it hands back: ask the Grid for a hand-off, open the Portal's sign-in page with it, and
    /// ask the Grid every `every` until the sign-in arrives, runs out, or `timeout` passes.
    func connectWallet(grid: URL, portal: URL,
                       open: @escaping @MainActor (URL) -> Void = { _ = NSWorkspace.shared.open($0) },
                       every: Duration = .seconds(2), timeout: Duration = .seconds(300)) async {
        handoffTask?.cancel()
        let task = Task { await runHandoff(grid: grid, portal: portal, open: open, every: every, timeout: timeout) }
        handoffTask = task
        await task.value
        if handoffTask == task { handoffTask = nil }
    }

    /// Stop waiting for the browser.
    func cancelConnectWallet() {
        handoffTask?.cancel()
        handoffTask = nil
        handoff = .idle
    }

    /// What the Grid answered about a hand-off (grid/src/api/portal/auth.ts).
    private enum HandoffAnswer {
        case started(id: String)
        case pending
        case ready(token: String, did: String, wallet: String?)
        /// It ran out or was taken already.
        case expired
        /// A Grid from before hand-offs: Fastify's own 404.
        case unsupported
        case failed(String)
    }

    private func runHandoff(grid: URL, portal: URL, open: @MainActor (URL) -> Void,
                            every: Duration, timeout: Duration) async {
        handoff = .starting
        var start = URLRequest(url: grid.appendingPathComponent("api/v1/portal/auth/handoff/start"))
        start.httpMethod = "POST"
        start.setValue("application/json", forHTTPHeaderField: "Content-Type")
        start.httpBody = Data("{}".utf8)
        let id: String
        switch await ask(start) {
        case .started(let started): id = started
        case nil: return
        case let other?: return await finish(other, grid: grid, portal: portal, open: open)
        }
        open(Self.handoffPage(id, on: portal))
        handoff = .waiting(id: id, since: Date())
        let deadline = ContinuousClock.now + timeout
        let poll = URLRequest(url: grid.appendingPathComponent("api/v1/portal/auth/handoff/\(id)"))
        while true {
            guard let answer = await ask(poll) else { return }
            guard case .pending = answer else { return await finish(answer, grid: grid, portal: portal, open: open) }
            guard ContinuousClock.now < deadline else {
                handoff = .failed("No sign-in arrived from the browser in five minutes.")
                return
            }
            guard (try? await Task.sleep(for: every)) != nil else { return }
        }
    }

    /// One request about a hand-off and what it meant; nil once the hand-off was cancelled.
    private func ask(_ request: URLRequest) async -> HandoffAnswer? {
        do {
            let (data, response) = try await session.data(for: request)
            guard !Task.isCancelled else { return nil }
            guard let http = response as? HTTPURLResponse else { return .failed("The Grid gave no answer.") }
            return Self.judgeHandoff(status: http.statusCode, body: data)
        } catch {
            return Task.isCancelled ? nil : .failed(error.localizedDescription)
        }
    }

    private static func judgeHandoff(status: Int, body: Data) -> HandoffAnswer {
        let json = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
        switch (status, json["status"] as? String) {
        case (201, _):
            guard let id = json["handoff"] as? String, !id.isEmpty else { return .failed("The Grid's answer could not be read.") }
            return .started(id: id)
        case (200, "pending"):
            return .pending
        case (200, "ready"):
            guard let token = json["token"] as? String, !token.isEmpty, let did = json["did"] as? String else {
                return .failed("The Grid's answer could not be read.")
            }
            let wallet = (json["eth_address"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            return .ready(token: token, did: did, wallet: wallet)
        case (404, _):
            return json["error"] as? String == "handoff_unknown" ? .expired : .unsupported
        case (200, _):
            return .failed("The Grid's answer could not be read.")
        default:
            return .failed(reason(status))
        }
    }

    /// Settle a hand-off on an answer other than "started" or "pending".
    private func finish(_ answer: HandoffAnswer, grid: URL, portal: URL, open: @MainActor (URL) -> Void) async {
        switch answer {
        case .ready(let token, let did, let address):
            // The Grid hands a session over once, so it is kept even if the wait was cancelled meanwhile.
            guard await keep(token: token, did: did, wallet: address, grid: grid) else {
                handoff = .failed("The Grid's session could not be kept.")
                return
            }
            handoff = .idle
        case .expired:
            handoff = .failed("The sign-in in the browser ran out. Try again.")
        case .unsupported:
            open(MapBrowser.page(Self.walletPage, on: portal))
            handoff = .failed("This Grid does not hand a sign-in to the app yet; the wallet page was opened in your browser instead.")
        case .failed(let why):
            handoff = .failed(why)
        case .started, .pending:
            handoff = .failed("The Grid's answer could not be read.")
        }
    }

    /// Keep a session the Grid started for a sign-in made outside the app's own form (the browser's
    /// hand-off, or a wallet's signature): the cookie goes to the app's web views and signs its requests.
    private func keep(token: String, did: String, wallet: String?, grid: URL) async -> Bool {
        guard let host = grid.host, let cookie = HTTPCookie(properties: [
            .domain: host, .path: "/", .name: Self.cookieName, .value: token, .secure: "TRUE",
            .expires: Date().addingTimeInterval(24 * 60 * 60),
        ]) else { return false }
        await install(cookie)
        sessionCookie = cookie
        signedInAt = Date()
        signedInSession = MyNousService.Session(did: did, grid: grid)
        linked = (did, wallet)
        state = .signedIn(did: did)
        return true
    }

    // MARK: - Connect a wallet inside the app, by QR code (D-APP-18)

    /// Where the in-app wallet connection stands. Success is `state == .signedIn` with `wallet` set;
    /// the connection then goes back to `.idle`, as it does when cancelled.
    @Published private(set) var qr = WalletQR.State.idle
    private var qrTask: Task<Bool, Never>?

    /// Sign in with a wallet that is not on this Mac: show `link`'s offer as a QR code, wait for a wallet to
    /// take it, ask the Grid for a nonce, have the wallet sign the Grid's sign-in message, and send the
    /// signature to the Grid. A session is kept only when the Grid accepted that signature (P-WALLETQR-02).
    func connectWalletByQR(grid: URL, portal: URL, link: WalletLink, timeout: Duration = .seconds(300),
                           now: @escaping () -> Date = Date.init) async {
        guard !qr.busy else { return }
        cancelConnectWallet()
        qr = .preparing
        let flow = Task { await runQR(grid: grid, portal: portal, link: link, now: now) }
        qrTask = flow
        let watch = Task {
            try? await Task.sleep(for: timeout)
            if !Task.isCancelled { flow.cancel() }
        }
        let signedIn = await flow.value
        let ranOut = !watch.isCancelled && flow.isCancelled
        watch.cancel()
        // Only the run the panel is showing settles the panel: one that was cancelled leaves it alone.
        if qrTask == flow {
            qrTask = nil
            if signedIn { qr = .idle } else if qr.busy { qr = ranOut ? .failed("No wallet finished the sign-in in five minutes.") : .idle }
        }
        await link.close()
    }

    /// Take the QR code away and stop the connection.
    func cancelWalletQR() {
        qrTask?.cancel()
        qrTask = nil
        qr = .idle
    }

    /// One run; true when the Grid signed the wallet in. It writes the panel's state only while not cancelled.
    private func runQR(grid: URL, portal: URL, link: WalletLink, now: () -> Date) async -> Bool {
        func fail(_ why: String) -> Bool { if !Task.isCancelled { qr = .failed(why) }; return false }
        do {
            guard let site = SiweText.site(of: portal) else { return fail("The Portal's address could not be read.") }
            let uri = try await link.open()
            try Task.checkCancellation()
            qr = .scan(uri: uri)
            let account = try await link.account()
            try Task.checkCancellation()
            guard let address = EthAddress.checksum(account.address) else { return fail("The wallet's address could not be read.") }
            qr = .approve(address: address)

            let (nonceBody, nonceAnswer) = try await session.data(from: grid.appendingPathComponent("api/v1/portal/auth/nonce"))
            guard (nonceAnswer as? HTTPURLResponse)?.statusCode == 200,
                  let nonce = (try? JSONSerialization.jsonObject(with: nonceBody) as? [String: Any])?["nonce"] as? String,
                  nonce.utf8.count >= 8, nonce.utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 65 && $0 <= 90) || ($0 >= 97 && $0 <= 122) })
            else { return fail("The Grid gave no sign-in number.") }

            let message = SiweText(domain: site.domain, address: address, uri: site.uri, chainId: account.chainId,
                                   nonce: nonce, issuedAt: SiweText.stamp(now()))
            let signature = try await link.sign(message.text, by: account)
            try Task.checkCancellation()
            guard WalletQR.isSignature(signature) else { return fail("The wallet's answer was not a signature.") }
            qr = .checking

            var verify = URLRequest(url: grid.appendingPathComponent("api/v1/portal/auth/verify"))
            verify.httpMethod = "POST"
            verify.setValue("application/json", forHTTPHeaderField: "Content-Type")
            verify.httpBody = try JSONSerialization.data(withJSONObject: ["message": message.fields, "signature": signature])
            let (body, answer) = try await session.data(for: verify)
            guard let http = answer as? HTTPURLResponse else { return fail("The Grid could not be reached.") }
            let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
            guard http.statusCode == 200 else { return fail(WalletQR.refusal(status: http.statusCode, error: json["error"] as? String)) }
            let headers = http.allHeaderFields.reduce(into: [String: String]()) { $0["\($1.key)"] = "\($1.value)" }
            guard let token = HTTPCookie.cookies(withResponseHeaderFields: headers, for: grid).first(where: { $0.name == Self.cookieName })?.value,
                  let did = json["did"] as? String, !did.isEmpty,
                  // The Grid names the wallet it signed in; it must be the one that was asked to sign.
                  let named = json["eth_address"] as? String, named.lowercased() == address.lowercased()
            else { return fail("The Grid's answer could not be read.") }
            // The Grid started the session: it is kept even if the panel was closed meanwhile.
            guard await keep(token: token, did: did, wallet: address, grid: grid) else { return fail("The Grid's session could not be kept.") }
            return true
        } catch is CancellationError {
            return false
        } catch let error as WalletLinkError {
            return fail(error.reason)
        } catch {
            return fail("The Grid could not be reached.")
        }
    }

    /// Forget the stored password or Google token and end the session.
    func signOut(email: String, grid: URL) async {
        guard !signingOut else { return }
        signingOut = true
        defer { signingOut = false }
        cancelConnectWallet()
        cancelWalletQR()
        linked = nil
        signedInSession = nil
        Keychain.delete(account: Self.key(email, grid), service: service)
        if let kept = keptGoogle(email, grid) {
            _ = try? await session.data(for: GoogleOAuth.revokeRequest(token: kept.refresh))
            Keychain.delete(account: Self.googleKey(email, grid), service: service)
        }
        googleFlow.signOut()
        var request = URLRequest(url: grid.appendingPathComponent("api/v1/portal/auth/logout"))
        request.httpMethod = "POST"
        _ = try? await session.data(for: request)
        await remove(Self.cookieName)
        sessionCookie = nil
        signedInAt = nil
        state = .signedOut
    }

    /// What the Grid can email the account about its Local Nous (grid/src/api/portal/nous-alert.ts).
    enum Alert: String { case brainDown = "brain_down", localAIDown = "local_ai_down" }

    /// Ask the Grid to email this account that its Nous cannot stay running. The Grid
    /// writes the mail and sends it only to the account's own address. Returns nil when
    /// the mail went out (or one already did this hour), else why it did not.
    func emailAlert(_ alert: Alert, nous: String, email: String, grid: URL) async -> String? {
        await restore(email: email, grid: grid)
        guard case .signedIn = state, let sessionCookie else {
            return "No email was sent: sign in under Grid Access to get these alerts by email too."
        }
        var request = URLRequest(url: grid.appendingPathComponent("api/v1/portal/nous-alert"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("\(sessionCookie.name)=\(sessionCookie.value)", forHTTPHeaderField: "Cookie")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["kind": alert.rawValue, "nous": nous])
        guard let (_, response) = try? await session.data(for: request), let http = response as? HTTPURLResponse else {
            return "No email was sent: the Grid could not be reached."
        }
        switch http.statusCode {
        case 200, 429: return nil
        case 401: return "No email was sent: the Grid did not accept this sign-in."
        case 409: return "No email was sent: this account has no email address."
        case 503: return "No email was sent: the Grid has no mail service set up yet."
        default: return "No email was sent: the Grid answered with an error (\(http.statusCode))."
        }
    }

    /// One request to the Grid as the signed-in account: the status and the JSON object
    /// it answered with. Nil when there is no session or the Grid gave no answer.
    func call(_ method: String, _ path: String, body: [String: Any]? = nil,
              email: String, grid: URL) async -> (status: Int, json: [String: Any])? {
        await restore(email: email, grid: grid)
        guard let expected = activeSession(for: grid),
              let reply = await call(method, path, body: body, using: expected) else { return nil }
        let json = (try? JSONSerialization.jsonObject(with: reply.data) as? [String: Any]) ?? [:]
        return (reply.status, json)
    }

    /// P-MACMYNOUS-01/02. A request already scoped to a sign-in cannot adopt another session.
    func call(_ method: String, _ path: String, body: [String: Any]? = nil,
              using expected: MyNousService.Session) async -> MyNousService.Reply? {
        guard !Task.isCancelled, activeSession(for: expected.grid) == expected, let sessionCookie else { return nil }
        let base = expected.grid.absoluteString.hasSuffix("/") ? String(expected.grid.absoluteString.dropLast()) : expected.grid.absoluteString
        guard let url = URL(string: base + path) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("\(sessionCookie.name)=\(sessionCookie.value)", forHTTPHeaderField: "Cookie")
        if method != "GET" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body ?? [:])
        }
        guard let (data, response) = try? await session.data(for: request, delegate: NoRedirect()),
              let http = response as? HTTPURLResponse,
              !Task.isCancelled, activeSession(for: expected.grid) == expected else { return nil }
        return (http.statusCode, data)
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    /// One stored password per account per Grid.
    private static func key(_ email: String, _ grid: URL) -> String { "\(email)@\(grid.host ?? grid.absoluteString)" }

    private func fail(_ message: String) -> Bool {
        state = .failed(message)
        return false
    }

    private static func reason(_ status: Int) -> String {
        switch status {
        case 401: return "The email or password is not right."
        case 400: return "The Grid did not accept the request."
        case 503: return "The Grid's account service is not available right now."
        default: return "The Grid answered with an error (\(status))."
        }
    }
}
