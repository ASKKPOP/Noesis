import XCTest
@testable import NousMac

final class AutonomyTests: XCTestCase {
    func testLegacySnapshotDoesNotPresentItsStoredDefaultAsEffective() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":1,"mode":"automatic","paused":false,
         "configured":false,"status":"choose_mode"}
        """)
        XCTAssertNil(snapshot.effectiveMode)
        XCTAssertEqual(snapshot.statusLabel, "Choose an automation mode")
    }

    func testApprovalCarriesTheIdentityRevisionAndOnlyTheDisplayedProposal() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":16777217,"mode":"confirm","paused":false,
         "configured":true,"status":"awaiting_approval","proposal":{"id":"task-a",
         "summary":"Compare the Grid records","expires_tick":25}}
        """)
        let proposal = try XCTUnwrap(snapshot.proposal)
        let change = AutonomyChange.approve(proposal.id)
        let payload = try JSONEncoder().encode(change.command(for: snapshot))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: payload) as? NSDictionary)
        XCTAssertEqual(object, ["did": "did:noesis:nous:demo", "revision": 16777217, "approve": "task-a"] as NSDictionary)
        XCTAssertEqual(proposal.expiresTick, 25)
        XCTAssertEqual(change.path, "/local/autonomy")
    }

    func testOrdersUseTheBrainLimitForScalarCount() {
        XCTAssertNil(AutonomyChange.orderGoal(" \n "))
        XCTAssertEqual(AutonomyChange.orderGoal("  Compare the records\n"), "Compare the records")
        // One displayed grapheme with two scalars. The HTTP contract counts the scalars.
        let atLimit = String(repeating: "e\u{301}", count: 250)
        XCTAssertEqual(AutonomyChange.orderGoal(atLimit), atLimit)
        XCTAssertNil(AutonomyChange.orderGoal(atLimit + "x"))
        XCTAssertEqual(AutonomyChange.order("Compare the records").path, "/local/autonomy/order")
    }

    private func decode(_ document: String) throws -> AutonomySnapshot {
        try JSONDecoder().decode(AutonomySnapshot.self, from: Data(document.utf8))
    }
}
