import XCTest
@testable import NousMac

final class DurableTelosTests: XCTestCase {
    /// P-DURTELOS-04: the UI captures exact revision and ID once; retry encodes the same request.
    func testGeneratedOwnerCommandsCarryStableIdentityAndRevision() throws {
        var seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "1729") ?? 1729
        let runs = Int(ProcessInfo.processInfo.environment["NOUS_TEST_RUNS"] ?? "1000") ?? 1000
        print("P-DURTELOS-04 Swift seed=\(seed) cases=\(runs)")
        func next() -> Int { seed = seed &* 6364136223846793005 &+ 1; return Int(seed % 50000) }
        for _ in 0..<runs {
            let seq = next() + 1, goalRevision = next() + 1, profileRevision = next()
            let goal = TelosProfile.Goal(id: "g-\(seq)", sequence: seq, revision: goalRevision, description: "Same title",
                                         goalType: "short_term", priority: 0.5, status: "active", purpose: "Same title",
                                         author: "operator", audience: "private", blockedReason: nil)
            let profile = TelosProfile(did: "did:noesis:nous:test-\(next())", revision: profileRevision, goals: [goal])
            let command = TelosCommand.change("edit", in: profile, goal: goal, description: "Renamed \(next())", priority: Double(next() % 101) / 100)
            let raw = try JSONEncoder().encode(command)
            let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            XCTAssertEqual(encoded["goal_id"] as? String, goal.id)
            XCTAssertEqual(encoded["expected_goal_revision"] as? Int, goalRevision)
            XCTAssertEqual(encoded["expected_revision"] as? Int, profileRevision)
            XCTAssertEqual(encoded["did"] as? String, profile.did)
            XCTAssertNil(encoded["goal_type"])
            XCTAssertEqual(try JSONDecoder().decode(TelosCommand.self, from: raw), command)
            let second = try JSONSerialization.jsonObject(with: JSONEncoder().encode(command)) as? [String: Any]
            XCTAssertEqual(second?["request_id"] as? String, encoded["request_id"] as? String)
            let drop = TelosCommand.change("dismiss", in: profile, goal: goal)
            XCTAssertNotEqual(drop.requestID, command.requestID)
            XCTAssertNil(drop.description)
            XCTAssertNil(drop.priority)
        }
    }
}
