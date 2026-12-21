import XCTest
import CryptoKit
@testable import NousMac

final class CivicDeclarationApprovalTests: XCTestCase {
    private let did="did:noesis:fixture"
    private let civic="did:civic:noesis:fixture"
    private let accused="did:civic:noesis:accused"
    private let listing="11111111-1111-4111-8111-111111111111"
    private let escrow="22222222-2222-4222-8222-222222222222"
    private let bid="33333333-3333-4333-8333-333333333333"
    private func decode<T: Decodable>(_ object: [String:Any],_ type:T.Type) throws -> T {
        try JSONDecoder().decode(type,from:JSONSerialization.data(withJSONObject:object))
    }
    private func snapshot(actor:Bool=true,revision:Bool=true,active:Bool=true) throws -> AutonomySnapshot {
        try decode(["did":actor ? did:"different","revision":revision ? 7:8,"configured":true,"mode":"automatic","paused":!active,"status":"ready"],AutonomySnapshot.self)
    }
    private func digest(_ source:String) -> String { SHA256.hash(data:Data(source.utf8)).map { String(format:"%02x",$0) }.joined() }
    private func sale(confirmed:Bool=false) -> String {
        "{\"listing_id\":\"\(listing)\",\"escrow_id\":\"\(escrow)\",\"bid_id\":\"\(bid)\",\"title\":\"Test / quote \\\"\",\"description\":\"한글\",\"buyer_civic_did\":\"\(civic)\",\"seller_civic_did\":\"\(accused)\",\"seller_business_did\":\"business\",\"party\":\"buyer\",\"amount_wei\":\"250\",\"accepted_at_tick\":50,\"buyer_confirmed\":\(confirmed),\"seller_confirmed\":false,\"irs_fee_bps\":100,\"settlement_timeout_ticks\":100,\"zone_parcel_id\":null,\"zone_tax_bps\":0,\"zone_tax_wei\":\"0\"}"
    }
    private func market(exact:Bool=true,confirmed:Bool=false,expired:Bool=false) throws -> MarketReview {
        let source=sale(confirmed:confirmed)
        let record=try JSONSerialization.jsonObject(with:Data(source.utf8))
        return try decode(["did":did,"revision":7,"observation":["market_cas_version":1,"civic_did":civic,"lifetime_tick":expired ? 151:100,"sales":[["sale":record,"sale_sha256":exact ? digest(source):String(repeating:"f",count:64)]],"count":1],"pending":NSNull()],MarketReview.self)
    }
    private func complaint(exact:Bool=true) throws -> (ComplaintReview, ComplaintSelection) {
        let selection=ComplaintSelection(accused_civic_did:accused,cited_law_id:listing,evidence_event_ids:[1,4])
        let ids=[["id":1,"event_hash":String(repeating:"a",count:64)],["id":4,"event_hash":String(repeating:"b",count:64)]]
        let raw=try JSONSerialization.jsonObject(with:JSONEncoder().encode(selection))
        let sourceData=try JSONSerialization.data(withJSONObject:["selection":raw,"complainant":civic,"law":["law":["id":listing,"status":"active"]],"evidence":ids])
        let source=try XCTUnwrap(String(data:sourceData,encoding:.utf8))
        return (try decode(["did":did,"revision":7,"observation":["civic_cas_version":1,"civic_did":civic,"lifetime_tick":50,"candidate":["source_json":source,"source_sha256":exact ? digest(source):String(repeating:"f",count:64)]]],ComplaintReview.self),selection)
    }
    // P-MACCIVIC-01: generated exact current private source, actor, revision, and explicit declaration.
    func testGeneratedExactGrant() throws {
        let seed=UInt64(ProcessInfo.processInfo.environment["PBT_SEED"] ?? "1729") ?? 1729
        let cases=Int(ProcessInfo.processInfo.environment["PBT_CASES"] ?? "1000") ?? 1000
        print("P-MACCIVIC-01 seed=\(seed) cases=\(cases)")
        var rng=seed
        for _ in 0..<cases {
            rng=rng &* 6364136223846793005 &+ 1442695040888963407
            let bits=rng>>32, actor=bits&1 != 0, rev=bits&2 != 0, active=bits&4 != 0, exact=bits&8 != 0
            let confirmed=bits&16 != 0, expired=bits&32 != 0, dispute=bits&64 != 0
            let current=try snapshot(actor:actor,revision:rev,active:active)
            let m=try market(exact:exact,confirmed:confirmed,expired:expired)
            let approved=MarketGrant.make(review:m,card:m.observation.sales[0],declaration:dispute ? .dispute:.delivery,snapshot:current)
            XCTAssertEqual(approved != nil,actor&&rev&&active&&exact && !expired && (dispute || !confirmed))
            if let approved { let data=try XCTUnwrap(approved.body); let round=try JSONDecoder().decode(MarketGrant.self,from:data); XCTAssertEqual(approved,round) }
            let (c,selected)=try complaint(exact:exact)
            XCTAssertEqual(c.approval(for:current,selection:selected) != nil,actor&&rev&&active&&exact)
            let changed=ComplaintSelection(accused_civic_did:accused,cited_law_id:listing,evidence_event_ids:[1,2])
            XCTAssertNil(c.approval(for:current,selection:changed))
        }
    }
}
