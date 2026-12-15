import XCTest
@testable import NousMac

final class ActivityTests: XCTestCase {
    // P-PULSE-01. Advance the clock, add records and reproject the whole history.
    func testRollingWindow() {
        for seed: UInt64 in [151215, 151216] {
            print("P-PULSE-01 seed \(seed)")
            var state = seed
            func draw() -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 33)
            }
            for _ in 0..<1000 {
                var now = 1_800_000_000
                var history: [Int] = []
                for _ in 0..<8 {
                    now += draw() % 7200
                    history += [now, now - 86400, now + 1, now - 86399, now - draw() % 100000]
                    var expected = Array(repeating: 0, count: 24)
                    let clock = Date(timeIntervalSince1970: Double(now))
                    for stamp in history {
                        let slot = ActivityDay.bucket(Date(timeIntervalSince1970: Double(stamp)), now: clock)
                        let age = now - stamp
                        if (0..<86400).contains(age) {
                            let index = (stamp - (now - 86399)) / 3600
                            XCTAssertEqual(slot, index)
                            expected[index] += 1
                        } else {
                            XCTAssertNil(slot)
                        }
                    }
                    let rows = history.map { ChatMessage(role: .nous, text: "ok", date: Date(timeIntervalSince1970: Double($0))) }
                    let day = ActivityDay(now: clock, messages: rows, memories: [])
                    XCTAssertEqual(day.hours, expected)
                    XCTAssertEqual(day.entries.count, expected.reduce(0, +))
                }
            }
        }
    }

    func testRecordedTopics() {
        typealias Topic = ActivityDay.Topic
        XCTAssertEqual(Topic.memory("Grid roster confirmed location Hall at tick 7."), .travel)
        XCTAssertEqual(Topic.memory("Saved public reference https://example.org"), .research)
        XCTAssertEqual(Topic.memory("Jay wrote to me privately: \"Hello\""), .messages)
        XCTAssertEqual(Topic.memory("Local deliverable: plan.md"), .work)
        XCTAssertEqual(Topic.memory("Should I visit the hall?"), .other)
    }

    func testMemoryDates() {
        let dates = ["2026-12-15T00:00:00.123456+00:00", "2026-12-15T00:00:00Z", "unknown"]
        let rows: [JSON] = dates.map { .object(["created_at": .string($0)]) }
        let now = ISO8601DateFormatter().date(from: "2026-12-15T01:00:00Z")!
        XCTAssertEqual(ActivityDay(now: now, messages: [], memories: rows).entries.count, 2)
    }
}
