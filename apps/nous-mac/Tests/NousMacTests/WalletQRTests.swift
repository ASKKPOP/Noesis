import XCTest
@testable import NousMac

/// Connect Wallet inside the app (D-APP-18).
/// P-WALLETQR-01: the text the app asks a wallet to sign is, byte for byte, what the Grid's SIWE library
///   writes for the fields the app sends (1,000 cases written by that library: Fixtures/siwe-cases.json,
///   made by grid/scripts/gen-siwe-fixture.mjs).
/// P-WALLETQR-02: the app is signed in by QR only when the Grid accepted the wallet's signature for the
///   wallet that was asked; every other run leaves it signed out with no session kept, and the connection
///   to the wallet is always closed (generated runs; NOUS_TEST_SEED fixes them, the seed is printed).
/// P-WALLETQR-04: closing the panel or the time limit ends a run, a second start while one shows does nothing,
///   and every run closes its wallet connection.
/// P-WALLETQR-03: Keccak-256 and the EIP-55 address form equal ethers' (same fixture).
@MainActor
final class WalletQRTests: XCTestCase {
    private struct Fixture: Decodable {
        struct Case: Decodable { let portal, typed, domain, address, uri, nonce, issuedAt, text: String; let chainId: Int }
        struct Hash: Decodable { let hex, keccak: String }
        let cases: [Case]
        let hashes: [Hash]
    }

    private static let fixture: Fixture = {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures/siwe-cases.json")
        return try! JSONDecoder().decode(Fixture.self, from: Data(contentsOf: file))
    }()

    private static func bytes(_ hex: String) -> Data {
        var out = Data(), rest = Substring(hex)
        while rest.count >= 2 { out.append(UInt8(rest.prefix(2), radix: 16)!); rest = rest.dropFirst(2) }
        return out
    }

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    func testKeccakEqualsEthersOnEveryLengthAroundABlock() {
        XCTAssertEqual(Self.hex(Keccak.hash256(Data())), "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470")
        XCTAssertEqual(Self.hex(Keccak.hash256(Data("abc".utf8))), "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45")
        XCTAssertEqual(Self.fixture.hashes.count, 421)
        for h in Self.fixture.hashes { XCTAssertEqual(Self.hex(Keccak.hash256(Self.bytes(h.hex))), h.keccak, "\(h.hex.count / 2) bytes") }
    }

    func testAddressFormEqualsEthers() {
        XCTAssertEqual(Self.fixture.cases.count, 1000)
        for c in Self.fixture.cases { XCTAssertEqual(EthAddress.checksum(c.typed), c.address) }
        for bad in ["", "0x", "5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAedd", "0xzzAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAé"] {
            XCTAssertNil(EthAddress.checksum(bad), bad)
        }
    }

    func testTheTextToSignIsWhatTheGridsLibraryWrites() {
        for c in Self.fixture.cases {
            guard let site = SiweText.site(of: URL(string: c.portal)!), let address = EthAddress.checksum(c.typed) else { return XCTFail(c.portal) }
            XCTAssertEqual(site.domain, c.domain)
            XCTAssertEqual(site.uri, c.uri)
            let message = SiweText(domain: site.domain, address: address, uri: site.uri, chainId: c.chainId, nonce: c.nonce, issuedAt: c.issuedAt)
            XCTAssertEqual(message.text, c.text)
            XCTAssertEqual(message.fields["statement"] as? String, SiweText.statement)
            XCTAssertEqual(message.fields["version"] as? String, "1")
        }
        XCTAssertTrue(SiweText.statement.utf8.allSatisfy { $0 >= 0x20 && $0 < 0x7f }, "EIP-4361: plain ASCII only")
        // The time is written as the Grid's library reads it.
        XCTAssertEqual(SiweText.stamp(Date(timeIntervalSince1970: 1_796_803_200.25)), "2026-12-09T08:00:00.250Z")
    }

    func testSignatureShapeAndMessageHex() {
        XCTAssertTrue(WalletQR.isSignature("0x" + String(repeating: "aB", count: 65)))
        for bad in ["", "0x", String(repeating: "ab", count: 66), "0x" + String(repeating: "ab", count: 64), "0x" + String(repeating: "zz", count: 65), "0x" + String(repeating: "ab", count: 66)] {
            XCTAssertFalse(WalletQR.isSignature(bad), bad)
        }
        XCTAssertEqual(WalletQR.hex("Aē\n"), "0x41c4930a")
        XCTAssertNotNil(WalletQR.image(for: "wc:abc@2?relay-protocol=irn&symKey=00"))
    }

    // MARK: - The flow

    /// A wallet link that answers as told and records what it was asked.
    private final class Link: WalletLink, @unchecked Sendable {
        enum Step { case ok, refuse, hang }
        var open = Step.ok, take = Step.ok, signing = Step.ok
        var address = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"
        var chain = 1
        var signature = "0x" + String(repeating: "1b", count: 65)
        private(set) var signed: [String] = []
        private(set) var closes = 0

        private func step(_ s: Step, _ why: String) async throws {
            switch s {
            case .ok: return
            case .refuse: throw WalletLinkError(reason: why)
            case .hang: try await Task.sleep(for: .seconds(3600))
            }
        }
        func open() async throws -> String { try await step(open, "no relay"); return "wc:test@2" }
        func account() async throws -> WalletAccount {
            try await step(take, "The wallet refused the connection.")
            return WalletAccount(address: address, chainId: chain, topic: "t")
        }
        func sign(_ text: String, by account: WalletAccount) async throws -> String {
            signed.append(text)
            try await step(signing, "The wallet refused to sign.")
            return signature
        }
        func close() async { closes += 1 }
    }

    private let grid = URL(string: "https://grid.test")!
    private let portal = URL(string: "https://portal.test:8443/map")!
    private var installed: [HTTPCookie] = []

    private func account() -> GridAccount {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubGrid.self]
        return GridAccount(session: URLSession(configuration: config), service: "com.noesiis.nous.tests",
                           install: { self.installed.append($0) }, remove: { _ in })
    }

    private static func body(_ request: URLRequest) -> [String: Any] {
        guard let stream = request.httpBodyStream else { return [:] }
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n <= 0 { break }; data.append(buffer, count: n) }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// What the stub Grid does at each route.
    private struct GridPlan {
        var nonceStatus = 200
        var nonce = "abcDEF0123456789"
        var verifyStatus = 200
        var cookie = true
        var did = "did:noesis:human:w1"
        /// nil: the address the message named, in lower case, as the Grid does.
        var named: String?
        var error = "invalid_signature"
    }

    private func serve(_ plan: GridPlan) {
        StubGrid.requests = []
        StubGrid.answer = { request in
            if request.url?.path == "/api/v1/portal/auth/nonce" {
                return (plan.nonceStatus, [:], try! JSONSerialization.data(withJSONObject: ["nonce": plan.nonce]))
            }
            guard request.url?.path == "/api/v1/portal/auth/verify", request.httpMethod == "POST" else { return (404, [:], Data()) }
            let asked = ((Self.body(request)["message"] as? [String: Any])?["address"] as? String ?? "").lowercased()
            let headers = plan.cookie ? ["Set-Cookie": "noesis_portal_token=tokQR; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400"] : [:]
            // A refusal carries everything a sign-in does, so only the status tells them apart.
            var answer: [String: Any] = ["did": plan.did, "eth_address": plan.named ?? asked, "is_new": false]
            if plan.verifyStatus != 200 { answer["error"] = plan.error }
            return (plan.verifyStatus, headers, try! JSONSerialization.data(withJSONObject: answer))
        }
    }

    private var verifies: [URLRequest] { StubGrid.requests.filter { $0.url?.path == "/api/v1/portal/auth/verify" } }

    func testAWalletThatSignsIsSignedInAndTheGridGetsExactlyWhatWasSigned() async throws {
        serve(GridPlan())
        let account = account(), link = Link()
        let at = Date(timeIntervalSince1970: 1_796_803_200)
        await account.connectWalletByQR(grid: grid, portal: portal, link: link, now: { at })
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:w1"))
        XCTAssertEqual(account.wallet, "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed")
        XCTAssertEqual(account.qr, .idle)
        XCTAssertEqual(installed.map(\.value), ["tokQR"])
        XCTAssertEqual(link.closes, 1)
        let expected = SiweText(domain: "portal.test:8443", address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", uri: "https://portal.test:8443",
                                chainId: 1, nonce: "abcDEF0123456789", issuedAt: "2026-12-09T08:00:00.000Z")
        XCTAssertEqual(link.signed, [expected.text])
        let sent = Self.body(try XCTUnwrap(verifies.first))
        XCTAssertEqual(sent["signature"] as? String, link.signature)
        XCTAssertEqual(NSDictionary(dictionary: sent["message"] as? [String: Any] ?? [:]), NSDictionary(dictionary: expected.fields))
        XCTAssertEqual(verifies.count, 1)
    }

    func testCancelTakesTheCodeAwayAndClosesTheConnection() async {
        serve(GridPlan())
        let account = account(), link = Link()
        link.take = .hang
        let run = Task { await account.connectWalletByQR(grid: grid, portal: portal, link: link) }
        for _ in 0..<200 where account.qr != .scan(uri: "wc:test@2") { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(account.qr, .scan(uri: "wc:test@2"))
        // A second start while one runs does nothing.
        let second = Link()
        await account.connectWalletByQR(grid: grid, portal: portal, link: second)
        XCTAssertEqual(second.closes, 0)
        account.cancelWalletQR()
        await run.value
        XCTAssertEqual(account.qr, .idle)
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertEqual(link.closes, 1)
        XCTAssertTrue(installed.isEmpty)
    }

    func testNoWalletInTimeFailsAndClosesTheConnection() async {
        serve(GridPlan())
        let account = account(), link = Link()
        link.signing = .hang
        await account.connectWalletByQR(grid: grid, portal: portal, link: link, timeout: .milliseconds(150))
        XCTAssertEqual(account.qr, .failed("No wallet finished the sign-in in five minutes."))
        XCTAssertEqual(account.state, .signedOut)
        XCTAssertEqual(link.closes, 1)
        XCTAssertTrue(verifies.isEmpty)
    }

    func testTheGridsRefusalsAreSaidInWords() {
        XCTAssertEqual(WalletQR.refusal(status: 401, error: "siwe_domain_mismatch"), "This Grid does not accept wallet sign-ins for this Portal address.")
        XCTAssertEqual(WalletQR.refusal(status: 401, error: "nonce_expired"), "The sign-in took too long. Try again.")
        XCTAssertEqual(WalletQR.refusal(status: 502, error: nil), "The Grid answered 502.")
    }

    /// P-WALLETQR-02 on generated runs: every way the wallet and the Grid can answer.
    func testSignedInOnlyWhenTheGridAcceptedTheSignatureOfTheAskedWallet() async {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
        let runs = Int(ProcessInfo.processInfo.environment["NOUS_TEST_RUNS"] ?? "") ?? 1000
        print("[WalletQRTests] NOUS_TEST_SEED=\(seed) runs=\(runs)")
        var gen = BrainChoiceTests.Gen(state: seed)
        func chance(_ percent: Int) -> Bool { Int.random(in: 0..<100, using: &gen) < percent }
        let hexDigits = Array("0123456789abcdefABCDEF")
        var signedIn = 0
        for run in 0..<runs {
            let link = Link()
            var plan = GridPlan()
            var good = true
            if chance(8) { link.open = .refuse; good = false }
            if chance(8) { link.take = .refuse; good = false }
            link.address = "0x" + String((0..<40).map { _ in hexDigits.randomElement(using: &gen)! })
            if chance(6) { link.address = ["", "0x12", String(link.address.dropFirst(2)), link.address + "0"].randomElement(using: &gen)!; good = false }
            link.chain = [1, 10, 137, 8453, Int.random(in: 1..<Int(Int32.max), using: &gen)].randomElement(using: &gen)!
            if chance(8) { plan.nonceStatus = [404, 500, 503].randomElement(using: &gen)!; good = false }
            if chance(6) { plan.nonce = ["", "short", "has space 12345", "ünïcode12345"].randomElement(using: &gen)!; good = false }
            if chance(8) { link.signing = .refuse; good = false }
            if chance(6) { link.signature = ["", "0x", "signed", "0x" + String(repeating: "1b", count: 64)].randomElement(using: &gen)!; good = false }
            if chance(12) { plan.verifyStatus = [400, 401, 500, 503].randomElement(using: &gen)!; plan.error = ["invalid_signature", "nonce_expired", "siwe_domain_mismatch", "x"].randomElement(using: &gen)!; good = false }
            if chance(6) { plan.cookie = false; good = false }
            if chance(6) { plan.did = ""; good = false }
            if chance(6) { plan.named = "0x" + String(repeating: "9", count: 40); good = false }
            serve(plan)
            installed = []
            let account = account()
            await account.connectWalletByQR(grid: grid, portal: portal, link: link)
            let note = "seed \(seed) run \(run)"
            XCTAssertEqual(link.closes, 1, note)
            if good {
                signedIn += 1
                XCTAssertEqual(account.state, .signedIn(did: plan.did), note)
                XCTAssertEqual(account.wallet?.lowercased(), link.address.lowercased(), note)
                XCTAssertEqual(account.wallet, EthAddress.checksum(link.address), note)
                XCTAssertEqual(installed.map(\.value), ["tokQR"], note)
                XCTAssertEqual(account.qr, .idle, note)
            } else {
                XCTAssertEqual(account.state, .signedOut, note)
                XCTAssertNil(account.wallet, note)
                XCTAssertTrue(installed.isEmpty, note)
                guard case .failed(let why) = account.qr, !why.isEmpty else { XCTFail("\(note): \(account.qr)"); continue }
            }
            // The Grid is asked to check at most once, and only a well-formed signature over the text the wallet was shown.
            XCTAssertLessThanOrEqual(verifies.count, 1, note)
            if let request = verifies.first {
                let sent = Self.body(request)
                XCTAssertEqual(sent["signature"] as? String, link.signature, note)
                XCTAssertTrue(WalletQR.isSignature(link.signature), note)
                let m = sent["message"] as? [String: Any] ?? [:]
                let rebuilt = SiweText(domain: m["domain"] as? String ?? "", address: m["address"] as? String ?? "", uri: m["uri"] as? String ?? "",
                                       chainId: m["chainId"] as? Int ?? -1, nonce: m["nonce"] as? String ?? "", issuedAt: m["issuedAt"] as? String ?? "")
                XCTAssertEqual(link.signed, [rebuilt.text], note)
                XCTAssertEqual(m["nonce"] as? String, plan.nonce, note)
                XCTAssertEqual(m["address"] as? String, EthAddress.checksum(link.address), note)
            }
        }
        XCTAssertGreaterThan(signedIn, runs / 20, "the generator must reach the signed-in case")
        XCTAssertLessThan(signedIn, runs, "and the refused ones")
    }
}
