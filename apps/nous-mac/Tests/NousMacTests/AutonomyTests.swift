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

    func testResearchGrantIsAnExplicitIdentityAndRevisionScopedCommand() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":7,"mode":"automatic","paused":false,
         "configured":true,"status":"ready","public_research":false}
        """)
        XCTAssertEqual(snapshot.publicResearch, false)
        let change = AutonomyChange.publicResearch(true)
        XCTAssertEqual(change.path, "/local/autonomy/research")
        let data = try JSONEncoder().encode(change.command(for: snapshot))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)
        XCTAssertEqual(object, ["did": snapshot.did, "revision": 7, "enabled": true] as NSDictionary)
    }

    func testSnapshotDecodesPlanResearchAndPeerEvidence() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":7,"mode":"automatic","paused":false,
         "configured":true,"status":"ready","public_research":true,"public_topic":"Protocol standards",
         "plan_progress":{"completed":1,"total":3},
         "public_research_activity":{"topic":"Protocol standards","phase":"complete","retrieved_sources":2,
         "candidate_count":3,"findings":[{"quote":"Public evidence","url":"https://www.w3.org/TR/prov-o/"}],
         "comparison":{"summary":"Overlap only","shared_terms":["protocol"],"source_specific_terms":[]}},
         "peer_activity":{"status":"linked","peer":"did:civic:genesis:0002","goal":"Check the clock","card_id":"card"}}
        """)
        XCTAssertEqual(snapshot.planProgress?.completed, 1)
        XCTAssertEqual(snapshot.publicResearchActivity?.findings?.first?.url.host, "www.w3.org")
        XCTAssertEqual(snapshot.publicResearchActivity?.comparison?.sharedTerms, ["protocol"])
        XCTAssertEqual(snapshot.peerActivity?.statusLabel, "Work Card linked")
        XCTAssertEqual(AutonomyChange.publicTopic("Protocol standards").path, "/local/autonomy/research-topic")
    }

    private func decode(_ document: String) throws -> AutonomySnapshot {
        try JSONDecoder().decode(AutonomySnapshot.self, from: Data(document.utf8))
    }
}
