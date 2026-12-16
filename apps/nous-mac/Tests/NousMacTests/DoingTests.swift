import XCTest
@testable import NousMac

final class DoingTests: XCTestCase {
    // P-DOING-03 and P-DOING-04. Change signals, finish work, drop samples and restart.
    func testLiveTransitions() {
        for seed: UInt64 in [161217, 161218] {
            print("P-DOING-03 P-DOING-04 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            for _ in 0..<1000 {
                var time = 100_000, busy = 50_000
                var previous = BusySample(uptime: time, busy: busy)
                for _ in 0..<10 {
                    let elapsed = [-1, 0, 1, 3000, 3001, draw(3001)][draw(6)]
                    let work = [-1, 0, elapsed, elapsed + 1, draw(2000)][draw(5)]
                    time += elapsed
                    busy += work
                    let next = BusySample(uptime: time, busy: busy)
                    if (1...3000).contains(elapsed), work >= 0, work <= elapsed {
                        XCTAssertEqual(next.percent(since: previous) ?? -1, Double(work) / Double(elapsed) * 100, accuracy: 0.00001)
                    } else {
                        XCTAssertNil(next.percent(since: previous))
                    }
                    previous = next

                    var data: [String: JSON] = [:]
                    var expected = ActivityStatus.detail("Idle")
                    let available = draw(5) != 0
                    let running = draw(5) != 0, replying = draw(2) == 1
                    let stopping = draw(4) == 0, tool = draw(4) == 0
                    let step = LiveStep(id: 0, kind: .tool("plan_set", tool ? .running : .done))
                    if !available { expected = .detail("Activity unavailable") }
                    for (key, text) in [("grid", "Communicating with the Grid"), ("inference", "Thinking"),
                                        ("tools", "Running a tool"), ("social", "Checking relationships or messages"),
                                        ("construction", "Sending a construction request")] {
                        if key == "inference" && replying { expected = .reply }
                        let active = draw(3) == 0
                        data[key] = .object(["active": .number(active ? 1 : 0), "finished": .number(Double(draw(100)))])
                        if available && active { expected = key == "inference" && replying ? .reply : .detail(text) }
                    }
                    if replying && tool { expected = .detail("Planning") }
                    if replying && stopping { expected = .detail("Stopping reply…") }
                    if !running { expected = .detail("Brain stopped") }
                    XCTAssertEqual(ActivityStatus.now(running: running, replying: replying, stopping: stopping,
                                                      step: step, activity: available ? .object(data) : .null), expected)
                }
            }
        }
    }

    func testBusyHistorySkipsGapsAndExpires() {
        var history = BusyHistory()
        let now = Date()
        func append(_ ms: Int, _ busy: Int) {
            history.append(.object(["uptime_ms": .number(Double(ms)), "busy_ms": .number(Double(busy))]),
                           at: now.addingTimeInterval(Double(ms) / 1000))
        }
        append(0, 0)
        append(1000, 250)
        append(2000, 950)
        history.append(.null, at: now.addingTimeInterval(3))
        append(4000, 2200)
        XCTAssertEqual(history.intervals.map(\.percent), [25, 70])
        append(5000, 2200)
        append(6000, 3200)
        XCTAssertEqual(history.intervals.map(\.percent), [25, 70, 0, 100])
        append(66000, 4200)
        XCTAssertTrue(history.intervals.isEmpty)
    }

    func testMissingAndMalformedCounters() {
        for value in [JSON.null, .string("3"), .number(-1), .number(1.3), .number(.infinity), .number(1e30)] {
            XCTAssertNil(BusySample(.object(["busy_ms": value, "uptime_ms": .number(10)])))
        }
        XCTAssertNil(BusySample(.object(["busy_ms": .number(11), "uptime_ms": .number(10)])))
    }
}
