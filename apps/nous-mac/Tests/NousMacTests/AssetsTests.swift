import XCTest
@testable import NousMac

final class AssetsTests: XCTestCase {
    // P-ASSETS-03. Every asset has details. Only a current, accessible room can be entered.
    func testAssetDestinations() {
        for seed: UInt64 in [161241, 161242] {
            print("P-ASSETS-03 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            for _ in 0..<1000 {
                let room = "A-\(draw(12)+1)-d1"
                let kind = draw(3)
                let place: AssetLocation? = kind == 0 ? nil : AssetLocation(grid: "genesis", room: kind == 1 ? room : "", address: "West")
                let asset = NousAsset(title: room, fields: [("Source", "Grid")], location: place)
                XCTAssertEqual(asset.fields.first?.1, "Grid")
                XCTAssertEqual(asset.location?.address, kind == 0 ? nil : "West")
                for _ in 0..<6 {
                    let same = draw(2) == 0, allowed = draw(2) == 1, listed = draw(2) == 1
                    let panel = JSON.object(["grid": .string("genesis"), "aim": .string(same ? "genesis" : "other"),
                                             "passed": .bool(allowed), "rooms": .array([.object(["id": .string(listed ? room : room + "x")])])])
                    let expected = kind == 1 && same && allowed && listed
                    XCTAssertEqual(asset.location?.roomCommand(panel), expected ? MapBridge.Command.enter(room) : nil)
                }
            }
        }
    }
}

extension AssetsTests {
    // P-ASSETS-04
    func testSocialRecords() {
        for seed: UInt64 in [161291, 161292] {
            print("P-ASSETS-04 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            let states: [RoomPilotFriendship.State?] = [.friends, .offered, .removed, .expired, .withdrawn, .declined, nil]
            for _ in 0..<1000 {
                let index = draw(states.count)
                XCTAssertEqual(SocialRecords.confirmed(states[index]), index == 0)
                let grid = "https://grid\(draw(5)).test", civic = "user\(draw(5))"
                let response = JSON.object(["joined": .bool(true), "grid_url": .string(grid),
                                            "civic_did": .string(civic), "edges": .array([.string("edge")])])
                for _ in 0..<5 {
                    let g = "https://grid\(draw(5)).test", c = "user\(draw(5))"
                    XCTAssertEqual(SocialRecords.edges(response, grid: g, civic: c),
                                   g == grid && c == civic ? [.string("edge")] : nil)
                }
            }
        }
    }
}
