import AppKit
import CoreImage.CIFilterBuiltins

/// The wallet a person approved the connection with.
struct WalletAccount: Equatable, Sendable {
    /// As the wallet wrote it (any case).
    let address: String
    let chainId: Int
    /// The connection it came over.
    let topic: String
}

/// A way to reach a wallet that is not on this Mac (WalletConnect; a stand-in in tests).
protocol WalletLink: Sendable {
    /// Open a connection offer; the answer is the address a wallet scans, shown as a QR code.
    func open() async throws -> String
    /// Wait until a wallet takes the offer, or refuses it.
    func account() async throws -> WalletAccount
    /// Ask the wallet to sign `text` (personal_sign); the answer is the 0x signature.
    func sign(_ text: String, by account: WalletAccount) async throws -> String
    /// End the connection. Safe to call at any time, more than once.
    func close() async
}

/// A wallet said no, or the connection could not be made; `reason` is shown to the person.
struct WalletLinkError: Error, Equatable { let reason: String }

/// Connect Wallet inside the app (D-APP-17): where a QR connection stands, and its pure parts.
enum WalletQR {
    enum State: Equatable {
        case idle
        /// Asking WalletConnect for an offer.
        case preparing
        /// The QR code is on screen.
        case scan(uri: String)
        /// A wallet connected; it is asked to sign the sign-in message.
        case approve(address: String)
        /// The Grid is checking the signature.
        case checking
        case failed(String)

        /// A connection is under way (its panel shows, and no second one starts).
        var busy: Bool {
            switch self {
            case .idle, .failed: return false
            default: return true
            }
        }
    }

    /// The WalletConnect project this app connects through (public, like the Google client ID): Info.plist
    /// `NousWalletConnectProjectID`. nil: none set, so Connect Wallet goes through the browser as before.
    static var projectID: String? {
        let id = (Bundle.main.object(forInfoDictionaryKey: "NousWalletConnectProjectID") as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
        return id.isEmpty ? nil : id
    }

    /// `personal_sign` takes the message as 0x hex of its UTF-8 bytes.
    static func hex(_ text: String) -> String {
        "0x" + text.utf8.map { String(format: "%02x", $0) }.joined()
    }

    /// A signature as wallets answer: 0x and 130 hex digits (r, s, v). Anything else is not sent to the Grid.
    static func isSignature(_ s: String) -> Bool {
        s.hasPrefix("0x") && s.utf8.count == 132 && s.dropFirst(2).utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) || ($0 >= 65 && $0 <= 70) }
    }

    /// Why the Grid refused a sign-in, in words (grid/src/api/portal/auth.ts).
    static func refusal(status: Int, error: String?) -> String {
        switch error {
        case "siwe_domain_mismatch": return "This Grid does not accept wallet sign-ins for this Portal address."
        case "nonce_unknown", "nonce_expired": return "The sign-in took too long. Try again."
        case "invalid_signature": return "The Grid could not match the wallet's signature."
        case "invalid_siwe_message", "invalid_request": return "The Grid could not read the sign-in message."
        case "human_registry_unavailable": return "The Grid cannot sign people in right now."
        default: return "The Grid answered \(status)."
        }
    }

    /// The QR code for a connection address, drawn sharp at `side` points.
    static func image(for uri: String, side: CGFloat = 220) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(uri.utf8)
        filter.correctionLevel = "M"
        guard let small = filter.outputImage, small.extent.width > 0 else { return nil }
        let scale = (side * 2) / small.extent.width
        let big = small.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let cg = CIContext().createCGImage(big, from: big.extent) else { return nil }
        return NSImage(cgImage: cg, size: NSSize(width: side, height: side))
    }
}
