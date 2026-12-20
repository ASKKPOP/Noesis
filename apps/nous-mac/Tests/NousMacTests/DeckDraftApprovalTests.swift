import XCTest
@testable import NousMac

final class DeckDraftApprovalTests: XCTestCase {
    func testOnlyExactCurrentIndependentReviewCanApproveDisclosure() throws {
        let did = "did:noesis:nous:fixture"
        let key = "11111111-1111-4111-8111-111111111111"
        let hash = String(repeating: "a", count: 64)
        let review = DeckDraftReview(did: did, revision: 1, draft: .init(operation_key: key,
            proposal: .init(candidate: .init(grid_name: "genesis", deck: 2, missing_rooms: ["genesis:residential:0025"],
                                                title: "Open crew-built deck 2", body: "{\"action\":\"open_deck\",\"deck\":2}", category: "zoning"),
                            candidate_sha256: hash), state: "review", revision: 1))
        let seed = UInt64(ProcessInfo.processInfo.environment["PBT_SEED"] ?? "1729") ?? 1729
        let cases = Int(ProcessInfo.processInfo.environment["PBT_CASES"] ?? "1000") ?? 1000
        print("[P-DECKDRAFT-02] seed=\(seed) cases=\(cases)")
        var random = seed
        func next() -> UInt64 {
            random = random &* 6364136223846793005 &+ 1442695040888963407
            return random >> 32
        }
        for _ in 0..<cases {
            let revision = Int(next() % 3)
            let identity = next() % 2 == 0 ? did : "did:noesis:nous:other"
            let paused = next() % 2 == 0
            let bytes = try JSONSerialization.data(withJSONObject: ["did":identity,"revision":revision,"mode":"automatic","configured":true,"paused":paused,"status":"ready"])
            let snapshot = try JSONDecoder().decode(AutonomySnapshot.self, from: bytes)
            let approval = review.approval(for:snapshot, approved:true)
            XCTAssertEqual(approval != nil, revision==1 && identity==did && !paused)
            if let approval {
                let payload = try XCTUnwrap(JSONSerialization.jsonObject(with:JSONEncoder().encode(approval)) as? [String:Any])
                XCTAssertEqual(Set(payload.keys), Set(["did","revision","operation_key","candidate_sha256","approve"]))
                XCTAssertEqual(payload["operation_key"] as? String,key)
                XCTAssertEqual(payload["candidate_sha256"] as? String,hash)
            }
        }
    }
}
