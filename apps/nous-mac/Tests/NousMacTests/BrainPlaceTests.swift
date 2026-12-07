import XCTest
@testable import NousMac

/// Putting an installed Brain in place (P-BRAININST-04, found 2026-12-02: an editable install
/// pointed back at the staging folder and the moved Brain could not start). Generated folder
/// states: PLACE_SEED / PLACE_RUNS repeat a run; the seed is printed every time.
final class BrainPlaceTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func bool() -> Bool { next() & 1 == 1 }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["PLACE_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["PLACE_RUNS"] ?? "") ?? 1000

    func read(_ url: URL) -> String? { try? String(contentsOf: url.appendingPathComponent("marker"), encoding: .utf8) }
    func make(_ url: URL, _ text: String) throws {
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        try text.write(to: url.appendingPathComponent("marker"), atomically: true, encoding: .utf8)
    }

    /// Kept only if it works from its final folder; otherwise everything is as it was.
    func testP04PlaceKeepsTheNewBrainOnlyIfItWorks() async throws {
        print("[P-BRAININST-04 place] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("place-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        for i in 0..<runs {
            let dir = root.appendingPathComponent("\(i)")
            let staging = dir.appendingPathComponent(".staging"), target = dir.appendingPathComponent("brain-v1")
            let hadOld = g.bool(), works = g.bool()
            try make(staging, "new-\(i)")
            if hadOld { try make(target, "old-\(i)") }
            var checkedAt: URL?
            let kept = await BrainInstaller.place(staging: staging, target: target) { url in
                checkedAt = url
                return works && self.read(url) == "new-\(i)"   // it is the new Brain, at its final folder
            }
            XCTAssertEqual(kept, works)
            XCTAssertEqual(checkedAt, target, "checked where it will run, not where it was unpacked")
            XCTAssertEqual(read(target), works ? "new-\(i)" : (hadOld ? "old-\(i)" : nil))
            let left = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasPrefix(".old-") }
            XCTAssertEqual(left, [], "nothing set aside is left behind")
        }
    }

    /// The bug itself, with the real uv and Python this Mac's app installed: an editable install
    /// stops importing once its folder is moved; the installer's own arguments keep working.
    func testRegressionMovedBrainStillImports() async throws {
        let base = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Nous")
        let uv = base.appendingPathComponent("bin/uv").path
        guard FileManager.default.isExecutableFile(atPath: uv) else { throw XCTSkip("no app-installed uv on this Mac") }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("reloc-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        var env = ProcessInfo.processInfo.environment
        env["UV_PYTHON_INSTALL_DIR"] = base.appendingPathComponent("python").path
        env["UV_CACHE_DIR"] = base.appendingPathComponent("uv-cache").path
        env["UV_PYTHON_PREFERENCE"] = "only-managed"
        env["UV_OFFLINE"] = "1"
        func project(_ name: String) throws -> URL {
            let dir = root.appendingPathComponent(name).appendingPathComponent("staging/brain")
            try FileManager.default.createDirectory(at: dir.appendingPathComponent("src/relocpkg"), withIntermediateDirectories: true)
            try """
            [build-system]
            requires = ["hatchling"]
            build-backend = "hatchling.build"
            [project]
            name = "relocpkg"
            version = "0.1.0"
            requires-python = ">=3.11"
            [tool.hatch.build.targets.wheel]
            packages = ["src/relocpkg"]
            """.write(to: dir.appendingPathComponent("pyproject.toml"), atomically: true, encoding: .utf8)
            try "".write(to: dir.appendingPathComponent("src/relocpkg/__init__.py"), atomically: true, encoding: .utf8)
            return dir
        }
        func importsAfterMove(_ name: String, _ args: [String]) async throws -> Bool {
            let dir = try project(name)
            let lock = await BrainInstaller.run(uv, ["lock"], cwd: dir.path, env: env)
            guard lock.status == 0 else { throw XCTSkip("uv could not lock offline here: \(lock.output.suffix(200))") }
            let sync = await BrainInstaller.run(uv, args, cwd: dir.path, env: env)
            XCTAssertEqual(sync.status, 0, sync.output)
            let staging = dir.deletingLastPathComponent(), target = staging.deletingLastPathComponent().appendingPathComponent("final")
            try FileManager.default.moveItem(at: staging, to: target)
            let python = target.appendingPathComponent("brain/.venv/bin/python").path
            return await BrainInstaller.run(python, ["-I", "-c", "import relocpkg"], cwd: target.path).status == 0
        }
        let editable = try await importsAfterMove("editable", ["sync", "--frozen", "--no-dev"])
        XCTAssertFalse(editable, "an editable install points back at the staging folder (the 2026-12-02 bug)")
        let installer = try await importsAfterMove("installer", BrainRelease.syncArguments)
        XCTAssertTrue(installer, "the installer's install keeps working after the move")
    }
}
