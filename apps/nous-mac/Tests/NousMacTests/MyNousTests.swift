import SwiftUI
import Foundation
import XCTest
@testable import NousMac

@MainActor
final class MyNousTests: XCTestCase {
    private let grid = URL(string: "https://grid.test")!
    private let seed = UInt64(ProcessInfo.processInfo.environment["MYNOUS_TEST_SEED"] ?? "") ?? 580931
    private let runs = 1_000

    // P-MACGRID-01
    func testGridSelectionFeedsTheExplorer() {
        print("[P-MACGRID-01] seed=\(seed) sequences=\(runs)")
        var generator = HelpMenuTests.Gen(state: seed)
        let worlds: [String] = ["Genesis", "Moon", "Mars"]
        XCTAssertEqual(DesktopGrid.allCases.map(\.rawValue), worlds)
        for _ in 0..<runs {
            var selection = DesktopGrid.genesis
            let binding = Binding(get: { selection }, set: { selection = $0 })
            XCTAssertEqual(selection.rawValue, "Genesis")
            for _ in 0..<Int.random(in: 1...30, using: &generator) {
                let name = worlds.randomElement(using: &generator)!
                GridPicker(selection: binding).selection = DesktopGrid(rawValue: name)!
                XCTAssertEqual(GridPicker(selection: binding).selection.rawValue, name)
                XCTAssertEqual(selection.hasCivicSections, name == "Genesis")
            }
        }
    }

    private func response(_ status: Int, _ json: [String: Any]) -> MyNousService.Reply {
        (status, try! JSONSerialization.data(withJSONObject: json))
    }

    // P-MACMYNOUS-01
    func testFilingUsesOnlyTheSuccessfullyClaimedNousAndSession() async {
        print("[P-MACMYNOUS-01] seed=\(seed) sequences=\(runs)")
        var g = HelpMenuTests.Gen(state: seed)
        for _ in 0..<runs {
            let did = "did:noesis:nous:\(HelpMenuTests.randomLabel(&g))"
            let human = "did:noesis:human:\(HelpMenuTests.randomLabel(&g))"
            let owner = MyNousService.Session(did: human, grid: grid)
            let other = MyNousService.Session(did: human + ":other", grid: grid)
            var current: MyNousService.Session? = owner
            let key = String(repeating: "a", count: 43)
            let path = "/api/v1/portal/nous/\(did)"
            let attempts = Int.random(in: 1...6, using: &g)
            for _ in 0..<attempts {
                let claim = Int.random(in: 0...11, using: &g)
                var calls: [String] = []
                current = owner
                let service = MyNousService(session: owner, currentSession: { current }) { method, route, body in
                    XCTAssertEqual(method, "POST")
                    calls.append(route)
                    if calls.count == 2 {
                        XCTAssertEqual(body?["brain_public_key_x"] as? String, key)
                        return self.response(201, ["status": "requested", "request_id": "test"])
                    }
                    if claim == 4 { current = other }
                    if claim == 5 { current = nil }
                    if claim == 6 { return nil }
                    if claim == 7 { return (200, Data("invalid JSON".utf8)) }
                    if claim == 9 { withUnsafeCurrentTask { $0?.cancel() } }
                    if claim == 10 { return self.response(401, ["error": "immigration_required"]) }
                    if claim == 11 { return self.response(401, ["error": "not_authenticated"]) }
                    return self.response(
                        claim == 1 ? 403 : 200,
                        ["ok": claim != 2, "human_did": claim == 8 ? other.did : human,
                         "nous_did": claim == 3 ? did + ":other" : did]
                    )
                }
                let result = await Task { await service.file(did: did, publicKey: key) }.value
                let succeeded = (try? result.get()) != nil
                XCTAssertEqual(succeeded, claim == 0, "seed=\(seed) claim=\(claim)")
                if case .failure(let reason) = result {
                    XCTAssertEqual(reason.needsCitizenship, claim == 10, "seed=\(seed) claim=\(claim)")
                }
                XCTAssertEqual(calls, claim == 0 ? [path + "/claim", path + "/registration"] : [path + "/claim"],
                               "seed=\(seed) claim=\(claim)")
            }
        }
    }

    // P-MACMYNOUS-02
    func testOnlyTheCurrentAccountCanPublishAnOverview() async {
        print("[P-MACMYNOUS-02] seed=\(seed) sequences=\(runs)")
        var g = HelpMenuTests.Gen(state: seed)
        for _ in 0..<runs {
            let human = "did:noesis:human:\(HelpMenuTests.randomLabel(&g))"
            let did = "did:noesis:nous:\(HelpMenuTests.randomLabel(&g))"
            let owner = MyNousService.Session(did: human, grid: grid)
            let other = MyNousService.Session(did: human + ":other", grid: grid)
            let renewed = MyNousService.Session(did: human, grid: grid)
            let wrongOwner = Bool.random(using: &g)
            let hasOwned = Bool.random(using: &g)
            let hasLegacy = Bool.random(using: &g)
            let legacyFails = Bool.random(using: &g)
            let switchAt = Int.random(in: 0...3, using: &g)
            var current: MyNousService.Session? = owner
            let service = MyNousService(session: owner, currentSession: { current }) { method, route, _ in
                XCTAssertEqual(method, "GET")
                if route == "/api/v1/portal/me/overview" {
                    if switchAt == 1 { current = other }
                    return self.response(200, [
                        "human_did": wrongOwner ? other.did : human,
                        "nous": hasOwned ? [["nous_did": did, "grid_id": "genesis", "civic_status": "active"]] : [],
                        "registrations": [[
                            "request_id": "r1", "nous_did": did, "nous_type": "A", "target_grid": "genesis",
                            "status": "requested", "filed_tick": 5,
                        ]],
                    ])
                }
                XCTAssertEqual(route, "/api/v1/portal/human/me/nous")
                if switchAt == 2 { current = nil }
                if legacyFails { return self.response(503, ["error": "unavailable"]) }
                return self.response(200, ["nous": hasLegacy ? ["did": did, "name": "Legacy", "region": "Genesis"] : NSNull()])
            }
            let result = try? await service.load().get()
            if switchAt == 3 { current = renewed }
            let visible = result?.visible(for: current)
            let accepted = !wrongOwner && (switchAt == 0 || (hasOwned && switchAt == 2))
            XCTAssertEqual(visible != nil, accepted, "seed=\(seed) switchAt=\(switchAt)")
            if accepted {
                XCTAssertEqual(visible?.owned.map(\.did), hasOwned ? [did] : [])
                XCTAssertEqual(visible?.legacy?.did, !hasOwned && !legacyFails && hasLegacy ? did : nil)
                XCTAssertEqual(visible?.legacyLookupFailed, !hasOwned && legacyFails)
                XCTAssertEqual(visible?.registrations.map(\.nousDID), [did])
            }
        }
    }
}

extension MyNousTests {
    // P-MYNCTRL-01
    func testProcessConsent() async {
        print("[P-MYNCTRL-01] seed=\(seed) sequences=\(runs)")
        var random = HelpMenuTests.Gen(state: seed)
        for _ in 0..<runs {
            var consent = ProcessConsent()
            var expected: ProcessCommand?
            for _ in 0..<32 {
                switch Int.random(in: 0...4, using: &random) {
                case 0:
                    XCTAssertEqual(consent.confirm(), expected)
                    expected = nil
                case 1:
                    consent.cancel()
                    expected = nil
                default:
                    let command = ProcessCommand.allCases.randomElement(using: &random)!
                    consent.request(command)
                    expected = expected ?? command
                }
                XCTAssertEqual(consent.pending, expected)
            }
        }
    }

    func testLocalCommands() async {
        XCTAssertEqual(DesktopCommand.parse(" Please restart your Brain. "), .process(.restart))
        XCTAssertEqual(DesktopCommand.parse("Open Grid Access"), .detail(.grid))
        XCTAssertEqual(DesktopCommand.parse("Show my works"), .detail(.works))
        XCTAssertNil(DesktopCommand.parse("Do not stop the Brain"))
        XCTAssertNil(DesktopCommand.parse("Stop the Brain and delete all memories"))
    }
}

extension MyNousTests {
    func testOverviewGuidanceKeepsDiscussionSeparate() async {
        let topic = DiscussionTopic.pane(.myNous).context
        XCTAssertTrue(topic.contains("Activity & registration"))
        XCTAssertTrue(topic.contains("separately in Chat"))
        XCTAssertFalse(topic.contains("My Nous chat"))
        XCTAssertNotEqual(topic, DiscussionTopic.pane(.chat).context)
    }

    // P-MYNAV-01
    func testMyNousToolbarOpensSeparatePanes() async {
        let expected: [Pane] = [.myNous, .profile, .memory, .wiki, .skills, .connectors, .localAI, .logs, .config]
        XCTAssertEqual(MyNousNavigation.destinations, expected)
        print("[P-MYNAV-01] seed=\(seed) cases=\(runs)")
        var random = HelpMenuTests.Gen(state: seed)
        for _ in 0..<runs {
            var pane = Pane.myNous
            var detail = ([nil] + Pane.allCases.map(Optional.some)).randomElement(using: &random)!
            let nav = MyNousNavigation(pane: Binding(get: { pane }, set: { pane = $0 }),
                                       detail: Binding(get: { detail }, set: { detail = $0 }))
            let destination = Pane.allCases.randomElement(using: &random)!
            nav.select(destination)
            XCTAssertEqual(pane, destination)
            XCTAssertNil(detail)
            XCTAssertEqual(DiscussionTopic.pane(detail ?? pane), .pane(destination))
        }
    }

    // P-MYNAV-02
    func testMyNousToolbarPagesReturnToOverview() async {
        print("[P-MYNAV-02] seed=\(seed) sequences=\(runs)")
        var random = HelpMenuTests.Gen(state: seed)
        let pages: [Pane] = [.profile, .memory, .wiki, .skills, .connectors, .localAI, .logs, .config]
        let otherPanes = Pane.allCases.filter { !pages.contains($0) }
        for _ in 0..<runs {
            var pane = Pane.myNous
            var detail: Pane?
            let nav = MyNousNavigation(pane: Binding(get: { pane }, set: { pane = $0 }),
                                       detail: Binding(get: { detail }, set: { detail = $0 }))
            for other in otherPanes.shuffled(using: &random) {
                pane = other
                XCTAssertFalse(nav.canGoBack, other.title)
                nav.goBack()
                XCTAssertEqual(pane, other)
            }
            pane = .myNous
            for page in pages.shuffled(using: &random) {
                detail = ([nil] + Pane.allCases.map(Optional.some)).randomElement(using: &random)!
                nav.select(page)
                XCTAssertTrue(nav.canGoBack, page.title)
                nav.goBack()
                XCTAssertEqual(pane, .myNous)
                XCTAssertNil(detail)
                XCTAssertFalse(nav.canGoBack)
            }
        }
    }
}
