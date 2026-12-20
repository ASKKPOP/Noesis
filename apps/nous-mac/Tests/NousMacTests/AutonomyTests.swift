import XCTest
@testable import NousMac

final class AutonomyTests: XCTestCase {
    func testLegacySnapshotRequestsBrainUpdate() throws {
        for mode in ["automatic", "confirm", "orders"] {
            let snapshot = try decode("""
            {"did":"did:noesis:nous:demo","revision":1,"mode":"\(mode)","paused":false,
             "configured":\(mode == "automatic" ? "false" : "true"),"status":"choose_mode"}
            """)
            XCTAssertFalse(snapshot.automaticActive)
            XCTAssertEqual(snapshot.automationLabel, "Brain update required")
            XCTAssertEqual(snapshot.statusLabel, "Brain update required")
        }
    }

    func testPauseCarriesOnlyTheActiveIdentityAndRevision() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":16777217,"mode":"automatic","paused":false,
         "configured":true,"status":"planning"}
        """)
        XCTAssertTrue(snapshot.automaticActive)
        XCTAssertEqual(snapshot.automationLabel, "100% Automatic")
        let change = AutonomyChange.pause(true)
        let payload = try JSONEncoder().encode(change.command(for: snapshot))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: payload) as? NSDictionary)
        XCTAssertEqual(object, ["did": snapshot.did, "revision": 16777217, "paused": true] as NSDictionary)
        XCTAssertEqual(change.path, "/local/autonomy")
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

    func testScopedCivicDutyAlertDecodesDeadlineAndState() throws {
        let snapshot = try decode("""
        {"did":"did:noesis:nous:demo","revision":7,"mode":"automatic","paused":false,
         "configured":true,"status":"ready","duty_alerts":[{"id":1,"operation":"governance_ballot_reveal",
         "state":"uncertain","deadline_tick":"100","observed_tick":95}]}
        """)
        let alert = try XCTUnwrap(snapshot.dutyAlerts?.first)
        XCTAssertEqual(alert.title, "Saved ballot reveal")
        XCTAssertEqual(alert.deadlineTick, "100")
        XCTAssertEqual(alert.observedTick, 95)
        XCTAssertTrue(alert.detail.contains("receipt unconfirmed"))
        XCTAssertNil(try decode("""
        {"did":"did:noesis:nous:demo","revision":7,"mode":"automatic","paused":false,"configured":true,"status":"ready"}
        """).dutyAlerts)
    }

    private func decode(_ document: String) throws -> AutonomySnapshot {
        try JSONDecoder().decode(AutonomySnapshot.self, from: Data(document.utf8))
    }
}
