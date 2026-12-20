import CryptoKit
import Foundation
import XCTest
@testable import NousMac

final class RuntimeProvenanceTests: XCTestCase {
    private func message(_ artifact: Stage0RuntimeProvenance.Artifact,
                         extra: Bool = false) throws -> Data {
        var install: [String:Any] = ["sourceTree":String(repeating:"a",count:64),
            "venvTree":String(repeating:"b",count:64),"baseTree":String(repeating:"c",count:64),
            "interpreter":["sha256":String(repeating:"d",count:64),"bytes":9]]
        if extra { install["unknown"] = false }
        let identity: [String:Any] = ["gitCommit":String(repeating:"1",count:40),"gitTree":String(repeating:"2",count:40),
            "policyDigest":String(repeating:"e",count:64),"privacyDigest":String(repeating:"f",count:64),
            "artifacts":["grid":["sha256":String(repeating:"3",count:64),"bytes":13],
                         "python":["sha256":String(repeating:"4",count:64),"bytes":14],
                         "rust":["sha256":artifact.sha256,"bytes":artifact.bytes]]]
        return Stage0RuntimeProvenance.domain + (try JSONSerialization.data(withJSONObject:
            ["format":1,"release":identity,"pythonInstall":install],options:[.sortedKeys,.withoutEscapingSlashes]))
    }
    func testExactSignedManifestAndExecutable() throws {
        var seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "1729") ?? 1729
        print("P-GOALPROVENANCE-01 Swift seed=\(seed) cases=1000")
        func next()->UInt64 { seed=seed &* 6364136223846793005 &+ 1; return seed }
        let key=Curve25519.Signing.PrivateKey()
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        defer {try? FileManager.default.removeItem(at:root)}
        let program=root.appendingPathComponent("noesis-brain"), app=root.appendingPathComponent("NousMac")
        let manifest=root.appendingPathComponent(Stage0RuntimeProvenance.manifestName)
        let signature=root.appendingPathComponent(Stage0RuntimeProvenance.signatureName)
        for _ in 0..<1000 {
            let value=next(), changing=next()%5
            let bytes=Data(String(value).utf8)
            try bytes.write(to:program)
            try FileManager.default.setAttributes([.posixPermissions:0o755],ofItemAtPath:program.path)
            let actual=Stage0RuntimeProvenance.artifact(bytes)
            var msg=try message(actual,extra:changing==1)
            if changing==2 {msg.append(32)}
            var sig=try key.signature(for:msg)
            if changing==3 {sig[0]^=1}
            try msg.write(to:manifest)
            try sig.write(to:signature)
            if changing==4 {
                var substituted=bytes;substituted[0]^=1;try substituted.write(to:program)
                try FileManager.default.setAttributes([.posixPermissions:0o755],ofItemAtPath:program.path)
            }
            let proof=Stage0RuntimeProvenance.rustProof(program:program.path,appExecutable:app,
                resources:root,publicKey:key.publicKey.rawRepresentation)
            XCTAssertEqual(proof != nil,changing==0)
        }
    }
    func testActualChildCodeIdentity() throws {
        let process=Process()
        process.executableURL=URL(fileURLWithPath:"/bin/sleep")
        process.arguments=["30"]
        try process.run()
        defer {process.terminate();process.waitUntilExit()}
        let measured=try XCTUnwrap(Stage0RuntimeProvenance.measureExecutable("/bin/sleep"))
        let proof=Stage0RuntimeProvenance.RustProof(manifestFile:URL(fileURLWithPath:"/unused"),program:"/bin/sleep",measured:measured)
        XCTAssertTrue(Stage0RuntimeProvenance.runningMatches(proof,pid:process.processIdentifier))
        let other=try XCTUnwrap(Stage0RuntimeProvenance.measureExecutable("/usr/bin/true"))
        let mismatch=Stage0RuntimeProvenance.RustProof(manifestFile:proof.manifestFile,program:"/usr/bin/true",measured:other)
        XCTAssertFalse(Stage0RuntimeProvenance.runningMatches(mismatch,pid:process.processIdentifier))
    }
    func testPythonTreeMatchesCrossRuntimeFixtureAndRejectsMutation() throws {
        let fm=FileManager.default
        let original=fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:original,withIntermediateDirectories:false)
        let root=original.resolvingSymlinksInPath()
        defer {try? fm.removeItem(at:root)}
        let source=root.appendingPathComponent("brain"), managed=root.appendingPathComponent("python")
        let base=managed.appendingPathComponent("fixture"), venv=source.appendingPathComponent(".venv")
        let package=venv.appendingPathComponent("lib/site-packages/noesis_brain")
        let binary=base.appendingPathComponent("bin/python3")
        for p in [package,venv.appendingPathComponent("bin"),binary.deletingLastPathComponent()] {
            try fm.createDirectory(at:p,withIntermediateDirectories:true,attributes:[.posixPermissions:0o755])
        }
        for p in [source.appendingPathComponent("uv.lock"),source.appendingPathComponent("pyproject.toml"),
                  package.appendingPathComponent("__init__.py"),base.appendingPathComponent("stdlib.py"),binary] {
            try Data(p.lastPathComponent.utf8).write(to:p)
            try fm.setAttributes([.posixPermissions:p==binary ? 0o755:0o644],ofItemAtPath:p.path)
        }
        let urls=try XCTUnwrap(fm.enumerator(at:root,includingPropertiesForKeys:[.isDirectoryKey]))
        for case let url as URL in urls {
            if try url.resourceValues(forKeys:[.isDirectoryKey]).isDirectory == true {
                try fm.setAttributes([.posixPermissions:0o755],ofItemAtPath:url.path)
            }
        }
        try fm.createSymbolicLink(at:venv.appendingPathComponent("bin/python"),withDestinationURL:binary)
        let sourceHash="569bf9f8af4b7785305e974aa9d4fe22762446b1dfbe782505c3f586f0c3f9ea"
        let venvHash="e67b722e4ba8d6cb9028e0b1c9d669166dafccb420908a9fa620f86affbce0f6"
        let baseHash="deef3285d0ef5b5435956b2f0641c81f48f4a069b2ad3dbfb089ec66a7215923"
        XCTAssertEqual(Stage0RuntimeProvenance.treeHash(source,skipVenv:true),sourceHash)
        XCTAssertEqual(Stage0RuntimeProvenance.treeHash(venv,base:base),venvHash)
        XCTAssertEqual(Stage0RuntimeProvenance.treeHash(base),baseHash)
        let interpreter=try XCTUnwrap(Stage0RuntimeProvenance.measureExecutable(binary.path))
        let install=Stage0RuntimeProvenance.PythonInstall(sourceTree:sourceHash,venvTree:venvHash,baseTree:baseHash,interpreter:interpreter)
        let artifact=Stage0RuntimeProvenance.Artifact(sha256:String(repeating:"1",count:64),bytes:1)
        let release=Stage0RuntimeProvenance.Release(gitCommit:String(repeating:"1",count:40),gitTree:String(repeating:"2",count:40),
            policyDigest:String(repeating:"3",count:64),privacyDigest:String(repeating:"4",count:64),
            artifacts:Stage0RuntimeProvenance.Artifacts(grid:artifact,rust:artifact,python:artifact))
        let manifest=Stage0RuntimeProvenance.Manifest(format:1,release:release,pythonInstall:install)
        XCTAssertTrue(Stage0RuntimeProvenance.pythonInstallMatches(manifest,source:source,managedPythonRoot:managed))
        try Data("changed".utf8).write(to:source.appendingPathComponent("uv.lock"))
        XCTAssertFalse(Stage0RuntimeProvenance.pythonInstallMatches(manifest,source:source,managedPythonRoot:managed))
    }

    func testLaunchIgnoresCallerProvidedProvenancePaths() throws {
        var settings=AppSettings()
        settings.configPath="/fixture/nous.yaml"
        settings.brainEngine = .rust
        settings.extraEnv=Stage0RuntimeProvenance.environmentKey+"=/unverified/config"
        let command=BrainLaunch.command(settings,secret:"fixture",nousName:"fixture",credential:nil,
            rustProgram:"/fixture/noesis-brain",base:[Stage0RuntimeProvenance.environmentKey:"/unverified/inherited"],
            isExecutable:{_ in true})
        guard case .success(let launch)=command else{return XCTFail("valid fixture did not launch")}
        XCTAssertNil(launch.environment[Stage0RuntimeProvenance.environmentKey])
    }

}
