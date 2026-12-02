import CryptoKit
import Foundation

/// The Brain the app downloads by itself (operator 2026-12-02: "after install, download the final
/// Brain directly"). Every merge to main that changes brain/ publishes a release `brain-vX.Y.Z` with
/// `noesis-brain.tar.gz` and its Ed25519 signature `noesis-brain.tar.gz.sig`, signed in CI with a key
/// whose private half lives only in a GitHub Actions secret. The app holds the public half (below)
/// and refuses anything it does not verify. Pure rules here; BrainInstaller does the work.
/// Properties P-BRAININST-01..04.
enum BrainRelease {
    /// The repository the Brain is published from.
    static let repo = "ASKKPOP/Noesis"
    /// Public half of the release-signing key (raw Ed25519, base64). Changing it is a code change.
    static let publicKeyBase64 = "gmJfQJAHn7iM88988dRJlnX/hH3m9SFCmxIuIlFawys="
    static let archiveName = "noesis-brain.tar.gz"
    static let signatureName = "noesis-brain.tar.gz.sig"

    struct Asset: Decodable, Equatable { let name: String; let browser_download_url: String }
    struct GitHubRelease: Decodable, Equatable {
        let tag_name: String
        let draft: Bool
        let assets: [Asset]
    }

    /// `brain-vX.Y.Z` → (X, Y, Z); anything else → nil.
    static func version(of tag: String) -> (Int, Int, Int)? {
        let parts = tag.split(separator: "-", maxSplits: 1)
        guard parts.count == 2, parts[0] == "brain", parts[1].hasPrefix("v") else { return nil }
        let nums = parts[1].dropFirst().split(separator: ".", omittingEmptySubsequences: false)
        guard nums.count == 3 else { return nil }
        var out: [Int] = []
        for n in nums {
            guard !n.isEmpty, n.count <= 9, n.allSatisfy({ $0.isASCII && $0.isNumber }), let v = Int(n) else { return nil }
            out.append(v)
        }
        return (out[0], out[1], out[2])
    }

    /// The newest published Brain release that carries both files (P-BRAININST-02). Drafts,
    /// other tags and releases missing a file are ignored.
    static func newest(_ releases: [GitHubRelease]) -> GitHubRelease? {
        releases
            .filter { r in !r.draft && version(of: r.tag_name) != nil
                && r.assets.contains { $0.name == archiveName } && r.assets.contains { $0.name == signatureName } }
            .max { a, b in
                let (x, y) = (version(of: a.tag_name)!, version(of: b.tag_name)!)
                return (x.0, x.1, x.2) < (y.0, y.1, y.2)
            }
    }

    /// Is `newer` a later Brain than the one installed (`installed` empty = none)?
    static func isNewer(_ newer: String, than installed: String) -> Bool {
        guard let n = version(of: newer) else { return false }
        guard let i = version(of: installed) else { return true }
        return (n.0, n.1, n.2) > (i.0, i.1, i.2)
    }

    /// Does `signature` sign exactly `archive` under `publicKey` (P-BRAININST-01)?
    static func verify(archive: Data, signature: Data, publicKey: Data) -> Bool {
        guard let key = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKey) else { return false }
        return key.isValidSignature(signature, for: archive)
    }

    static var publicKey: Data? { Data(base64Encoded: publicKeyBase64) }

    /// Every entry of the archive stays inside `brain/` (P-BRAININST-03): no absolute path, no
    /// `..`, nothing outside the one top folder. An empty listing is refused.
    static func entriesAreSafe(_ entries: [String]) -> Bool {
        guard !entries.isEmpty else { return false }
        return entries.allSatisfy { e in
            guard !e.hasPrefix("/"), e == "brain/" || e.hasPrefix("brain/") else { return false }
            return !e.split(separator: "/", omittingEmptySubsequences: false).contains("..")
        }
    }

    /// The settings after an install attempt (P-BRAININST-04): a finished install switches to the
    /// new Brain; a failed one (nil) leaves every setting exactly as it was.
    static func settings(_ s: AppSettings, after install: (tag: String, brainDir: String)?) -> AppSettings {
        guard let install else { return s }
        var next = s
        next.brainDir = install.brainDir
        next.pythonPath = ".venv/bin/python"
        next.managedBrainVersion = install.tag
        return next
    }

    /// How the installer sets up the Brain's Python: the locked packages only, and the Brain itself
    /// copied in (not linked to the folder it was unpacked in, which is then moved).
    static let syncArguments = ["sync", "--frozen", "--no-dev", "--no-editable"]

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// uv (Astral) installs the Brain's Python and its locked packages. Pinned: the app downloads this
/// exact build and refuses it unless its SHA-256 matches.
enum UvPin {
    static let version = "0.11.7"
    static let url = "https://github.com/astral-sh/uv/releases/download/0.11.7/uv-aarch64-apple-darwin.tar.gz"
    static let sha256 = "66e37d91f839e12481d7b932a1eccbfe732560f42c1cfb89faddfa2454534ba8"
}
