import XCTest
@testable import NousMac

final class PulseSocialTests: XCTestCase {
    // P-PULSE-02. Request, replace, cancel, confirm, switch sessions and replay.
    func testJoinConsent() {
        for seed: UInt64 in [57301, 57302] {
            print("[P-PULSE-02] seed=\(seed) sequences=1000")
            var random = HelpMenuTests.Gen(state: seed)
            for _ in 0..<1000 {
                let values = (0..<4).map { _ in String(random.next()) }
                let host = "https://" + values[0] + ".test"
                XCTAssertEqual(JoinConsent.origin(host + ":443/"), host)
                XCTAssertEqual(JoinConsent.origin(host + ":8080/"), host + ":8080")
                XCTAssertNil(JoinConsent.origin(host + "/other"))
                XCTAssertNil(JoinConsent.origin("http://" + values[0] + ".test"))
                var gate = JoinConsent()
                var expected: [String]?
                for _ in 0..<24 {
                    let pair = [values.randomElement(using: &random)!, values.randomElement(using: &random)!]
                    let request = JoinConsent.Request(owner: pair[0], community: pair[1])
                    if Bool.random(using: &random) {
                        gate.pending = request
                        expected = pair
                    } else {
                        let confirmed = Bool.random(using: &random)
                        XCTAssertEqual(gate.decide(request, confirmed: confirmed), confirmed && expected == pair)
                        expected = nil
                        XCTAssertFalse(gate.decide(request, confirmed: true))
                    }
                }
            }
        }
    }
}

extension PulseSocialTests {
    // P-PULSE-05. A changed room or sign-in cancels sharing, even when switching back.
    @MainActor func testRoomSharing() {
        for seed: UInt64 in [816, 817] {
            print("[P-PULSE-05] seed=\(seed) sequences=1000")
            var random = HelpMenuTests.Gen(state: seed)
            for _ in 0..<1000 {
                let sessions = (0..<2).map { _ in MyNousService.Session(did: "owner", grid: URL(string: "https://grid.test")!) }
                let a = "A_-" + String(random.next())
                let b = "B" + String(repeating: "a", count: 63)
                let rooms = [a, b, "", a + "/", b + "x", a + "\n", "👋"]
                var share = RoomSharing()
                var active: (Int, Int)?
                for _ in 0..<24 {
                    let i = Int.random(in: rooms.indices, using: &random)
                    let j = Int.random(in: sessions.indices, using: &random)
                    let action = Int.random(in: 0...3, using: &random)
                    if action == 0 {
                        share.start(room: rooms[i], session: sessions[j])
                        active = i <= 1 ? (i, j) : nil
                    } else if action == 1 {
                        share.stop()
                        active = nil
                    } else {
                        share.reconcile(room: rooms[i], session: sessions[j])
                        if active?.0 != i || active?.1 != j { active = nil }
                    }
                    XCTAssertEqual(share.room, active.map { rooms[$0.0] })
                }
            }
        }
    }
}
