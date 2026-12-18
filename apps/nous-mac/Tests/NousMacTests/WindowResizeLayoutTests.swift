import Foundation
import XCTest

/// Exercise the actual SwiftUI scene in a separate process; NSHostingView alone
/// does not reproduce the window-resize layout failure.
final class WindowResizeLayoutTests: XCTestCase {
    func testChatAndSidebarsStayVisibleAfterResizingTheSameWindow() throws {
        let package = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        // A bundle allows AppKit to perform the real full-screen Space transition.
        let bundle = folder.appendingPathComponent("ResizeFixture.app")
        let executableDir = bundle.appendingPathComponent("Contents/MacOS")
        try FileManager.default.createDirectory(at: executableDir, withIntermediateDirectories: true)
        let fixture = executableDir.appendingPathComponent("ResizeFixture")
        let plist = [
            "CFBundleIdentifier": "com.noesiis.layout-fixture",
            "CFBundleExecutable": "ResizeFixture",
            "CFBundleName": "Nous Resize Fixture",
            "CFBundlePackageType": "APPL",
        ]
        let plistData = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
        try plistData.write(to: bundle.appendingPathComponent("Contents/Info.plist"))
        let compile = try run("/usr/bin/xcrun", [
            "swiftc", "-parse-as-library",
            package.appendingPathComponent("Sources/NousMac/PaneViewport.swift").path,
            package.appendingPathComponent("Tests/ResizeFixture/main.swift").path,
            "-o", fixture.path,
        ], in: folder, logName: "compile", timeout: 60)
        XCTAssertEqual(compile.status, 0, compile.output)
        guard compile.status == 0 else { return }
        let sign = try run("/usr/bin/codesign", ["--force", "--sign", "-", bundle.path],
                           in: folder, logName: "sign", timeout: 15)
        XCTAssertEqual(sign.status, 0, sign.output)
        guard sign.status == 0 else { return }
        let result = try run(fixture.path, [], in: folder, logName: "run", timeout: 45)
        for step in ["initial", "resize 0", "resize 1", "resize 2", "resize 3", "resize 4", "zoom", "restore"] {
            XCTAssertTrue(result.output.contains("checked \(step)"), "Missing \(step): \(result.output)")
        }
        if ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
           result.status == 77,
           result.output.contains("Native full-screen unavailable on hosted runner") {
            print("Native full-screen verification requires an interactive Mac; resize and zoom checks passed.")
            return
        }
        XCTAssertEqual(result.status, 0, result.output)
        for step in ["full screen", "full-screen restore"] {
            XCTAssertTrue(result.output.contains("checked \(step)"), "Missing \(step): \(result.output)")
        }
    }

    private func run(_ command: String, _ arguments: [String], in folder: URL,
                     logName: String, timeout: TimeInterval) throws -> (status: Int32, output: String) {
        let file = folder.appendingPathComponent(logName + ".log")
        FileManager.default.createFile(atPath: file.path, contents: nil)
        let output = try FileHandle(forWritingTo: file)
        defer { try? output.close() }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: command)
        process.arguments = arguments
        process.standardOutput = output
        process.standardError = output
        let done = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in done.signal() }
        try process.run()
        if done.wait(timeout: .now() + timeout) == .timedOut {
            process.terminate()
            return (-1, "Timed out: \(command)\n" + (try String(contentsOf: file, encoding: .utf8)))
        }
        return (process.terminationStatus, try String(contentsOf: file, encoding: .utf8))
    }
}
