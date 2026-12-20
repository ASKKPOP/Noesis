import XCTest
@testable import NousMac

final class ProcurementApprovalTests: XCTestCase {
    private let did = "did:noesis:nous:fixture"
    private let notice = "11111111-1111-4111-8111-111111111111"
    private let contract = "22222222-2222-4222-8222-222222222222"
    private let key = UUID(uuidString: "33333333-3333-4333-8333-333333333333")!
    private let fingerprint = String(repeating: "a", count: 64)
    private let design = #"[{"kind":"door","pos":[-19.85,1.1,0],"size":[0.3,2.2,1],"label":"Public door"}]"#

    private func decode<T: Decodable>(_ value: [String: Any], as _: T.Type) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: value))
    }
    private func snapshot(revision: Int64 = 7, identity: String? = nil, paused: Bool = false) throws -> AutonomySnapshot {
        try decode(["did": identity ?? did, "revision": revision, "mode": "automatic", "configured": true,
                    "paused": paused, "status": "ready"], as: AutonomySnapshot.self)
    }
    private func noticeReview(revision: Int64 = 7, identity: String? = nil, version: Int = 1, parcel: String? = nil,
                              deadline: Int = 100, tick: Int = 90, budget: String = "100", status: String = "open") throws -> ProcurementReview {
        try decode(["did": identity ?? did, "revision": revision, "observation": ["procurement_cas_version": version,
            "civic_did": "did:civic:fixture", "lifetime_tick": tick, "notice_sha256": fingerprint,
            "notice": ["notice_id": notice, "title": "Fixture", "spec": "Public work", "budget_wei": budget,
                       "zone": "government", "function_type": "library", "status": status,
                       "deadline_tick": deadline, "parcel_id": parcel.map { $0 as Any } ?? NSNull()]]], as: ProcurementReview.self)
    }
    private func contractReview(hash: String?, round: UInt32, status: String = "active", copies: Int = 1) throws -> ProcurementReview {
        let row: [String: Any] = ["contract_id": contract, "notice_id": notice, "title": "Fixture hall", "parcel_id": "parcel",
                                  "status": status, "award_wei": "100", "returned_count": round,
                                  "design_sha256": hash.map { $0 as Any } ?? NSNull()]
        return try decode(["did": did, "revision": 7, "observation": ["procurement_cas_version":1,"civic_did":"did:civic:fixture",
                           "lifetime_tick": 90, "contracts": Array(repeating: row, count: copies)]], as: ProcurementReview.self)
    }
    private func object(_ grant: ProcurementGrant) throws -> NSDictionary {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(grant)) as? NSDictionary)
    }

    func testReviewAndExactBidProjection() throws {
        let snapshot = try snapshot(), review = try noticeReview()
        XCTAssertTrue(review.matches(.notice(notice)))
        XCTAssertFalse(review.matches(.notice(contract)))
        XCTAssertNil(review.approval(for: try self.snapshot(identity: "other"), input: .bid(price: "1", artifact: "Public")))
        XCTAssertEqual(ProcurementReview.Target.notice(notice).path, "/local/autonomy/procurement?notice_id=\(notice)")
        XCTAssertNil(ProcurementReview.Target.notice("../wrong?x=y").path)
        let grant = try XCTUnwrap(review.approval(for: snapshot, input: .bid(price: "0", artifact: "Exact public specification"), operationKey: key))
        XCTAssertEqual(try object(grant), ["did": did, "revision": 7, "operation_key": key.uuidString.lowercased(),
            "action": "bid", "target_id": notice, "expected_notice_sha256": fingerprint, "price_wei": "0",
            "artifact_spec": "Exact public specification"] as NSDictionary)
        XCTAssertTrue(grant.current(for: snapshot))
        XCTAssertFalse(grant.confirmed(by:nil,for:snapshot))
        XCTAssertTrue(grant.confirmed(by:grant,for:snapshot))
        let edited=try XCTUnwrap(review.approval(for:snapshot,input:.bid(price:"1",artifact:"Changed"),operationKey:key))
        XCTAssertFalse(edited.confirmed(by:grant,for:snapshot))
        XCTAssertFalse(grant.current(for: try self.snapshot(revision: 8)))
        XCTAssertFalse(grant.current(for: try self.snapshot(paused: true)))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: Data(grant.preview.utf8)) as? NSDictionary, try object(grant))
    }

    func testTakeAndReturnedDesignProjection() throws {
        let snapshot = try snapshot(), items = try XCTUnwrap(ProcurementDesignItem.parse(design))
        let take = try XCTUnwrap(noticeReview(parcel: "parcel").approval(for: snapshot, input: .take(items), operationKey: key))
        let takeBody = try object(take)
        XCTAssertEqual(takeBody["action"] as? String, "take")
        XCTAssertEqual(takeBody["wage_wei"] as? String, "100")
        XCTAssertEqual(takeBody["expected_notice_sha256"] as? String, fingerprint)
        XCTAssertNotNil(takeBody["design_items"])
        XCTAssertNil(takeBody["price_wei"])
        for hash in [nil, fingerprint] as [String?] {
            let review = try contractReview(hash: hash, round: hash == nil ? 0 : 2)
            let grant = try XCTUnwrap(review.approval(for: snapshot, input: .design(contract, items), operationKey: key))
            let body = try object(grant)
            XCTAssertEqual(body["action"] as? String, "design")
            XCTAssertEqual(body["target_id"] as? String, contract)
            XCTAssertEqual(body["expected_returned_count"] as? Int, hash == nil ? 0 : 2)
            if let hash { XCTAssertEqual(body["expected_design_sha256"] as? String, hash) }
            else { XCTAssertTrue(body["expected_design_sha256"] is NSNull) }
            XCTAssertNil(body["wage_wei"])
            XCTAssertNil(body["expected_notice_sha256"])
        }
        XCTAssertNil(try contractReview(hash: nil, round: 0, status: "built").approval(for: snapshot, input: .design(contract, items)))
        XCTAssertNil(try contractReview(hash: nil, round: 0, copies: 2).approval(for: snapshot, input: .design(contract, items)))
    }

    func testInvalidOwnerFieldsDoNotProduceGrant() throws {
        let snapshot = try snapshot()
        for invalid in ["", "[]", "[{}]", #"[{"kind":"door","pos":[0,0,0],"size":[1,1,1],"private":"text"}]"#,
                        #"[{"kind":"door","pos":[0.0000001,0,0],"size":[1,1,1]}]"#,
                        #"[{"kind":"door","pos":[0,0,0],"size":[0,1,1]}]"#] {
            XCTAssertNil(ProcurementDesignItem.parse(invalid))
        }
        let review = try noticeReview()
        for price in ["", "00", "-1", "+1", "101", "1e1", String(repeating: "9", count: 66)] {
            XCTAssertNil(review.approval(for: snapshot, input: .bid(price: price, artifact: "Public")))
        }
        XCTAssertNil(review.approval(for: snapshot, input: .bid(price: "1", artifact: " \n")))
        XCTAssertNil(review.approval(for: snapshot, input: .bid(price: "1", artifact: String(repeating: "x", count: 4001))))
        XCTAssertNil(try noticeReview(parcel: "parcel").approval(for: snapshot, input: .bid(price: "1", artifact: "Public")))
        XCTAssertNil(try noticeReview(deadline: 89).approval(for: snapshot, input: .bid(price: "1", artifact: "Public")))
    }

    // P-MACPROC-01/02: generated scope, eligibility and public fields compared to actual encoded grant.
    func testGeneratedScopeAndPayload() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_PROCUREMENT_TEST_SEED"] ?? "") ?? 72601
        print("P-MACPROC-01/02 seed=\(seed) runs=10000")
        var state = seed
        func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; return state >> 32 }
        let snapshot = try snapshot()
        for _ in 0..<10_000 {
            let revision = Int64(next() % 3 + 6), identityMatches = next() % 2 == 0, version = Int(next() % 2 + 1)
            let price = next() % 105, budget = next() % 105, deadline = Int(next() % 105), tick = Int(next() % 105)
            let isBuild = next() % 2 == 0, open = next() % 2 == 0
            let artifact = next() % 4 == 0 ? " " : "Public-\(next())"
            let review = try noticeReview(revision: revision, identity: identityMatches ? did : "other", version: version,
                                          parcel: isBuild ? "parcel" : nil, deadline: deadline, tick: tick,
                                          budget: String(budget), status: open ? "open" : "closed")
            let grant = review.approval(for: snapshot, input: .bid(price: String(price), artifact: artifact), operationKey: key)
            let expected = revision == 7 && identityMatches && version == 1 && !isBuild && open && deadline >= tick && price <= budget && artifact != " "
            XCTAssertEqual(grant != nil, expected)
            if let grant {
                let command = try object(grant)
                XCTAssertEqual(command["target_id"] as? String, notice)
                XCTAssertEqual(command["expected_notice_sha256"] as? String, fingerprint)
                XCTAssertEqual(command["artifact_spec"] as? String, artifact)
                XCTAssertEqual(command["price_wei"] as? String, String(price))
                XCTAssertEqual(command["operation_key"] as? String, key.uuidString.lowercased())
                XCTAssertTrue(grant.confirmed(by:grant,for:snapshot))
                XCTAssertFalse(grant.confirmed(by:nil,for:snapshot))
            }
        }
    }

    // P-MACPROC-02: generated returned rounds and owner design geometry bind exactly.
    func testGeneratedDesignProjection() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_PROCUREMENT_TEST_SEED"] ?? "") ?? 72601
        print("P-MACPROC-02 design seed=\(seed) runs=10000")
        var state=seed &+ 1
        func next()->UInt64 { state=state &* 6364136223846793005 &+ 1442695040888963407; return state >> 32 }
        let snapshot=try snapshot()
        for _ in 0..<10_000 {
            let round=UInt32(next()%4), hash=round==0 ? nil : fingerprint
            let eligible=next()%3 != 0, invalidGeometry=next()%3 == 0, duplicate=next()%4 == 0
            let value=Double(next()%2000)/100.0
            let items=[ProcurementDesignItem(kind:"door",pos:[value,0,0],size:[invalidGeometry ? 0:1,2,0.3],rotY:nil,color:nil,label:"Public")]
            let review=try contractReview(hash:hash,round:round,status:eligible ? "active":"built",copies:duplicate ? 2:1)
            let grant=review.approval(for:snapshot,input:.design(contract,items),operationKey:key)
            XCTAssertEqual(grant != nil,eligible && !invalidGeometry && !duplicate)
            if let grant { let body=try object(grant); XCTAssertEqual(body["expected_returned_count"] as? UInt32,round); XCTAssertEqual(body["target_id"] as? String,contract); XCTAssertEqual(body["expected_design_sha256"] as? String,hash); XCTAssertNil(body["artifact_spec"]); }
        }
    }

    func testAuthenticatedLocalReviewAndApprovalRequest() async throws {
        let script = """
        import http.server, json
        did='\(did)'; notice='\(notice)'; fingerprint='\(fingerprint)'; key='\(key.uuidString.lowercased())'
        class Handler(http.server.BaseHTTPRequestHandler):
            def respond(self, status, body):
                self.send_response(status); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode())
            def do_GET(self):
                if self.path != '/local/autonomy/procurement?notice_id='+notice or self.headers.get('X-Brain-Secret') != 'fixture':
                    return self.respond(403,{})
                self.respond(200, {'did':did,'revision':7,'observation':{'procurement_cas_version':1,'civic_did':'did:civic:fixture','lifetime_tick':90,'notice_sha256':fingerprint,'notice':{'notice_id':notice,'title':'Fixture','spec':'Public work','budget_wei':'100','zone':'government','function_type':'library','status':'open','deadline_tick':100,'parcel_id':None}}})
            def do_POST(self):
                body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                exact={'did':did,'revision':7,'operation_key':key,'action':'bid','target_id':notice,'expected_notice_sha256':fingerprint,'price_wei':'17','artifact_spec':'Exact public specification'}
                if self.path != '/local/autonomy/procurement' or self.headers.get('X-Brain-Secret') != 'fixture' or body != exact:
                    return self.respond(409,{})
                self.respond(200,{'did':did,'revision':7})
            def log_message(self,*args): pass
        server=http.server.HTTPServer(('127.0.0.1',0),Handler)
        print(server.server_port,flush=True)
        server.serve_forever()
        """
        let pipe = Pipe(), process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-I", "-c", script]
        process.standardOutput = pipe
        try process.run()
        defer { process.terminate(); process.waitUntilExit() }
        let port = try XCTUnwrap(Int(String(decoding: pipe.fileHandleForReading.availableData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)))
        let api = BrainAPI(port: port, secret: "fixture")
        let snapshot = try snapshot()
        let review = try await api.procurementReview(.notice(notice), for: snapshot)
        let grant = try XCTUnwrap(review.approval(for: snapshot, input: .bid(price: "17", artifact: "Exact public specification"), operationKey: key))
        try await api.approveProcurement(grant, from: snapshot)
        do {
            try await api.approveProcurement(grant, from: self.snapshot(revision: 8))
            XCTFail("A stale revision must be rejected before transport")
        } catch { XCTAssertTrue(error.localizedDescription.contains("Automation changed")) }
    }
}
