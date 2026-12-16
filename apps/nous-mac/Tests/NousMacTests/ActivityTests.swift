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

extension ActivityTests {
    // P-ACTIVITY-01 and P-ACTIVITY-02. Switch ranges over a moving clock and
    // change the live signals independently of the saved conversation.
    func testActivityTransitions() {
        let widths = [60: 1, 1800: 60, 3600: 120, 10800: 300, 86400: 3600]
        XCTAssertEqual(ActivityDay.Window.allCases.map(\.rawValue), widths.keys.sorted())
        for seed: UInt64 in [161201, 161202] {
            print("P-ACTIVITY-01 P-ACTIVITY-02 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            for _ in 0..<1000 {
                var clock = Date(timeIntervalSince1970: 1_800_000_000)
                var rows: [ChatMessage] = []
                for window in ActivityDay.Window.allCases {
                    let span = window.rawValue, width = widths[span]!
                    clock.addTimeInterval(Double(draw(span)))
                    let ages = [-1, 0, width - 1, width, span - 1, span, draw(span * 2)]
                    rows += ages.map { ChatMessage(role: .nous, text: "ok", date: clock.addingTimeInterval(-Double($0))) }
                    rows.append(ChatMessage(role: .human, text: "ok", date: clock))
                    let day = ActivityDay(now: clock, messages: rows, memories: [], window: window)
                    var counts = Array(repeating: 0, count: span / width)
                    var inputs = 0
                    for row in rows {
                        let offset = span - Int(clock.timeIntervalSince(row.date))
                        guard (1...span).contains(offset) else { continue }
                        if row.role == .human { inputs += 1 } else { counts[(offset - 1) / width] += 1 }
                    }
                    XCTAssertEqual(day.hours, counts)
                    XCTAssertEqual(day.entries.count, counts.reduce(0, +))
                    XCTAssertEqual(day.inputTokens, inputs * ChatContext.tokens(2))
                    XCTAssertEqual(day.outputTokens, day.entries.count * ChatContext.tokens(2))

                    let running = draw(2) == 1, reply = draw(2) == 1, stop = draw(2) == 1
                    let tool = draw(2) == 1, goal = draw(2) == 1
                    let step = LiveStep(id: 0, kind: .tool("nous_relationships", tool ? .running : .done))
                    let status = ActivityStatus.resolve(running: running, replying: reply, stopping: stop,
                                                        step: step, goal: goal ? "Read" : nil)
                    var expected = goal ? "Current goal · Read" : "Ready"
                    if reply { expected = "Thinking…" }
                    if reply && tool { expected = "Checking relationships" }
                    if reply && stop { expected = "Stopping reply…" }
                    if !running { expected = "Brain stopped" }
                    XCTAssertEqual(status.label(word: "Thinking"), expected)
                }
            }
        }
    }

    func testMemoryAtFractionalWindowEdges() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        for window in ActivityDay.Window.allCases {
            let span = Double(window.rawValue)
            let memories: [JSON] = [-0.25, 0, span - 0.25, span].map { age in
                .object(["created_at": .string(format.format(now.addingTimeInterval(-age)))])
            }
            let day = ActivityDay(now: now, messages: [], memories: memories, window: window)
            XCTAssertEqual(day.entries.count, 2)
            XCTAssertEqual(day.hours.first, 1)
            XCTAssertEqual(day.hours.last, 1)
        }
        XCTAssertEqual(ActivityStatus.resolve(running: true, replying: false, stopping: false,
                                              step: nil, goal: "stale", available: false),
                       .detail("Waiting for Brain status"))
    }

    func testHouseRequiresStructuredHomeType() throws {
        for type in ["home", "shop", "venue", "workshop", ""] {
            let line = #"{"type":"tool_start","tool":"parcel_build","input":{"name":"type: home","type":"\#(type)"}}"#
            let step = LiveTurn.apply([], try XCTUnwrap(ChatEvent.parse(line))).last
            let status = ActivityStatus.resolve(running: true, replying: true, stopping: false, step: step, goal: nil)
            XCTAssertEqual(status.label(word: "Thinking"), type == "home" ? "Building a house" : "Building a structure")
        }
    }
}
