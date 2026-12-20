import Foundation
import XCTest
@testable import NousMac

final class WorkApprovalTests: XCTestCase {
    private let id = "01234567-89ab-4cde-8f01-23456789abcd"
    private let did = "did:noesis:nous:test"
    private let civic = "did:civic:noesis:test"
    private func snapshot(_ rev: Int = 3, paused: Bool = false) throws -> AutonomySnapshot {
        let obj: [String:Any] = ["did":did,"mode":"automatic","configured":true,"paused":paused,"revision":rev,"status":"ready"]
        return try JSONDecoder().decode(AutonomySnapshot.self, from: JSONSerialization.data(withJSONObject: obj))
    }
    private func review(_ rev: Int = 3, allowed: [String] = ["answer"], create: Bool = false, caller: String? = nil) throws -> WorkApprovalReview {
        var value: [String:Any] = ["work_cas_version":1,"civic_did":civic,"kind":"nous"]
        if create { value["works"] = []; value["count"] = 0 }
        else {
            value["work"] = ["work_id":id,"version":5,"grid":"genesis","goal":"Public task","stage":"goal","owner":civic,"builder":civic]
            value["work_sha256"] = String(repeating:"a",count:64); value["may"] = allowed
        }
        return try JSONDecoder().decode(WorkApprovalReview.self, from: JSONSerialization.data(withJSONObject: ["did":caller ?? did,"revision":rev,"observation":value]))
    }
    func testExactCurrentScopeAndPublicFields() throws {
        let original = try snapshot()
        let approval = try XCTUnwrap(WorkApproval.make(review: review(), snapshot: original, action: .answer, publicJSON: "{\"accept\":true,\"reason\":\"yes\"}"))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with:approval.body) as? [String:Any])
        XCTAssertEqual(object["work_id"] as? String,id)
        XCTAssertEqual(object["version"] as? Int,5)
        XCTAssertEqual(object["expected_work_sha256"] as? String,String(repeating:"a",count:64))
        XCTAssertEqual(object["operation_key"] as? String,approval.key)
        XCTAssertFalse(approval.current(for:try snapshot(4)))
        let create = try XCTUnwrap(WorkApproval.make(review:review(create:true),snapshot:original,action:.create,publicJSON:"{\"goal\":\"Task\",\"for_whom\":\"Members\",\"builder\":\"did:civic:noesis:test\"}"))
        let createBody=try XCTUnwrap(JSONSerialization.jsonObject(with:create.body) as? [String:Any])
        XCTAssertTrue(createBody["work_id"] is NSNull)
        XCTAssertTrue(createBody["version"] is NSNull)
        XCTAssertTrue(createBody["expected_work_sha256"] is NSNull)
    }
    // P-MACWORK-01: generated owner scope and public payload mutations must never leave the preview boundary.
    func testGeneratedScopeAndPublicProjection() throws {
        let seed=UInt64(ProcessInfo.processInfo.environment["NOUS_WORK_TEST_SEED"] ?? "1729") ?? 1729
        print("P-MACWORK-01 seed=\(seed) cases=10000")
        var state=seed
        for _ in 0..<10000 {
            state=state &* 6364136223846793005 &+ 1442695040888963407
            let m=Int(state%6)
            let snapshot=try snapshot(paused:m==1)
            let review=try review(m==2 ? 4:3,allowed:m==3 ? ["define"]:["answer"],caller:m==4 ? "wrong":nil)
            let input=m==5 ? "{\"accept\":true,\"reason\":\"yes\",\"private\":\"hidden\"}":"{\"accept\":true,\"reason\":\"yes\"}"
            XCTAssertEqual(WorkApproval.make(review:review,snapshot:snapshot,action:.answer,publicJSON:input) != nil,m==0)
        }
    }
}
