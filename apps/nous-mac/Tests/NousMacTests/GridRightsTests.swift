import XCTest
@testable import NousMac

final class GridRightsTests: XCTestCase {
    // P-GRIDIP-03. Simulate refresh, loss of the local file and an edit on another Mac.
    func testGridProjection() throws {
        for seed: UInt64 in [161401, 161402] {
            print("P-GRIDIP-03 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            let scope = RightsScope(grid: "https://grid.test", civic: "current")
            for n in 0..<1000 {
                var draft = AssetRight(scope: scope)
                draft.title = "  작품 \(n)  "
                draft.kind = AssetRight.Kind.allCases[draw(8)]
                draft.details = "Private notes"
                draft.reference = "https://private.test/"
                let fields = try XCTUnwrap(draft.registration)
                XCTAssertEqual(Set(fields.keys), ["grid_url", "civic_did", "title", "kind", "id"])
                XCTAssertEqual(fields["title"], "작품 \(n)")
                let item = JSON.object(["id": .string(draft.id.uuidString.lowercased()),
                                        "kind": .string(draft.kind.rawValue), "title": .string("작품 \(n)")])
                var local = [draft]
                for _ in 0..<5 {
                    let source = draw(4)
                    let reply = JSON.object(["grid_url": .string(source == 1 ? "https://else.test" : scope.grid),
                                             "civic_did": .string(source == 2 ? "other" : scope.civic),
                                             "rights": source == 3 ? .null : .array([item])])
                    let remote = GridRights.records(reply, scope: scope)
                    XCTAssertEqual(remote != nil, source == 0)
                    let rows = GridRights.rows(scope: scope, local: local, remote: remote ?? [])
                    let match = source == 0 && local.first == draft
                    XCTAssertEqual(rows.count, local.count + (source == 0 && !match ? 1 : 0))
                    XCTAssertEqual(rows.filter(\.registered).count, source == 0 ? 1 : 0)
                    if source == 0 {
                        XCTAssertEqual(rows.first?.record.details, match ? draft.details : "")
                        XCTAssertEqual(rows.first?.record.reference, match ? draft.reference : "")
                    }
                    var edited = draft
                    edited.title = "another work"
                    local = [[draft], [], [edited]][draw(3)]
                }
            }
        }
    }

    func testJoinedEmojiAndDistinctSpellings() throws {
        let scope = RightsScope(grid: "https://grid.test", civic: "a")
        let right = AssetRight(scope: scope, title: "👩‍💻 Café")
        XCTAssertEqual(right.registration?["title"], right.title)
        var draft = right
        draft.title = "👩‍💻 Cafe\u{301}"
        XCTAssertEqual(GridRights.rows(scope: scope, local: [draft], remote: [right]).count, 2)
    }

    func testInvalidTitles() {
        var right = AssetRight(scope: RightsScope(grid: "https://grid.test", civic: "a"))
        for title in ["", " \t ", "a\nb", String(repeating: "가", count: 201)] {
            right.title = title
            XCTAssertNil(right.registration)
        }
    }
}
