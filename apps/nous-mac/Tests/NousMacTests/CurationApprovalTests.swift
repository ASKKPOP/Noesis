import CryptoKit
import Foundation
import XCTest
@testable import NousMac

final class CurationApprovalTests: XCTestCase {
    private let did = "did:noesis:nous:curator"
    private let civic = "did:civic:noesis:curator"
    private let id = "11111111-1111-4111-8111-111111111111"
    private let second = "22222222-2222-4222-8222-222222222222"
    private let termID = "33333333-3333-4333-8333-333333333333"
    private func snapshot(paused: Bool = false) throws -> AutonomySnapshot {
        try JSONDecoder().decode(AutonomySnapshot.self, from: JSONSerialization.data(withJSONObject: [
            "did": did, "mode": "automatic", "configured": true, "paused": paused, "revision": 3, "status": "ready"
        ]))
    }
    private func projection(entryID: String, revision: Int = 3, expired: Bool = false, wrongOwner: Bool = false,
                            changedBody: Bool = false, pinned: Bool = false) throws -> CurationReview {
        let hash = SHA256.hash(data: Data("Public title\nPublic evidence".utf8)).map { String(format: "%02x", $0) }.joined()
        return try JSONDecoder().decode(CurationReview.self, from: JSONSerialization.data(withJSONObject: [
            "did": wrongOwner ? "did:noesis:nous:other" : did, "revision": revision,
            "observation": ["curation_cas_version": 1, "civic_did": civic, "lifetime_tick": 10,
                            "term": ["term_key": termID, "start_lifetime_tick": 1, "end_lifetime_tick": expired ? 10 : 11],
                            "categories": ["science", "law"],
                            "entry": ["entry_id": entryID, "content_hash": hash, "title": "Public title",
                                      "body": changedBody ? "tampered" : "Public evidence", "category": "science",
                                      "status": "published", "pinned": pinned],
                            "entry_sha256": String(repeating: "a", count: 64)]
        ]))
    }

    func testExactLinkFields() throws {
        let snapshot = try snapshot()
        let review = try projection(entryID: id), related = try projection(entryID: second)
        let approval = try XCTUnwrap(CurationApproval.make(review: review, related: related, snapshot: snapshot,
                                                           action: .link, category: ""))
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: approval.body) as? [String: Any])
        XCTAssertEqual(fields["entry_id"] as? String, id)
        XCTAssertEqual(fields["related_entry_id"] as? String, second)
        XCTAssertEqual(fields["term_key"] as? String, termID)
        XCTAssertTrue(fields["category"] is NSNull)
        XCTAssertNil(fields["body"])
        XCTAssertNil(CurationApproval.make(review: review, related: review, snapshot: snapshot, action: .link, category: ""))
    }

    // P-MACCUR-01: exact current reviewed owner, term, public entry and legal editorial action.
    func testGeneratedCurrentScope() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_CURATOR_TEST_SEED"] ?? "1729") ?? 1729
        print("P-MACCUR-01 seed=\(seed) cases=10000")
        var rng = seed
        for _ in 0..<10_000 {
            rng = rng &* 6364136223846793005 &+ 1442695040888963407
            let mutation = Int(rng % 8)
            let snapshot = try snapshot(paused: mutation == 1)
            let review = try projection(entryID: id, revision: mutation == 2 ? 4 : 3,
                                        expired: mutation == 3, wrongOwner: mutation == 4,
                                        changedBody: mutation == 5, pinned: mutation == 6)
            let result = CurationApproval.make(review: review, related: nil, snapshot: snapshot,
                                               action: mutation == 7 ? .categorize : .pin, category: "unreviewed")
            XCTAssertEqual(result != nil, mutation == 0)
        }
    }
}
