import Foundation

/// The "Sign in with Ethereum" message (EIP-4361) the app asks a wallet to sign and then sends to the Grid's
/// `POST /api/v1/portal/auth/verify`. The Grid rebuilds the text from the fields and checks the signature
/// against it, so `text` must be, byte for byte, what the Grid's library writes for `fields` (P-WALLETQR-01).
struct SiweText: Equatable {
    /// What the Portal's own sign-in says (dashboard/src/lib/web3/siwe-auth.ts).
    static let statement = "Sign in to Noesis Portal"

    /// The site signed in to: host, with the port when the address names one.
    let domain: String
    /// EIP-55 form.
    let address: String
    /// The site's origin.
    let uri: String
    let chainId: Int
    let nonce: String
    /// ISO 8601.
    let issuedAt: String

    /// The domain and origin of a Portal address, as a browser on that page would give them.
    static func site(of portal: URL) -> (domain: String, uri: String)? {
        guard let scheme = portal.scheme?.lowercased(), let host = portal.host?.lowercased(), !host.isEmpty else { return nil }
        let domain = portal.port.map { "\(host):\($0)" } ?? host
        return (domain, "\(scheme)://\(domain)")
    }

    static func stamp(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: date)
    }

    var text: String {
        """
        \(domain) wants you to sign in with your Ethereum account:
        \(address)

        \(Self.statement)

        URI: \(uri)
        Version: 1
        Chain ID: \(chainId)
        Nonce: \(nonce)
        Issued At: \(issuedAt)
        """
    }

    /// The message as the Grid's verify route takes it.
    var fields: [String: Any] {
        ["domain": domain, "address": address, "statement": Self.statement, "uri": uri, "version": "1",
         "chainId": chainId, "nonce": nonce, "issuedAt": issuedAt]
    }
}
