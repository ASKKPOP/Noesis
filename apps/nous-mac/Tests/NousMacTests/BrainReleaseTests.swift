import CryptoKit
import XCTest
@testable import NousMac

/// The Brain the app installs by itself (P-BRAININST-01..04), with generated inputs: a seeded
/// generator, BRAININST_SEED / BRAININST_RUNS to repeat a run, the seed printed every time.
final class BrainReleaseTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func bytes(_ n: Int) -> Data { Data((0..<n).map { _ in UInt8(truncatingIfNeeded: next()) }) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["BRAININST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["BRAININST_RUNS"] ?? "") ?? 1000

    func testP01OnlyTheExactSignedArchiveVerifies() {
        print("[P-BRAININST-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let key = Curve25519.Signing.PrivateKey(), other = Curve25519.Signing.PrivateKey()
        let pub = key.publicKey.rawRepresentation
        for _ in 0..<runs {
            let archive = g.bytes(1 + g.int(4096))
            let sig = try! key.signature(for: archive)
            XCTAssertTrue(BrainRelease.verify(archive: archive, signature: sig, publicKey: pub))
            var tampered = archive
            let i = g.int(tampered.count)
            tampered[i] ^= UInt8(1 + g.int(255))
            XCTAssertFalse(BrainRelease.verify(archive: tampered, signature: sig, publicKey: pub))
            XCTAssertFalse(BrainRelease.verify(archive: archive, signature: try! other.signature(for: archive), publicKey: pub))
            XCTAssertFalse(BrainRelease.verify(archive: archive, signature: sig.prefix(g.int(sig.count)), publicKey: pub))
            XCTAssertFalse(BrainRelease.verify(archive: archive, signature: sig, publicKey: g.bytes(g.int(40))))
        }
    }

    func testP02TheNewestCompleteReleaseIsChosen() {
        print("[P-BRAININST-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed ^ 0xA5)
        let names = [BrainRelease.archiveName, BrainRelease.signatureName]
        for _ in 0..<runs {
            var releases: [BrainRelease.GitHubRelease] = []
            for _ in 0..<g.int(8) {
                let tag: String = g.pick([
                    "brain-v\(g.int(3)).\(g.int(4)).\(g.int(40))", "brain-v\(g.int(3)).\(g.int(4))", "v1.2.3",
                    "brain-v1.x.0", "brain-v01.2.3", "other-v1.0.0", "brain-v\(g.int(3)).\(g.int(4)).\(g.int(40))",
                ])
                let assets = names.filter { _ in g.int(5) > 0 }.map { BrainRelease.Asset(name: $0, browser_download_url: "https://x/\($0)") }
                releases.append(.init(tag_name: tag, draft: g.int(6) == 0, assets: assets))
            }
            let complete = releases.filter { r in !r.draft && BrainRelease.version(of: r.tag_name) != nil && Set(r.assets.map(\.name)).isSuperset(of: names) }
            let chosen = BrainRelease.newest(releases)
            if complete.isEmpty { XCTAssertNil(chosen); continue }
            let best = complete.map { BrainRelease.version(of: $0.tag_name)! }.max { ($0.0, $0.1, $0.2) < ($1.0, $1.1, $1.2) }!
            let got = BrainRelease.version(of: chosen!.tag_name)!
            XCTAssertTrue(got == best, "chose \(chosen!.tag_name)")
            XCTAssertFalse(chosen!.draft)
        }
        XCTAssertNil(BrainRelease.version(of: "brain-v1.2"))
        XCTAssertNil(BrainRelease.version(of: "brain-v1.2.3.4"))
        XCTAssertTrue(BrainRelease.isNewer("brain-v0.1.10", than: "brain-v0.1.9"))
        XCTAssertFalse(BrainRelease.isNewer("brain-v0.1.9", than: "brain-v0.1.9"))
        XCTAssertTrue(BrainRelease.isNewer("brain-v0.1.0", than: ""))
    }

    func testP03ArchiveEntriesNeverLeaveTheBrainFolder() {
        print("[P-BRAININST-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed ^ 0x5A)
        let parts = ["brain", "src", "..", ".", "", "noesis_brain", "x.py", "/etc", "brainz", "~"]
        for _ in 0..<runs {
            var entries: [String] = []
            for _ in 0..<(1 + g.int(6)) {
                var path = (0..<(1 + g.int(4))).map { _ in g.pick(parts) }.joined(separator: "/")
                if g.int(4) == 0 { path = "/" + path }
                entries.append(path)
            }
            let expected = entries.allSatisfy { e in
                !e.hasPrefix("/") && (e == "brain/" || e.hasPrefix("brain/"))
                    && !e.split(separator: "/", omittingEmptySubsequences: false).contains("..")
            }
            XCTAssertEqual(BrainRelease.entriesAreSafe(entries), expected, "\(entries)")
        }
        XCTAssertTrue(BrainRelease.entriesAreSafe(["brain/", "brain/pyproject.toml", "brain/src/noesis_brain/__init__.py"]))
        XCTAssertFalse(BrainRelease.entriesAreSafe(["brain/../../.zshrc"]))
        XCTAssertFalse(BrainRelease.entriesAreSafe(["/usr/bin/python"]))
        XCTAssertFalse(BrainRelease.entriesAreSafe(["brainz/x"]))
        XCTAssertFalse(BrainRelease.entriesAreSafe([]))
    }

    func testP04AFailedInstallChangesNothing() {
        print("[P-BRAININST-04] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed ^ 0x3C)
        for _ in 0..<runs {
            var s = AppSettings()
            s.brainDir = g.pick(["", "/Users/a/Noesis/brain", "/x/brains/brain-v0.1.3/brain"])
            s.pythonPath = g.pick([".venv/bin/python", "/usr/bin/python3"])
            s.managedBrainVersion = g.pick(["", "brain-v0.1.3"])
            s.httpPort = 8000 + g.int(1000)
            XCTAssertEqual(BrainRelease.settings(s, after: nil), s)
            let tag = "brain-v0.\(g.int(5)).\(g.int(50))"
            let after = BrainRelease.settings(s, after: (tag, "/b/\(tag)/brain"))
            XCTAssertEqual(after.managedBrainVersion, tag)
            XCTAssertEqual(after.brainDir, "/b/\(tag)/brain")
            XCTAssertEqual(after.pythonPath, ".venv/bin/python")
            XCTAssertEqual(after.httpPort, s.httpPort)
        }
    }

    func testUvPinIsAFullSha256() {
        XCTAssertEqual(UvPin.sha256.count, 64)
        XCTAssertTrue(UvPin.url.contains(UvPin.version))
        XCTAssertEqual(BrainRelease.sha256Hex(Data("abc".utf8)), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    }

    /// The CI signs with OpenSSL (`pkeyutl -sign -rawin`); the app checks with CryptoKit. This vector
    /// was made by OpenSSL 3 with a throwaway key, so the two formats are proven to agree.
    func testOpenSSLSignatureIsAccepted() {
        let pub = Data(base64Encoded: "Qxbz9p1dBSTnig9vjqNQ/wjuRonhNmR2VZmWaMeJV1o=")!
        let sig = Data(base64Encoded: "36IaOGi3E55XhvWNwrUXFAJMIsgq3nfT6+pmgh2kkEANLE09seOjRLIddvNR2jDNp5hokPoVmI0UyO7ElRoACA==")!
        let msg = Data("noesis brain test vector".utf8)
        XCTAssertTrue(BrainRelease.verify(archive: msg, signature: sig, publicKey: pub))
        XCTAssertFalse(BrainRelease.verify(archive: msg + Data([0]), signature: sig, publicKey: pub))
        XCTAssertEqual(BrainRelease.publicKey?.count, 32, "the release public key is a raw 32-byte Ed25519 key")
    }
}
