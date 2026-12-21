import XCTest
import Security
@testable import NousMac

final class Stage0InstallationStateTests: XCTestCase {
    // P-MACSTAGE0-01: no implicit reset after the durable installation marker exists.
    func testGeneratedInstallationDecision() {
        let seed=UInt64(ProcessInfo.processInfo.environment["PBT_SEED"] ?? "1729") ?? 1729
        let cases=Int(ProcessInfo.processInfo.environment["PBT_CASES"] ?? "1000") ?? 1000
        var rng=seed
        print("P-MACSTAGE0-01 seed=\(seed) cases=\(cases)")
        for _ in 0..<cases {
            rng=rng &* 6364136223846793005 &+ 1442695040888963407
            let bits=rng>>32
            let marker:[OSStatus]=[errSecSuccess,errSecItemNotFound,errSecInteractionNotAllowed,errSecAuthFailed]
            let status=marker[Int(bits&3)]
            let exists=bits&4 != 0, privateFile=bits&8 != 0, absent=bits&16 != 0
            let result=Stage0RuntimeProvenance.stateDisposition(marker:status,exists:exists,privateFile:privateFile,confirmedAbsent:absent)
            if status==errSecSuccess && exists && privateFile {XCTAssertEqual(result,.existing)}
            else if status==errSecItemNotFound && !exists && absent {XCTAssertEqual(result,.firstInstall)}
            else {XCTAssertEqual(result,.hold)}
        }
    }
}
