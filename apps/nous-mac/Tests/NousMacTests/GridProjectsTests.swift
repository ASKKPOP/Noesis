import XCTest
@testable import NousMac

final class GridProjectsTests: XCTestCase {
    private let seed = UInt64(ProcessInfo.processInfo.environment["GRID_PROJECT_SEED"] ?? "") ?? UInt64.random(in: 0...UInt64.max)

    // P-DESKTOPPROJECT-01: scope every private mutation to the displayed owner and revision.
    func testP_DESKTOPPROJECT_01_scheduleOnlyPostsAnOwnersCurrentRevision() throws {
        var rng = ConnectorsTests.Gen(state: seed)
        let utc = ISO8601DateFormatter()
        print("GRID_PROJECT_SEED=\(seed) cases=1000")
        for _ in 0..<1000 {
            let boardID = projectID(rng.next())
            let revisionID = projectID(rng.next())
            let latestID = rng.int(2) == 0 ? revisionID : projectID(rng.next())
            let owner = rng.int(2) == 0
            let active = rng.int(2) == 0
            let enabled = rng.int(2) == 0
            let mode: GridProjectsAPI.Schedule.Mode = rng.int(2) == 0 ? .saved : .nousEIA
            let supportsEndDate = rng.int(2) == 0
            let scheduleRevision = rng.int(2) == 0 ? nil : projectID(rng.next()).uuidString.lowercased()
            let endDate = String(format: "2028-%02d-%02d", 1 + rng.int(12), 1 + rng.int(28))
            let midnight = try XCTUnwrap(utc.date(from: endDate + "T00:00:00Z"))
            let selectedDate = rng.int(2) == 0 ? nil : midnight.addingTimeInterval(Double(rng.int(86_400)))
            let detail = GridProjectsAPI.Detail(
                board: .init(id: boardID, owner: owner, nousDid: "", savedAt: "", revisionId: revisionID),
                revisions: [.init(revisionId: latestID, savedAt: "", authorDid: "", sourceUrl: "", series: "",
                                  startUtc: "", values: [], isSimulation: false, nextQuestion: "", hash: "")],
                schedule: .init(enabled: active, mode: nil, nextRun: nil, lastRun: nil, result: nil,
                                endDate: nil, scheduleRevision: scheduleRevision, supportsEndDate: supportsEndDate),
                readers: []
            )

            let request = GridProjectsAPI.schedule(detail, enabled: enabled, mode: mode, endDate: selectedDate)
            if owner && latestID == revisionID && enabled != active && (!enabled || (supportsEndDate && selectedDate != nil)) {
                let update = try XCTUnwrap(request)
                XCTAssertEqual(update.path, "/api/v1/portal/project-boards/\(boardID.uuidString.lowercased())/schedule")
                XCTAssertEqual(update.body["revisionId"] as? String, revisionID.uuidString.lowercased())
                XCTAssertEqual(update.body["enabled"] as? Bool, enabled)
                XCTAssertEqual(update.body["mode"] as? String, enabled ? mode.rawValue : nil)
                XCTAssertEqual(update.body["endDate"] as? String, enabled ? endDate : nil)
                if supportsEndDate {
                    if let scheduleRevision {
                        XCTAssertEqual(update.body["scheduleRevision"] as? String, scheduleRevision)
                    } else {
                        XCTAssertTrue(update.body["scheduleRevision"] is NSNull)
                    }
                } else {
                    XCTAssertNil(update.body["scheduleRevision"])
                }
                XCTAssertEqual(update.body.count, (enabled ? 4 : 2) + (supportsEndDate ? 1 : 0))
            } else {
                XCTAssertNil(request)
            }

            let reader = "did:noesis:human:reader-\(rng.next())"
            let validReader = rng.int(2) == 0
            let permission = GridProjectsAPI.reader(detail, did: validReader ? " \(reader) " : "invalid", grant: enabled)
            if owner && validReader {
                let update = try XCTUnwrap(permission)
                XCTAssertEqual(update.path, "/api/v1/portal/project-boards/\(boardID.uuidString.lowercased())/readers")
                XCTAssertEqual(update.body["did"] as? String, reader)
                XCTAssertEqual(update.body["grant"] as? Bool, enabled)
                XCTAssertEqual(update.body.count, 2)
            } else {
                XCTAssertNil(permission)
            }

            let draft = GridProjectsAPI.Draft(
                sourceUrl: "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv",
                series: "CISO", startUtc: "2026-11-28T00:00:00Z", values: Array(repeating: 1, count: 336), isSimulation: false
            )
            let revision = draft.saveBody(nousDid: "ignored", question: "", revisionOf: detail)
            if owner && latestID == revisionID {
                let edit = try XCTUnwrap(revision)
                XCTAssertEqual(edit["id"] as? String, boardID.uuidString.lowercased())
                XCTAssertEqual(edit["parentId"] as? String, revisionID.uuidString.lowercased())
                XCTAssertEqual(edit["nousDid"] as? String, "")
            } else {
                XCTAssertNil(revision)
            }
        }
    }

    func testWeeklyReviewSupportFollowsTheGridResponse() throws {
        let decoder = JSONDecoder()
        func schedule(_ json: String) throws -> GridProjectsAPI.Schedule {
            try decoder.decode(GridProjectsAPI.Schedule.self, from: Data(json.utf8))
        }
        let oldGrid = try schedule(#"{"enabled":true,"mode":"saved"}"#)
        XCTAssertTrue(oldGrid.enabled)
        XCTAssertFalse(oldGrid.supportsEndDate)
        XCTAssertNil(oldGrid.endDate)

        let partialGrid = try schedule(#"{"enabled":false,"endDate":null}"#)
        XCTAssertFalse(partialGrid.supportsEndDate)

        let inactive = try schedule(#"{"enabled":false,"endDate":null,"scheduleRevision":null}"#)
        XCTAssertTrue(inactive.supportsEndDate)
        XCTAssertNil(inactive.endDate)
        XCTAssertNil(inactive.scheduleRevision)

        let finished = try schedule(#"{"enabled":false,"mode":"nous_eia","endDate":"2028-02-29","scheduleRevision":"00000000-0000-4000-8000-000000000001"}"#)
        XCTAssertTrue(finished.supportsEndDate)
        XCTAssertFalse(finished.enabled)
        XCTAssertEqual(finished.endDate, "2028-02-29")
        XCTAssertEqual(finished.scheduleRevision, "00000000-0000-4000-8000-000000000001")
    }

    // P-DESKTOPPROJECT-02: invalid evidence cannot build a save payload.
    func testP_DESKTOPPROJECT_02_officialEvidenceStaysOnGridOriginAndRequiresReviewBeforeSave() throws {
        var rng = ConnectorsTests.Gen(state: seed &+ 1)
        for _ in 0..<1000 {
            let part = "grid\(rng.next())"
            let port = 1024 + rng.int(64512)
            let scope = try XCTUnwrap(URL(string: "https://owner:secret@\(part).example:\(port)/projects?account=value#summary"))
            XCTAssertEqual(GridProjectsAPI.evidenceURL(scope)?.absoluteString,
                           "https://\(part).example:\(port)/api/v1/research/eia")

            let trial = rng.int(7)
            let gap = rng.int(336)
            let count = trial == 1 ? 335 : 336
            var values: [Double?] = (0..<count).map { $0 == gap ? nil : Double(rng.int(100_000)) }
            if trial == 2 { values[0] = -1 }
            let source = trial == 3 ? "https://\(part).example/other.csv" :
                "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv"
            let draft = GridProjectsAPI.Draft(sourceUrl: source, series: trial == 6 ? "  " : "CISO",
                                               startUtc: trial == 4 ? "2026-11-31T00:00:00Z" : "2026-11-28T00:00:00Z",
                                               values: values, isSimulation: trial == 5)
            XCTAssertEqual(draft.isOfficialEIA, trial == 0)
            if draft.isOfficialEIA {
                let question = "Question \(part)"
                let body = try XCTUnwrap(draft.saveBody(nousDid: "", question: question))
                XCTAssertTrue(body["parentId"] is NSNull)
                XCTAssertEqual(body["nextQuestion"] as? String, question)
                XCTAssertEqual(body["sourceUrl"] as? String, source)
                XCTAssertEqual(body["isSimulation"] as? Bool, false)
                XCTAssertTrue((body["values"] as? [Any])?[gap] is NSNull)
                XCTAssertTrue(JSONSerialization.isValidJSONObject(body))
                XCTAssertNil(body["enabled"])
            } else {
                XCTAssertNil(draft.saveBody(nousDid: "", question: ""))
            }
        }
    }

    private func projectID(_ value: UInt64) -> UUID {
        UUID(uuidString: String(format: "00000000-0000-4000-8000-%012llx", value & 0xffffffffffff))!
    }
}
