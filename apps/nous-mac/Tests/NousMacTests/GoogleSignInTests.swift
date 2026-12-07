import CryptoKit
import XCTest
@testable import NousMac

/// "Sign in with Google" in the Mac app — P-MACGOOGLE-01…05 (verification/PROPERTIES.md) on
/// generated input. A seeded generator; NOUS_TEST_SEED replays a run, NOUS_TEST_RUNS sets the
/// case count (default 2,000 per property). The seed is printed.
final class GoogleSignInTests: XCTestCase {
    struct Gen: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state = state &+ 0x9E3779B97F4A7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
            z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
            return z ^ (z >> 31)
        }
    }

    static let seed: UInt64 = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    static let runs = Int(ProcessInfo.processInfo.environment["NOUS_TEST_RUNS"] ?? "") ?? 2_000
    static let client = "650947093542-mac0abc9.apps.googleusercontent.com"
    static let grid = URL(string: "https://api.noesiis.test")!

    override class func setUp() { print("[GoogleSignInTests] NOUS_TEST_SEED=\(seed) runs=\(runs)") }

    // MARK: generators

    static func pick<T>(_ g: inout Gen, _ xs: [T]) -> T { xs[Int.random(in: 0..<xs.count, using: &g)] }

    static func text(_ g: inout Gen, _ alphabet: String = "abcXYZ019-._~+/=&?:# éü한😀", max: Int = 20) -> String {
        let a = Array(alphabet)
        return String((0..<Int.random(in: 0...max, using: &g)).map { _ in a[Int.random(in: 0..<a.count, using: &g)] })
    }

    static func clientID(_ g: inout Gen) -> String {
        pick(&g, [
            client, "1-a.apps.googleusercontent.com", "650947093542-abc.apps.googleusercontent.com",
            "", "abc.apps.googleusercontent.com", "-x.apps.googleusercontent.com", "12-.apps.googleusercontent.com",
            "12-ABC.apps.googleusercontent.com", "12-a_b.apps.googleusercontent.com", "12-ab.apps.googleusercontent.co",
            "１２-ab.apps.googleusercontent.com", "12-ab-cd.apps.googleusercontent.com",
            text(&g) + ".apps.googleusercontent.com", text(&g),
        ])
    }

    static func attempt(_ g: inout Gen) -> GoogleAttempt { GoogleAttempt.make(clientID: client, using: &g)! }

    static func jwt(_ claims: [String: Any]) -> String {
        let head = GoogleOAuth.base64url(Data(#"{"alg":"RS256","typ":"JWT"}"#.utf8))
        let body = GoogleOAuth.base64url(try! JSONSerialization.data(withJSONObject: claims))
        return "\(head).\(body).c2ln"
    }

    // MARK: P-MACGOOGLE-01 — the request: PKCE S256, fresh state/nonce, our redirect, no secret

    func testP_MACGOOGLE_01_theAuthorizationRequest() throws {
        var g = Gen(state: Self.seed)
        var seen = Set<String>()
        for _ in 0..<Self.runs {
            let id = Self.clientID(&g)
            guard let a = GoogleAttempt.make(clientID: id, using: &g) else {
                XCTAssertFalse(GoogleOAuth.validClientID(id), "a native client ID always makes an attempt: \(id)")
                continue
            }
            XCTAssertTrue(GoogleOAuth.validClientID(id))
            XCTAssertTrue(GoogleOAuth.validVerifier(a.verifier))
            XCTAssertEqual(a.verifier.count, 43)
            for v in [a.state, a.nonce, a.verifier] { XCTAssertTrue(seen.insert(v).inserted, "every random value is new") }
            let c = try XCTUnwrap(URLComponents(url: a.authorizeURL, resolvingAgainstBaseURL: false))
            XCTAssertEqual(c.scheme, "https"); XCTAssertEqual(c.host, "accounts.google.com")
            let q = Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { _, _ in "DUP" })
            XCTAssertEqual(q["code_challenge_method"], "S256")
            let want = GoogleOAuth.base64url(Data(SHA256.hash(data: Data(a.verifier.utf8))))
            XCTAssertEqual(q["code_challenge"], want)
            XCTAssertEqual(q["code_challenge"]?.count, 43)
            XCTAssertEqual(q["state"], a.state); XCTAssertEqual(q["nonce"], a.nonce)
            XCTAssertEqual(q["client_id"], id); XCTAssertEqual(q["response_type"], "code")
            let scheme = "com.googleusercontent.apps." + id.dropLast(".apps.googleusercontent.com".count)
            XCTAssertEqual(q["redirect_uri"], scheme + ":/oauth2redirect")
            XCTAssertNil(q["code_verifier"], "the verifier never goes to the browser")
            XCTAssertFalse(a.authorizeURL.absoluteString.contains(a.verifier))
            let exchange = String(decoding: a.tokenRequest(code: Self.text(&g)).httpBody ?? Data(), as: UTF8.self)
            for leak in ["client_secret", "secret"] {
                XCTAssertFalse(a.authorizeURL.absoluteString.contains(leak)); XCTAssertFalse(exchange.contains(leak))
            }
            XCTAssertTrue(exchange.contains("code_verifier=\(a.verifier)"))
        }
        // The RFC 7636 appendix B example: the challenge is computed exactly.
        XCTAssertEqual(GoogleOAuth.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    // MARK: P-MACGOOGLE-02 — a redirect gives a code only with this attempt's state

    func testP_MACGOOGLE_02_theRedirect() {
        var g = Gen(state: Self.seed &+ 2)
        var codes = 0
        for _ in 0..<Self.runs {
            let a = Self.attempt(&g)
            let other = Self.attempt(&g)
            let scheme = Self.pick(&g, [GoogleOAuth.redirectScheme(a.clientID)!, GoogleOAuth.redirectScheme(a.clientID)!,
                                        GoogleOAuth.redirectScheme(a.clientID)!.uppercased(), "https", "com.googleusercontent.apps.1-x", "nous"])
            // Half the time start from Google's real answer (state + code), then add noise.
            var items: [URLQueryItem] = Bool.random(using: &g)
                ? [URLQueryItem(name: "state", value: a.state), URLQueryItem(name: "code", value: "4/0AX" + Self.text(&g, "abcXYZ0-_"))].shuffled(using: &g)
                : []
            for _ in 0..<Int.random(in: 0...(items.isEmpty ? 4 : 2), using: &g) where items.isEmpty || Int.random(in: 0..<3, using: &g) == 0 {
                let name = Self.pick(&g, ["state", "code", "error", "scope", "authuser", "STATE"])
                let value: String = switch name {
                case "state": Self.pick(&g, [a.state, a.state, other.state, "", a.state + "x", String(a.state.dropLast())])
                case "code": Self.pick(&g, ["4/0AX" + Self.text(&g, "abcXYZ0-_"), "", Self.text(&g)])
                case "error": Self.pick(&g, ["access_denied", "invalid_request", ""])
                default: Self.text(&g)
                }
                items.append(URLQueryItem(name: name, value: value))
            }
            var c = URLComponents(); c.scheme = scheme; c.path = "/oauth2redirect"; c.queryItems = items
            let url: URL? = Bool.random(using: &g) || items.isEmpty ? c.url : (Int.random(in: 0..<20, using: &g) == 0 ? nil : c.url)
            let v = GoogleOAuth.judgeCallback(url, attempt: a)
            let states = items.filter { $0.name == "state" }, codeItems = items.filter { $0.name == "code" }
            let ok = url != nil && scheme.lowercased() == GoogleOAuth.redirectScheme(a.clientID)!
                && states.count == 1 && states[0].value == a.state
                && !items.contains { $0.name == "error" }
                && codeItems.count == 1 && !(codeItems[0].value ?? "").isEmpty
            if case .code(let code) = v {
                codes += 1
                XCTAssertTrue(ok, "a code only for this attempt's redirect: \(String(describing: url))")
                XCTAssertEqual(code, codeItems.first?.value)
            } else {
                XCTAssertFalse(ok, "a correct redirect is never refused: \(String(describing: url)) → \(v)")
            }
            if url == nil { XCTAssertEqual(v, .cancelled) }
        }
        XCTAssertGreaterThan(codes, Self.runs / 50, "the generator reaches the accepted case")
    }

    // MARK: P-MACGOOGLE-03 — Google's answer: our client, this nonce, unexpired, verified

    func testP_MACGOOGLE_03_theTokenAnswer() throws {
        var g = Gen(state: Self.seed &+ 3)
        let now = 1_800_000_000.0
        var oks = 0
        for _ in 0..<Self.runs {
            let nonce: String? = Bool.random(using: &g) ? "n-" + Self.text(&g, "abc", max: 4) : nil
            var c: [String: Any] = [:]
            // Half the time start from Google's real answer and break at most one part of it (part
            // `broken`, 0…7; 8…15 leaves it whole); else every part is drawn at random. Each part is
            // otherwise drawn from the same lists, so the oracle below still decides every case.
            let real = Bool.random(using: &g)
            let broken = real ? Int.random(in: 0..<16, using: &g) : -1
            func claim(_ i: Int, _ k: String, _ good: Any, _ any: Any) {
                if real {
                    if broken != i { c[k] = good } else if Bool.random(using: &g) { c[k] = any } // else the claim is missing
                } else if Int.random(in: 0..<8, using: &g) != 0 { c[k] = any }
            }
            claim(0, "iss", Self.pick(&g, ["https://accounts.google.com", "accounts.google.com"]),
                  Self.pick(&g, ["https://accounts.google.com", "accounts.google.com", "https://evil.example", "accounts.google.co", 7] as [Any]))
            claim(1, "aud", Self.pick(&g, [Self.client, [Self.client, "x"]] as [Any]),
                  Self.pick(&g, [Self.client, Self.client, "other", [Self.client, "x"], ["x"], 1, ""] as [Any]))
            claim(2, "nonce", nonce ?? "n-a", Self.pick(&g, [nonce ?? "n-a", "n-zz", "", 3] as [Any]))
            claim(3, "exp", now + 60, Self.pick(&g, [now + 60, now, now - 1, now + 1, "9999999999", true] as [Any]))
            claim(4, "email_verified", true, Self.pick(&g, [true, true, false, "true", 1] as [Any]))
            claim(5, "email", Self.pick(&g, ["june@example.com", " June@Example.COM "]),
                  Self.pick(&g, ["june@example.com", " June@Example.COM ", "", 5] as [Any]))
            let status = real && broken != 6 ? 200 : Self.pick(&g, [200, 200, 200, 400, 401, 500])
            var body: [String: Any] = ["id_token": Self.jwt(c)]
            if Bool.random(using: &g) { body["refresh_token"] = Self.pick(&g, ["1//r" + Self.text(&g, "abc"), ""]) }
            let garbled = real ? broken == 7 : Int.random(in: 0..<15, using: &g) == 0
            let raw: Data = garbled ? Data(Self.text(&g).utf8) : try JSONSerialization.data(withJSONObject: body)
            let v = GoogleOAuth.judgeTokenAnswer(status: status, body: raw, clientID: Self.client, nonce: nonce, nowSec: now)

            let audOk: Bool = (c["aud"] as? String) == Self.client || ((c["aud"] as? [String])?.contains(Self.client) ?? false)
            let expOk: Bool = { if let n = c["exp"] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() { return n.doubleValue > now }; return false }()
            let verOk: Bool = { if let n = c["email_verified"] as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue }; return false }()
            let email = (c["email"] as? String)?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
            let want = status == 200 && (try? JSONSerialization.jsonObject(with: raw)) != nil
                && ["https://accounts.google.com", "accounts.google.com"].contains(c["iss"] as? String ?? "")
                && audOk && (nonce == nil || (c["nonce"] as? String) == nonce) && expOk && verOk && !email.isEmpty
            if case .ok(let t) = v {
                oks += 1
                XCTAssertTrue(want, "accepted a token it must refuse: \(c) status \(status)")
                XCTAssertEqual(t.email, email)
                XCTAssertEqual(t.idToken, body["id_token"] as? String)
                if let r = t.refreshToken { XCTAssertFalse(r.isEmpty) }
            } else {
                XCTAssertFalse(want, "refused a good token: \(c)")
            }
        }
        XCTAssertGreaterThan(oks, Self.runs / 50, "the generator reaches the accepted case")
    }

    // MARK: P-MACGOOGLE-04 — the Grid's answer opens a session only with a person's DID and the cookie

    func testP_MACGOOGLE_04_theGridAnswer() {
        var g = Gen(state: Self.seed &+ 4)
        var oks = 0
        for _ in 0..<Self.runs {
            let status = Self.pick(&g, [200, 201, 200, 401, 503, 500, 302, 404])
            let did = Self.pick(&g, ["did:noesis:human:email:\(Self.text(&g, "abc0", max: 6))", "did:noesis:human:", "did:noesis:nous:june", "", "did:noesis:humanx"])
            let bodyDict: [String: Any] = Bool.random(using: &g) ? ["did": did, "is_new": Bool.random(using: &g)]
                : (status == 503 ? ["error": Self.pick(&g, ["google_signin_unconfigured", "human_registry_unavailable"])] : [:])
            let body: Data = Int.random(in: 0..<12, using: &g) == 0 ? Data("<html>".utf8) : (try? JSONSerialization.data(withJSONObject: bodyDict)) ?? Data()
            let cookieValue = Self.pick(&g, ["tok" + Self.text(&g, "abc0", max: 8), ""])
            let headers: [String: String] = Self.pick(&g, [
                ["Set-Cookie": "noesis_portal_token=\(cookieValue); Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400"],
                ["Set-Cookie": "other=1; Path=/"], [:],
            ])
            let v = GoogleOAuth.judgeGridAnswer(status: status, headers: headers, body: body, grid: Self.grid)
            let parsedDid = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["did"] as? String
            let want = [200, 201].contains(status) && (parsedDid.map { $0.hasPrefix("did:noesis:human:") && $0.count > 17 } ?? false)
                && headers["Set-Cookie"]?.hasPrefix("noesis_portal_token=") == true && !cookieValue.isEmpty
            switch v {
            case .signedIn(let d, let cookie):
                oks += 1
                XCTAssertTrue(want); XCTAssertEqual(d, parsedDid); XCTAssertEqual(cookie.value, cookieValue)
                XCTAssertEqual(cookie.name, GridAccount.cookieName)
            case .refused(let why):
                XCTAssertFalse(want, "refused a good answer: \(status) \(headers) \(why)")
                XCTAssertFalse(why.isEmpty)
                if status == 503, bodyDict["error"] as? String == "google_signin_unconfigured", body.first == UInt8(ascii: "{") {
                    XCTAssertEqual(why, "This Grid does not take Google sign-in yet.")
                }
            }
        }
        XCTAssertGreaterThan(oks, 0)
    }

    // MARK: P-MACGOOGLE-05 — stateful: only the attempt in progress can finish, each step once, in order

    func testP_MACGOOGLE_05_stateful() throws {
        var g = Gen(state: Self.seed &+ 5)
        let now = 1_800_000_000.0
        var signedInCount = 0
        for _ in 0..<(Self.runs / 4) {
            var flow = GoogleFlow()
            var attempts: [GoogleAttempt] = []
            // the model (verification/tla/MacGoogle.tla): phase, the current attempt, codes used
            var exchangedFor: [GoogleAttempt] = []
            for _ in 0..<Int.random(in: 1...14, using: &g) {
                // Mostly the attempt in progress; sometimes an earlier (stale) one.
                let target = attempts.isEmpty ? nil : (Int.random(in: 0..<4, using: &g) == 0 ? Self.pick(&g, attempts) : flow.attempt ?? Self.pick(&g, attempts))
                let before = flow.phase, current = flow.attempt
                // Half the time take the step the flow is waiting for, else any step.
                let next: Int = switch flow.phase { case .waiting: 1; case .exchanging: 2; case .posting: 3; default: 0 }
                switch Bool.random(using: &g) ? next : Int.random(in: 0..<6, using: &g) {
                case 0: // Start
                    let a = Self.attempt(&g); attempts.append(a); flow.start(a)
                    XCTAssertEqual(flow.phase, .waiting); XCTAssertEqual(flow.attempt, a); XCTAssertNil(flow.tokens)
                case 1: // Redirect (Google's or a forged/stale one)
                    guard let a = target else { continue }
                    let st = Self.pick(&g, [a.state, a.state, attempts.randomElement(using: &g)!.state, "forged"])
                    let url = URL(string: "\(GoogleOAuth.redirectScheme(a.clientID)!):/oauth2redirect?state=\(st)&code=4/c\(Int.random(in: 0..<9, using: &g))")
                    let v = flow.callback(url, for: a)
                    if case .code = v {
                        XCTAssertEqual(before, .waiting); XCTAssertEqual(current, a); XCTAssertEqual(st, a.state)
                        XCTAssertFalse(exchangedFor.contains(a), "a sign-in's code is taken once")
                        exchangedFor.append(a)
                        XCTAssertEqual(flow.phase, .exchanging)
                    } else if before != .waiting || current != a {
                        XCTAssertEqual(flow.phase, before, "a redirect out of turn changes nothing")
                        XCTAssertEqual(flow.attempt, current)
                    }
                case 2: // Google's token answer
                    guard let a = target else { continue }
                    let claims: [String: Any] = ["iss": "https://accounts.google.com", "aud": Self.client, "exp": now + 60,
                                                 "email_verified": true, "email": "june@example.com",
                                                 "nonce": Self.pick(&g, [a.nonce, "stale"])]
                    let body = try JSONSerialization.data(withJSONObject: ["id_token": Self.jwt(claims)])
                    let v = flow.tokenAnswer(status: Self.pick(&g, [200, 200, 400]), body: body, nowSec: now, for: a)
                    if case .ok = v { XCTAssertEqual(before, .exchanging); XCTAssertEqual(current, a); XCTAssertEqual(flow.phase, .posting) }
                    else if before != .exchanging || current != a { XCTAssertEqual(flow.phase, before) }
                    else { XCTAssertEqual(flow.phase, .failed) }
                case 3: // The Grid's answer
                    guard let a = target else { continue }
                    let ok = Int.random(in: 0..<3, using: &g) != 0
                    let v = flow.gridAnswer(status: ok ? 200 : 401, headers: ["Set-Cookie": "noesis_portal_token=t; Path=/"],
                                            body: Data(#"{"did":"did:noesis:human:email:1"}"#.utf8), grid: Self.grid, for: a)
                    if case .signedIn = v {
                        signedInCount += 1
                        XCTAssertEqual(before, .posting); XCTAssertEqual(current, a); XCTAssertEqual(flow.phase, .signedIn)
                    } else if before != .posting || current != a { XCTAssertEqual(flow.phase, before) }
                case 4: // Sign out
                    flow.signOut()
                    XCTAssertEqual(flow.phase, .idle); XCTAssertNil(flow.attempt); XCTAssertNil(flow.tokens)
                default: // the person closes the sheet
                    guard let a = target else { continue }
                    _ = flow.callback(nil, for: a)
                    if before == .waiting && current == a { XCTAssertEqual(flow.phase, .failed) } else { XCTAssertEqual(flow.phase, before) }
                }
                // invariants after every step
                if flow.phase == .signedIn || flow.phase == .posting {
                    XCTAssertNotNil(flow.tokens); XCTAssertNotNil(flow.attempt)
                    XCTAssertTrue(exchangedFor.contains(flow.attempt!), "a session only from a code of the attempt in progress")
                }
                if flow.phase == .idle { XCTAssertNil(flow.attempt) }
            }
        }
        XCTAssertGreaterThan(signedInCount, 0, "the generator reaches a finished sign-in")
    }
}

/// The whole path through `GridAccount` with Google and the Grid answered in place (nothing leaves the Mac).
@MainActor
final class GoogleAccountTests: XCTestCase {
    private let grid = URL(string: "https://grid.test")!
    private let service = "com.noesiis.nous.tests.google"
    private var installed: [HTTPCookie] = []

    private func account() -> GridAccount {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubGrid.self]
        return GridAccount(session: URLSession(configuration: config), service: service,
                           install: { self.installed.append($0) }, remove: { _ in })
    }

    override func setUp() async throws {
        StubGrid.requests = []
        for k in ["june@example.com@grid.test", "google:june@example.com@grid.test", "old@example.com@grid.test"] { Keychain.delete(account: k, service: service) }
    }

    override func tearDown() async throws { try await setUp() }

    /// Google's token endpoint and the Grid, answering as they do for a good sign-in.
    private func answer(nonce: @escaping () -> String, gridStatus: Int = 200) -> (URLRequest) -> (Int, [String: String], Data) {
        return { req in
            if req.url?.host == "oauth2.googleapis.com", req.url?.path == "/token" {
                let claims: [String: Any] = ["iss": "https://accounts.google.com", "aud": GoogleSignInTests.client, "exp": Date().timeIntervalSince1970 + 3600,
                                             "email_verified": true, "email": "June@Example.com", "nonce": nonce()]
                return (200, [:], try! JSONSerialization.data(withJSONObject: ["id_token": GoogleSignInTests.jwt(claims), "refresh_token": "1//refresh"]))
            }
            if req.url?.path == "/portal/auth/oauth/google" {
                return (gridStatus, ["Set-Cookie": "noesis_portal_token=gtok; Path=/; HttpOnly; Secure"], Data(#"{"did":"did:noesis:human:email:9","is_new":false}"#.utf8))
            }
            return (404, [:], Data())
        }
    }

    func testSignInWithGoogleOpensTheSessionAndKeepsTheRefreshToken() async {
        var sent: GoogleAttempt?
        StubGrid.answer = answer(nonce: { sent?.nonce ?? "" })
        _ = Keychain.save("old-pass", account: "old@example.com@grid.test", service: service)
        let account = account()
        let email = await account.signInWithGoogle(grid: grid, clientID: GoogleSignInTests.client, replacing: "old@example.com") { a in
            sent = a
            return URL(string: "\(GoogleOAuth.redirectScheme(a.clientID)!):/oauth2redirect?state=\(a.state)&code=4/abc")
        }
        XCTAssertEqual(email, "june@example.com")
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:email:9"))
        XCTAssertEqual(installed.map(\.value), ["gtok"])
        let token = StubGrid.requests.first { $0.url?.path == "/token" }
        let form = String(decoding: token?.httpBodyStreamData ?? Data(), as: UTF8.self)
        XCTAssertTrue(form.contains("code_verifier=\(sent!.verifier)")); XCTAssertFalse(form.contains("secret"))
        XCTAssertEqual(StubGrid.requests.last?.url?.path, "/portal/auth/oauth/google")
        XCTAssertEqual(Keychain.read(account: "google:june@example.com@grid.test", service: service), GoogleSignInTests.client + "\n1//refresh")
        XCTAssertNil(Keychain.read(account: "june@example.com@grid.test", service: service), "no password is kept for a Google account")
        XCTAssertNil(Keychain.read(account: "old@example.com@grid.test", service: service), "the account signed in before is forgotten")
    }

    func testAStaleRedirectNeverReachesGoogleOrTheGrid() async {
        StubGrid.answer = answer(nonce: { "" })
        let account = account()
        let email = await account.signInWithGoogle(grid: grid, clientID: GoogleSignInTests.client) { a in
            URL(string: "\(GoogleOAuth.redirectScheme(a.clientID)!):/oauth2redirect?state=old&code=4/abc")
        }
        XCTAssertNil(email)
        XCTAssertEqual(account.state, .failed("Google's answer did not belong to this sign-in."))
        XCTAssertTrue(StubGrid.requests.isEmpty); XCTAssertTrue(installed.isEmpty)
    }

    func testAWrongNonceIsNotForwardedToTheGrid() async {
        StubGrid.answer = answer(nonce: { "someone-elses" })
        let account = account()
        let email = await account.signInWithGoogle(grid: grid, clientID: GoogleSignInTests.client) { a in
            URL(string: "\(GoogleOAuth.redirectScheme(a.clientID)!):/oauth2redirect?state=\(a.state)&code=4/abc")
        }
        XCTAssertNil(email)
        XCTAssertFalse(StubGrid.requests.contains { $0.url?.path == "/portal/auth/oauth/google" })
        XCTAssertTrue(installed.isEmpty)
    }

    func testClosingTheSheetChangesNothingAndNoClientIDSaysSo() async {
        let account = account()
        let none = await account.signInWithGoogle(grid: grid, clientID: GoogleSignInTests.client) { _ in nil }
        XCTAssertNil(none); XCTAssertEqual(account.state, .signedOut); XCTAssertTrue(StubGrid.requests.isEmpty)
        _ = await account.signInWithGoogle(grid: grid, clientID: nil) { _ in XCTFail("no sheet without a client ID"); return nil }
        guard case .failed = account.state else { return XCTFail("says why") }
    }

    func testRestoreUsesTheRefreshTokenAndSignOutForgetsIt() async {
        _ = Keychain.save(GoogleSignInTests.client + "\n1//refresh", account: "google:june@example.com@grid.test", service: service)
        StubGrid.answer = answer(nonce: { "ignored on refresh" })
        let account = account()
        await account.restore(email: "june@example.com", grid: grid)
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:email:9"))
        let refresh = String(decoding: StubGrid.requests.first?.httpBodyStreamData ?? Data(), as: UTF8.self)
        XCTAssertTrue(refresh.contains("grant_type=refresh_token")); XCTAssertFalse(refresh.contains("secret"))
        await account.signOut(email: "june@example.com", grid: grid)
        XCTAssertNil(Keychain.read(account: "google:june@example.com@grid.test", service: service))
        XCTAssertTrue(StubGrid.requests.contains { $0.url?.path == "/revoke" })
        XCTAssertEqual(account.state, .signedOut)
    }
}

extension URLRequest {
    /// URLProtocol sees a body as a stream; read it back.
    var httpBodyStreamData: Data? {
        if let httpBody { return httpBody }
        guard let s = httpBodyStream else { return nil }
        s.open(); defer { s.close() }
        var out = Data(); var buf = [UInt8](repeating: 0, count: 4096)
        while s.hasBytesAvailable { let n = s.read(&buf, maxLength: buf.count); if n <= 0 { break }; out.append(buf, count: n) }
        return out
    }
}
