import AppKit
import AuthenticationServices
import CryptoKit
import Foundation

/// "Sign in with Google" for the person using this app, done natively: Google's sign-in page
/// opens in a browser sheet (ASWebAuthenticationSession), the app gets an authorization code
/// back on its own redirect scheme and swaps it for an ID token with PKCE, then hands that
/// token to the Grid (POST /portal/auth/oauth/google), which checks it and opens the same
/// Portal session as email sign-in. The app's Google client is a native (iOS/macOS-type)
/// client: it has no secret, and none is ever put in the app.
///
/// Everything here is pure (no network, no clock or randomness of its own) so the property
/// tests run it on generated input: P-MACGOOGLE-01…05 (verification/PROPERTIES.md).
enum GoogleOAuth {
    static let authorizeURL = URL(string: "https://accounts.google.com/o/oauth2/v2/auth")!
    static let tokenURL = URL(string: "https://oauth2.googleapis.com/token")!
    static let revokeURL = URL(string: "https://oauth2.googleapis.com/revoke")!
    static let issuers: Set<String> = ["accounts.google.com", "https://accounts.google.com"]
    /// The Grid's Google route (grid/src/api/portal/google-signin.ts) — outside /api/v1.
    static let gridPath = "portal/auth/oauth/google"
    /// RFC 7636 §4.1: a code verifier uses only these characters.
    static let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    /// The app's native client ID, from Info.plist (`NousGoogleClientID`); nil when not set up.
    static var bundledClientID: String? {
        let id = (Bundle.main.object(forInfoDictionaryKey: "NousGoogleClientID") as? String)?
            .trimmingCharacters(in: .whitespaces) ?? ""
        return validClientID(id) ? id : nil
    }

    /// A native client ID: `<digits>-<lowercase letters and digits>.apps.googleusercontent.com`.
    static func validClientID(_ id: String) -> Bool {
        let suffix = ".apps.googleusercontent.com"
        guard id.hasSuffix(suffix) else { return false }
        let parts = id.dropLast(suffix.count).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty else { return false }
        return parts[0].allSatisfy { $0.isASCII && $0.isNumber }
            && parts[1].allSatisfy { $0.isASCII && ($0.isNumber || $0.isLowercase) }
    }

    /// The scheme Google sends a native client back to: the client ID reversed.
    static func redirectScheme(_ clientID: String) -> String? {
        guard validClientID(clientID) else { return nil }
        return "com.googleusercontent.apps." + clientID.dropLast(".apps.googleusercontent.com".count)
    }

    static func redirectURI(_ clientID: String) -> String? { redirectScheme(clientID).map { $0 + ":/oauth2redirect" } }

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func unbase64url(_ text: Substring) -> Data? {
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        guard !s.contains("=") else { return nil }
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s)
    }

    /// P-MACGOOGLE-01: the PKCE challenge — base64url, no padding, of SHA-256 of the verifier.
    static func challenge(_ verifier: String) -> String { base64url(Data(SHA256.hash(data: Data(verifier.utf8)))) }

    /// P-MACGOOGLE-01: 43 to 128 characters, all unreserved.
    static func validVerifier(_ v: String) -> Bool { (43...128).contains(v.count) && v.allSatisfy(unreserved.contains) }

    /// 32 random bytes, base64url: 43 characters, 256 bits.
    static func randomToken<G: RandomNumberGenerator>(using g: inout G) -> String {
        base64url(Data((0..<32).map { _ in UInt8.random(in: 0...255, using: &g) }))
    }
}

/// One try at signing in: what the app sent to Google, and must see again.
struct GoogleAttempt: Equatable {
    let clientID: String
    let redirectURI: String
    let state: String
    let nonce: String
    let verifier: String

    /// Nil when the client ID is not a native client's. Production passes the system's
    /// secure generator; the tests pass a seeded one.
    static func make<G: RandomNumberGenerator>(clientID: String, using g: inout G) -> GoogleAttempt? {
        guard let redirect = GoogleOAuth.redirectURI(clientID) else { return nil }
        return GoogleAttempt(clientID: clientID, redirectURI: redirect, state: GoogleOAuth.randomToken(using: &g),
                             nonce: GoogleOAuth.randomToken(using: &g), verifier: GoogleOAuth.randomToken(using: &g))
    }

    /// Google's sign-in page for this attempt (authorization code with PKCE S256; no secret).
    var authorizeURL: URL {
        var c = URLComponents(url: GoogleOAuth.authorizeURL, resolvingAgainstBaseURL: false)!
        c.queryItems = [
            .init(name: "client_id", value: clientID),
            .init(name: "redirect_uri", value: redirectURI),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: "openid email"),
            .init(name: "code_challenge", value: GoogleOAuth.challenge(verifier)),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state),
            .init(name: "nonce", value: nonce),
            .init(name: "prompt", value: "select_account"),
        ]
        return c.url!
    }

    /// Swap the code for tokens. The verifier proves this app asked for the code.
    func tokenRequest(code: String) -> URLRequest {
        GoogleOAuth.form(GoogleOAuth.tokenURL, [
            ("client_id", clientID), ("code", code), ("code_verifier", verifier),
            ("grant_type", "authorization_code"), ("redirect_uri", redirectURI),
        ])
    }
}

extension GoogleOAuth {
    /// A new ID token from the kept refresh token (the app signs in again by itself).
    static func refreshRequest(clientID: String, refreshToken: String) -> URLRequest {
        form(tokenURL, [("client_id", clientID), ("grant_type", "refresh_token"), ("refresh_token", refreshToken)])
    }

    static func revokeRequest(token: String) -> URLRequest { form(revokeURL, [("token", token)]) }

    static func form(_ url: URL, _ fields: [(String, String)]) -> URLRequest {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        let body = fields.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&")
        var r = URLRequest(url: url)
        r.httpMethod = "POST"
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        r.httpBody = Data(body.utf8)
        return r
    }

    // MARK: - Judging what comes back

    enum CallbackVerdict: Equatable {
        case code(String)
        /// The person closed the sheet.
        case cancelled
        /// Google said no (`error=` in the redirect), e.g. access_denied.
        case denied(String)
        /// Not this attempt's state: a stale or forged redirect.
        case wrongState
        case malformed
    }

    /// P-MACGOOGLE-02: a redirect yields a code only when it comes back on this attempt's scheme,
    /// carries exactly this attempt's state (exactly once), exactly one non-empty code, and no error.
    static func judgeCallback(_ url: URL?, attempt: GoogleAttempt) -> CallbackVerdict {
        guard let url else { return .cancelled }
        guard let scheme = redirectScheme(attempt.clientID), url.scheme?.lowercased() == scheme,
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return .malformed }
        let states = items.filter { $0.name == "state" }
        guard states.count == 1, states[0].value == attempt.state else { return .wrongState }
        if let error = items.first(where: { $0.name == "error" }) { return .denied(error.value ?? "") }
        let codes = items.filter { $0.name == "code" }
        guard codes.count == 1, let code = codes[0].value, !code.isEmpty else { return .malformed }
        return .code(code)
    }

    struct Tokens: Equatable {
        let idToken: String
        let email: String
        let refreshToken: String?
    }

    enum TokenVerdict: Equatable {
        case ok(Tokens)
        case refused(String)
    }

    /// The claims of a JWT, read without checking its signature — the Grid checks that.
    static func claims(_ jwt: String) -> [String: Any]? {
        let parts = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, let data = unbase64url(parts[1]) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// P-MACGOOGLE-03: Google's answer is used only when it is a 200 holding an ID token from
    /// Google's issuer, for this app's client ID, unexpired, with an email Google verified, and —
    /// after a sign-in, not a refresh — the nonce this attempt sent. (The signature is the Grid's
    /// to check; the app only refuses to forward a token that was not made for this attempt.)
    static func judgeTokenAnswer(status: Int, body: Data, clientID: String, nonce: String?, nowSec: Double) -> TokenVerdict {
        guard status == 200 else { return .refused("Google did not give a token (\(status)).") }
        guard let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let idToken = json["id_token"] as? String, let c = claims(idToken) else {
            return .refused("Google's answer could not be read.")
        }
        guard let iss = c["iss"] as? String, issuers.contains(iss) else { return .refused("The token is not from Google.") }
        let audOk: Bool
        if let aud = c["aud"] as? String { audOk = aud == clientID }
        else if let aud = c["aud"] as? [Any] { audOk = aud.contains { ($0 as? String) == clientID } }
        else { audOk = false }
        guard audOk else { return .refused("The token was made for another app.") }
        if let nonce, (c["nonce"] as? String) != nonce { return .refused("The token was not made for this sign-in.") }
        guard let exp = c["exp"] as? NSNumber, !(CFGetTypeID(exp) == CFBooleanGetTypeID()), exp.doubleValue > nowSec else {
            return .refused("The token has run out.")
        }
        guard let verified = c["email_verified"] as? NSNumber, CFGetTypeID(verified) == CFBooleanGetTypeID(), verified.boolValue,
              let email = (c["email"] as? String)?.trimmingCharacters(in: .whitespaces).lowercased(), !email.isEmpty else {
            return .refused("Google has not verified this account's email.")
        }
        let refresh = (json["refresh_token"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return .ok(Tokens(idToken: idToken, email: email, refreshToken: refresh))
    }

    enum GridVerdict: Equatable {
        case signedIn(did: String, cookie: HTTPCookie)
        case refused(String)
    }

    /// P-MACGOOGLE-04: the Grid's answer opens the app's session only when it is 200 or 201 with a
    /// person's DID and the Portal session cookie; anything else is refused with a reason.
    static func judgeGridAnswer(status: Int, headers: [String: String], body: Data, grid: URL) -> GridVerdict {
        switch status {
        case 200, 201: break
        case 401: return .refused("The Grid did not accept this Google account.")
        case 503:
            let error = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["error"] as? String
            return .refused(error == "google_signin_unconfigured"
                            ? "This Grid does not take Google sign-in yet."
                            : "The Grid's account service is not available right now.")
        default: return .refused("The Grid answered with an error (\(status)).")
        }
        guard let did = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["did"] as? String,
              did.hasPrefix("did:noesis:human:"), did.count > "did:noesis:human:".count else {
            return .refused("The Grid's answer could not be read.")
        }
        guard let cookie = HTTPCookie.cookies(withResponseHeaderFields: headers, for: grid)
            .first(where: { $0.name == GridAccount.cookieName && !$0.value.isEmpty }) else {
            return .refused("The Grid's answer could not be read.")
        }
        return .signedIn(did: did, cookie: cookie)
    }
}

/// The order of one Google sign-in (P-MACGOOGLE-05): start → Google's redirect → token → Grid.
/// Each step acts only on the attempt in progress and only in its turn, so a redirect or an
/// answer that belongs to an earlier attempt can never finish a sign-in, and a code is used once.
struct GoogleFlow {
    enum Phase: Equatable { case idle, waiting, exchanging, posting, signedIn, failed }

    private(set) var phase = Phase.idle
    private(set) var attempt: GoogleAttempt?
    private(set) var tokens: GoogleOAuth.Tokens?

    /// A new attempt replaces any earlier one.
    mutating func start(_ a: GoogleAttempt) {
        attempt = a
        tokens = nil
        phase = .waiting
    }

    /// Google's redirect for attempt `a`. Returns the code to exchange, or nil.
    mutating func callback(_ url: URL?, for a: GoogleAttempt) -> GoogleOAuth.CallbackVerdict {
        guard phase == .waiting, let attempt, a == attempt else { return .wrongState }
        let v = GoogleOAuth.judgeCallback(url, attempt: attempt)
        if case .code = v { phase = .exchanging } else { phase = .failed }
        return v
    }

    mutating func tokenAnswer(status: Int, body: Data, nowSec: Double, for a: GoogleAttempt) -> GoogleOAuth.TokenVerdict {
        guard phase == .exchanging, let attempt, a == attempt else { return .refused("This sign-in was replaced.") }
        let v = GoogleOAuth.judgeTokenAnswer(status: status, body: body, clientID: attempt.clientID, nonce: attempt.nonce, nowSec: nowSec)
        if case .ok(let t) = v { tokens = t; phase = .posting } else { phase = .failed }
        return v
    }

    mutating func gridAnswer(status: Int, headers: [String: String], body: Data, grid: URL, for a: GoogleAttempt) -> GoogleOAuth.GridVerdict {
        guard phase == .posting, let attempt, a == attempt else { return .refused("This sign-in was replaced.") }
        let v = GoogleOAuth.judgeGridAnswer(status: status, headers: headers, body: body, grid: grid)
        if case .signedIn = v { phase = .signedIn } else { phase = .failed }
        return v
    }

    mutating func signOut() {
        phase = .idle
        attempt = nil
        tokens = nil
    }
}


/// The real `GridAccount.Authorize`: Google's page in the system's sign-in sheet, which comes
/// back only on this app's redirect scheme.
@MainActor
final class GoogleWebSheet: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var running: ASWebAuthenticationSession?

    func authorize(_ attempt: GoogleAttempt) async -> URL? {
        guard let scheme = GoogleOAuth.redirectScheme(attempt.clientID) else { return nil }
        running?.cancel()
        let once = Once()
        return await withCheckedContinuation { (done: CheckedContinuation<URL?, Never>) in
            let sheet = ASWebAuthenticationSession(url: attempt.authorizeURL, callbackURLScheme: scheme) { url, _ in
                if once.first() { done.resume(returning: url) }
            }
            sheet.presentationContextProvider = self
            sheet.prefersEphemeralWebBrowserSession = false
            running = sheet
            if !sheet.start(), once.first() { done.resume(returning: nil) }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { NSApp.keyWindow ?? NSApp.windows.first ?? ASPresentationAnchor() }
    }

    /// The sheet's answer is handed on exactly once.
    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var used = false
        func first() -> Bool { lock.lock(); defer { lock.unlock() }; if used { return false }; used = true; return true }
    }
}
