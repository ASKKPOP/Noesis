import XCTest
@testable import NousMac

final class ActivityCandidateApprovalTests: XCTestCase {
    private let did = "did:noesis:nous:fixture"
    private let key = UUID(uuidString: "12345678-1234-4123-8123-123456789abc")!
    private let fingerprint = String(repeating: "a", count: 64)

    private func target(_ kind: ActivityCandidateKind) -> String {
        switch kind {
        case .physics: return "Moon"
        case .move: return "agora"
        case .join, .leave: return "genesis:residential:0001"
        }
    }
    private func raw(_ kind: ActivityCandidateKind, identity: String? = nil, revision: UInt64 = 3,
                     deadline: UInt64? = 9, eligible: Bool = true, projectionHash: String? = nil,
                     clock: UInt64 = 5, lifetime: UInt64 = 100, includeDeadline: Bool = true) -> [String: Any] {
        var goal: [String: Any] = ["goal_id": "g-1", "goal_revision": 7, "description": "Private goal",
                                   "tasks": [["task_id": 2, "description": "Private pending task"]]]
        if includeDeadline { goal["deadline_tick"] = deadline.map { $0 as Any } ?? NSNull() }
        var observation: [String: Any] = ["grid_name": "genesis", "civic_did": "did:civic:noesis:fixture", "lifetime_tick": lifetime]
        if kind == .physics {
            observation["comparison_cas_version"] = 1; observation["eligible"] = eligible; observation["count"] = 1
            observation["environments"] = [["environment": ["name": target(kind), "gravity_ms2": 1.6,
                "solar_constant_wm2": 1000, "orbital_ref_radius_km": 1000, "light_delay_ms": 3,
                "min_stable_altitude_km": 100], "environment_sha256": projectionHash ?? fingerprint]]
        } else {
            observation["movement_cas_version"] = 1; observation["clock_tick"] = clock
            observation["projection_sha256"] = projectionHash ?? fingerprint
            observation["projection"] = ["action": kind.rawValue, "target": target(kind),
                "origin_region": kind == .move ? "library" as Any : NSNull(),
                "permission": kind == .move ? "public_region" : kind == .join ? "allowlist" : "present",
                "structure_visibility": kind == .move ? NSNull() as Any : "private",
                "eligible": eligible, "hidden": false, "present": kind == .leave,
                "cost_wei": "0", "travel_cost_ticks": kind == .move ? 2 : 0, "travel_budget_ticks": kind == .move ? 2 : 0]
        }
        return ["did": identity ?? did, "policy_revision": revision, "observation": observation, "goals": [goal]]
    }
    private func review(_ kind: ActivityCandidateKind, _ raw: [String: Any]) throws -> ActivityCandidateReview {
        let data = try JSONSerialization.data(withJSONObject: raw)
        let decoded = try JSONDecoder().decode(ActivityCandidateReview.Raw.self, from: data)
        return try ActivityCandidateReview(decoded, kind: kind, expectedDID: did, target: target(kind))
    }
    private func input(_ kind: ActivityCandidateKind) -> ActivityCandidateInput {
        ActivityCandidateInput(target: target(kind), goalID: "g-1", taskID: 2,
            spec: Dictionary(uniqueKeysWithValues: ActivityCandidateInput.physicsFields.map { ($0.key, "1.25") }),
            actionBudget: "5", travelBudget: "8", relevance: "7500", consent: true)
    }

    func testExactFourApprovalShapesAndCurrentScope() throws {
        for kind in ActivityCandidateKind.allCases {
            let r = try review(kind, raw(kind))
            let a = try XCTUnwrap(input(kind).approval(review: r, tick: 5, planID: key))
            let b = a.body
            XCTAssertEqual(b["did"] as? String, did)
            XCTAssertEqual(b["policy_revision"] as? UInt64, 3)
            XCTAssertEqual(b["goal_id"] as? String, "g-1")
            XCTAssertEqual(b["goal_revision"] as? UInt64, 7)
            XCTAssertEqual(b["task_id"] as? UInt64, 2)
            XCTAssertEqual(b["plan_id"] as? String, key.uuidString.lowercased())
            XCTAssertNil(b["description"])
            if kind == .physics {
                XCTAssertEqual(Set(b.keys), Set(["did","policy_revision","goal_id","goal_revision","task_id","plan_id","relevance","env","expected_environment_sha256","spec","check_budget","public_spec"]))
                XCTAssertEqual(b["env"] as? String, target(kind)); XCTAssertEqual(b["expected_environment_sha256"] as? String, fingerprint)
                XCTAssertEqual((b["spec"] as? [String: Double])?.count, 12)
                XCTAssertEqual(b["public_spec"] as? Bool, true)
            } else {
                XCTAssertEqual(Set(b.keys), Set(["did","policy_revision","goal_id","goal_revision","task_id","plan_id","relevance","action","target","expected_projection_sha256","move_budget","travel_tick_budget","visibility_consent"]))
                XCTAssertEqual(b["action"] as? String, kind.rawValue); XCTAssertEqual(b["target"] as? String, target(kind))
                XCTAssertEqual(b["expected_projection_sha256"] as? String, fingerprint)
                XCTAssertEqual(b["visibility_consent"] as? Bool, true)
            }
            XCTAssertTrue(a.stillCurrent(r, tick: 5))
            XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, revision: 4)), tick: 5))
            XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, projectionHash: String(repeating: "b", count: 64))), tick: 5))
            XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, deadline: 4)), tick: 5))
            XCTAssertThrowsError(try review(kind, raw(kind, identity: "other")))
            XCTAssertThrowsError(try review(kind, raw(kind, includeDeadline: false)))
            if kind != .physics {
                XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, clock: 5, lifetime: 101)), tick: 5))
            }
        }
        XCTAssertNil(ActivityCandidateKind.move.path(did: did, target: "agora?other=1"))
        XCTAssertNil(ActivityCandidateKind.join.path(did: did, target: "genesis:residential:0001\n"))
    }

    // P-MACCOMP-01 P-MACCOMP-02: generated current deadline, budget, consent, identity and exact evidence projection.
    func testGeneratedApprovalAndStaleness() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_COMPARISON_TEST_SEED"] ?? "") ?? 1729
        print("P-MACCOMP-01 P-MACCOMP-02 seed=\(seed) cases=1000")
        var random = seed
        func next() -> UInt64 { random = random &* 6364136223846793005 &+ 1442695040888963407; return random >> 32 }
        for _ in 0..<1000 {
            let kind = ActivityCandidateKind.allCases[Int(next() % 4)]
            let deadline = next() % 20, budget = next() % 4, travel = next() % 7, relevance = next() % 12000
            let permitted = next() % 2 == 0, consent = next() % 2 == 0
            let current = next() % 12
            let r = try review(kind, raw(kind, deadline: deadline, eligible: permitted))
            var i = input(kind)
            i.actionBudget = String(budget); i.travelBudget = String(travel); i.relevance = String(relevance); i.consent = consent
            let actual = i.approval(review: r, tick: current, planID: key)
            let effective = kind == .physics ? current : max(current, 5)
            let cost = kind == .move ? UInt64(2) : 0
            let expected = permitted && consent && budget > 0 && relevance <= 10000 && deadline >= effective
                && (kind == .physics || (travel >= cost && deadline >= effective + cost))
            XCTAssertEqual(actual != nil, expected)
            if let a = actual {
                XCTAssertTrue(a.stillCurrent(r, tick: current))
                XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, revision: 4, deadline: deadline)), tick: current))
                XCTAssertFalse(a.stillCurrent(try review(kind, raw(kind, deadline: deadline, projectionHash: String(repeating: "b", count: 64))), tick: current))
                XCTAssertEqual(a.body["plan_id"] as? String, key.uuidString.lowercased())
            }
        }
    }

    func testAuthenticatedActualAPIContract() async throws {
        var fixtures: [String:Any] = [:]
        var bodies: [String:Any] = [:]
        for kind in ActivityCandidateKind.allCases {
            let data = raw(kind)
            fixtures[kind.rawValue] = data
            let grant = try XCTUnwrap(input(kind).approval(review: review(kind, data), tick: 5, planID: key))
            bodies[kind.rawValue] = grant.body
        }
        let encoded = try JSONSerialization.data(withJSONObject: ["fixtures": fixtures, "bodies": bodies])
        let script = """
        import http.server, json, urllib.parse, base64
        config=json.loads(base64.b64decode('\(encoded.base64EncodedString())'))
        class Handler(http.server.BaseHTTPRequestHandler):
            def respond(self,status,body):
                self.send_response(status); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode())
            def do_GET(self):
                p=urllib.parse.urlsplit(self.path); q=urllib.parse.parse_qs(p.query)
                kind='physics_check' if p.path.endswith('/physics') else q.get('action',[''])[0]
                if self.headers.get('X-Brain-Secret')!='fixture' or q.get('did')!=['\(did)'] or kind not in config['fixtures']: return self.respond(403,{})
                if kind!='physics_check' and q.get('target')!=[config['bodies'][kind]['target']]: return self.respond(409,{})
                self.respond(200,config['fixtures'][kind])
            def do_POST(self):
                body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                kind='physics_check' if self.path.endswith('/physics') else body.get('action')
                if self.headers.get('X-Brain-Secret')!='fixture' or body!=config['bodies'].get(kind): return self.respond(409,{})
                self.respond(200,{'comparison_only':True,'plan_id':body['plan_id']})
            def log_message(self,*args): pass
        server=http.server.HTTPServer(('127.0.0.1',0),Handler)
        print(server.server_port,flush=True)
        server.serve_forever()
        """
        let process = Process(), pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3"); process.arguments = ["-I","-c",script]
        process.standardOutput = pipe
        try process.run()
        defer { process.terminate(); process.waitUntilExit() }
        let port = try XCTUnwrap(Int(String(decoding: pipe.fileHandleForReading.availableData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)))
        let api = BrainAPI(port: port, secret: "fixture")
        for kind in ActivityCandidateKind.allCases {
            let r = try await api.activityCandidateReview(kind, did: did, target: target(kind))
            let approval = try XCTUnwrap(input(kind).approval(review: r, tick: 5, planID: key))
            try await api.approveActivityCandidate(approval, tick: 5)
            do {
                try await api.approveActivityCandidate(approval, tick: 5, scopeIsCurrent: { false })
                XCTFail("A changed local Nous scope must be held")
            } catch { XCTAssertTrue(error.localizedDescription.contains("active Nous changed")) }
            do {
                try await api.approveActivityCandidate(approval, tick: 10)
                XCTFail("Expired approval must be held before registration")
            } catch { XCTAssertTrue(error.localizedDescription.contains("changed")) }
        }
    }
}
