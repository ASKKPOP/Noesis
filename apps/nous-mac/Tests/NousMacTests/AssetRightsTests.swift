import XCTest
@testable import NousMac

final class AssetRightsTests: XCTestCase {
    // P-ASSETS-02. Every operation keeps the other Grid and other Nous unchanged.
    func testScopedRecords() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        for seed: UInt64 in [161260, 161261] {
            print("P-ASSETS-02 seed \(seed)")
            var state = seed
            func draw(_ n: Int) -> Int {
                state = state &* 6364136223846793005 &+ 1
                return Int(state >> 32) % n
            }
            let stores = (0..<4).map {
                RightsStore(scope: RightsScope(grid: "grid/\($0 / 2)", civic: "did:nous:\($0 % 2)"), root: root)
            }
            var model = Array(repeating: [AssetRight](), count: stores.count)
            for step in 0..<1000 {
                let i = draw(stores.count)
                let store = stores[i]
                let adding = model[i].isEmpty || (model[i].count < 4 && draw(3) == 0)
                let j = draw(max(1, model[i].count))
                var record = adding ? AssetRight(scope: store.scope) : model[i][j]
                record.title = "Title \(step)"
                record.details = "Scope \(draw(500))"
                record.kind = AssetRight.Kind.allCases[draw(AssetRight.Kind.allCases.count)]
                record.reference = draw(2) == 0 ? "" : "https://example.org/\(step)"
                switch draw(6) {
                case 0:
                    record.title = " \n "
                    XCTAssertThrowsError(try store.save(record))
                case 1:
                    record.reference = ["http://example.org", "https://", "https://user@example.org", "file:///x", "https://ex ample.org", "https://:pass@example.org"][draw(6)]
                    XCTAssertThrowsError(try store.save(record))
                case 2:
                    let other = stores[i ^ (1 + draw(3))]
                    XCTAssertThrowsError(try other.save(record))
                    XCTAssertThrowsError(try other.remove(record))
                case 3 where !adding:
                    try store.remove(model[i].remove(at: j))
                default:
                    try store.save(record)
                    if adding { model[i].append(record) } else { model[i][j] = record }
                }
                for index in stores.indices {
                    XCTAssertEqual(try stores[index].load(), model[index])
                }
            }
            for i in stores.indices {
                for record in model[i] { try stores[i].remove(record) }
            }
        }
    }

    func testMissingScopeAndCorruptStorage() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let files = FileManager.default
        defer { try? files.removeItem(at: root) }
        for scope in [RightsScope(grid: " ", civic: "A"), RightsScope(grid: "B", civic: "\n")] {
            let store = RightsStore(scope: scope, root: root)
            XCTAssertThrowsError(try store.save(AssetRight(scope: scope, title: "Test")))
            XCTAssertThrowsError(try store.load())
        }
        let scope = RightsScope(grid: "A", civic: "B")
        let store = RightsStore(scope: scope, root: root)
        let right = AssetRight(scope: scope, title: "Test")
        try store.save(right)
        let urls = try files.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
        let url = try XCTUnwrap(urls.first)
        for (path, permissions) in [(root, 0o700), (url, 0o600)] {
            XCTAssertEqual(try files.attributesOfItem(atPath: path.path)[.posixPermissions] as? Int, permissions)
        }
        let wrong = AssetRight(scope: RightsScope(grid: "B", civic: "A"), title: "Test")
        for data in [Data([0xff]), try JSONEncoder().encode([wrong]), try JSONEncoder().encode([right, right])] {
            try data.write(to: url)
            XCTAssertThrowsError(try store.load())
            XCTAssertThrowsError(try store.save(right))
            XCTAssertEqual(try Data(contentsOf: url), data)
        }
    }
}
