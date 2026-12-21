import XCTest
@testable import NousMac

final class HearingDisclosureTests: XCTestCase {
    private let did = "did:noesis:nous:hearing"
    private func snapshot(paused: Bool = false, revision: Int64 = 7) throws -> AutonomySnapshot {
        try JSONDecoder().decode(AutonomySnapshot.self, from: JSONSerialization.data(withJSONObject: [
            "did": did, "mode": "automatic", "configured": true, "paused": paused, "revision": revision, "status": "ready"
        ]))
    }
    func testExactIndependentPositionAndApprovalScope() throws {
        let bill = HearingReview.Job.Proposal.Candidate.Bill(title: "Open deck", body_text: "public bill")
        let projection = HearingReview.Job.Proposal(candidate: .init(bill: bill, opened_tick: 20, deadline_tick: 30, closed_tick: nil), hearing_sha256: String(repeating: "a", count: 64))
        let job = HearingReview.Job(kind: "argument", operation_key: "11111111-1111-4111-8111-111111111111", proposal: projection, state: "review", revision: 7, choice: "oppose")
        let review = HearingReview(did: did, revision: 7, jobs: [job])
        XCTAssertEqual(job.publicText, "I oppose this exact bill as written.")
        let scope = try snapshot()
        XCTAssertNotNil(review.approval(job, approved: true, for: scope))
        XCTAssertNil(review.approval(job, approved: true, for: try snapshot(paused: true)))
        XCTAssertNil(review.approval(job, approved: true, for: try snapshot(revision: 8)))
        let altered = HearingReview.Job(kind: job.kind, operation_key: job.operation_key, proposal: job.proposal, state: job.state, revision: job.revision, choice: "support")
        XCTAssertNil(review.approval(altered, approved: true, for: scope))
        let approval = try XCTUnwrap(review.approval(job, approved: true, for: scope))
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(approval)) as? [String: Any]
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), Set(["did", "revision", "operation_key", "hearing_sha256", "approve"]))
    }
}
