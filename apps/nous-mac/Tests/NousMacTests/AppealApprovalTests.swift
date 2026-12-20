import XCTest
import CryptoKit
@testable import NousMac

final class AppealApprovalTests: XCTestCase {
    private let did = "did:noesis:nous:fixture"
    private let sanction = "11111111-1111-4111-8111-111111111111"
    private let charge = "22222222-2222-4222-8222-222222222222"
    private let trial = "33333333-3333-4333-8333-333333333333"
    private let law = "44444444-4444-4444-8444-444444444444"
    private let key = UUID(uuidString: "55555555-5555-4555-8555-555555555555")!
    private let grounds = "Exact private grounds."
    private func decode<T: Decodable>(_ value: [String: Any], _: T.Type) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: value))
    }
    private func snapshot(revision: Int64 = 7, paused: Bool = false, identity: String? = nil) throws -> AutonomySnapshot {
        try decode(["did":identity ?? did,"revision":revision,"configured":true,"mode":"automatic","paused":paused,"status":"ready"],AutonomySnapshot.self)
    }
    private func review(revision: Int64 = 7, identity: String? = nil, exact: Bool = true, pending: [String:Any]? = nil) throws -> AppealReview {
        let card: [String:Any] = ["sanction_id":sanction,"charge_id":charge,"trial_case_id":trial,"sanction_type":"warning","alleged_law_id":law,"executed_tick":50]
        let canon="{\"sanction_id\":\"\(sanction)\",\"charge_id\":\"\(charge)\",\"trial_case_id\":\"\(trial)\",\"sanction_type\":\"warning\",\"alleged_law_id\":\"\(law)\",\"executed_tick\":50}"
        let hash = SHA256.hash(data:Data(canon.utf8)).map { String(format:"%02x",$0) }.joined()
        return try decode(["did":identity ?? did,"revision":revision,"observation":["appeal_cas_version":1,"civic_did":"did:civic:fixture","lifetime_tick":100,"sanctions":[["sanction":card,"sanction_sha256":exact ? hash : String(repeating:"a",count:64)]],"count":1],"pending":pending.map{$0 as Any} ?? NSNull()],AppealReview.self)
    }
    func testExactPrivateGrantAndPendingReapproval() throws {
        let current = try snapshot(), r = try review()
        let grant = try XCTUnwrap(r.approval(for:current,sanctionID:sanction,grounds:grounds,operationKey:key))
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with:JSONEncoder().encode(grant)) as? [String:Any])
        XCTAssertEqual(Set(obj.keys),Set(["did","revision","operation_key","sanction_id","expected_sanction_sha256","grounds"]))
        XCTAssertEqual(obj["grounds"] as? String,grounds)
        XCTAssertNil(r.approval(for:current,sanctionID:trial,grounds:grounds))
        XCTAssertFalse(grant.current(for:try snapshot(revision:8)))
        let sent = try review(revision:8,pending:["grant":obj,"phase":"sent"])
        let renewed = try XCTUnwrap(sent.approval(for:snapshot(revision:8),sanctionID:sanction,grounds:grounds))
        XCTAssertEqual(renewed.operationKey,grant.operationKey)
        XCTAssertNil(sent.approval(for:try snapshot(revision:8),sanctionID:sanction,grounds:"Changed"))
        XCTAssertNil(try review(revision:8,pending:["grant":obj,"phase":"hold"]).approval(for:snapshot(revision:8),sanctionID:sanction,grounds:grounds))
    }
    // P-MACAPPEAL-01: generated conditions exercise actual review and exact grant projection.
    func testGeneratedCurrentReview() throws {
        let seed=UInt64(ProcessInfo.processInfo.environment["PBT_SEED"] ?? "1729") ?? 1729
        let cases=Int(ProcessInfo.processInfo.environment["PBT_CASES"] ?? "1000") ?? 1000
        print("P-MACAPPEAL-01 seed=\(seed) cases=\(cases)")
        var rng=seed
        for _ in 0..<cases {
            rng = rng &* 6364136223846793005 &+ 1442695040888963407
            let bits=rng>>32, actor=bits&1 != 0, current=bits&2 != 0, active=bits&4 != 0, exact=bits&8 != 0, text=bits&16 != 0
            let r=try review(revision:current ? 7:8,identity:actor ? did:"other",exact:exact)
            let snap=try snapshot(paused:!active)
            XCTAssertEqual(r.approval(for:snap,sanctionID:sanction,grounds:text ? grounds:" ") != nil,actor&&current&&active&&exact&&text)
        }
    }
}
