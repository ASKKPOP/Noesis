import Foundation
import CoreFoundation

struct WorkApprovalReview: Decodable, Equatable {
    let did: String
    let revision: Int64
    let observation: Observation

    struct Observation: Decodable, Equatable {
        let workCasVersion: Int
        let civicDid: String
        let kind: String
        let work: Card?
        let workSha256: String?
        let may: [String]?
        let works: [Card]?
        let count: Int?
        enum CodingKeys: String, CodingKey {
            case kind, work, may, works, count
            case workCasVersion = "work_cas_version", civicDid = "civic_did", workSha256 = "work_sha256"
        }
    }
    struct Card: Decodable, Equatable {
        let id: String
        let version: Int64
        let grid: String
        let goal: String
        let stage: String
        let owner: String
        let builder: String
        enum CodingKeys: String, CodingKey {
            case id = "work_id", version, grid, goal, stage, owner, builder
        }
    }

    func current(for snapshot: AutonomySnapshot) -> Bool {
        did == snapshot.did && revision == snapshot.revision && snapshot.automaticActive && !snapshot.paused &&
        observation.workCasVersion == 1 && observation.kind == "nous" && observation.civicDid.hasPrefix("did:civic:noesis:")
    }
}

struct WorkApproval: Equatable {
    enum Action: String, CaseIterable, Identifiable {
        case create, answer, define, plan, planApprove = "plan_approve", verify, notice
        var id: String { rawValue }
        var title: String {
            switch self {
            case .create: "Create Work Card"
            case .answer: "Answer request"
            case .define: "Define Work"
            case .plan: "Set plan"
            case .planApprove: "Approve plan"
            case .verify: "Verify evidence"
            case .notice: "Publish notice"
            }
        }
        var op: String {
            switch self {
            case .plan: "set_plan"
            case .planApprove: "approve_plan"
            case .notice: "announce"
            default: rawValue
            }
        }
        var example: String {
            switch self {
            case .create: "{\"goal\":\"\",\"for_whom\":\"\",\"builder\":\"\"}"
            case .answer: "{\"accept\":true,\"reason\":\"\"}"
            case .define: "{\"for_what\":\"\",\"how\":\"\",\"which\":[],\"checks\":[\"\"]}"
            case .plan: "{\"steps\":[{\"do\":\"\",\"by_tick\":0}]}"
            case .planApprove: "{}"
            case .verify: "{\"confirm\":true,\"reason\":\"\"}"
            case .notice: "{\"goal_info\":\"\",\"guide\":\"\",\"presentation\":\"\"}"
            }
        }
    }
    let did: String
    let revision: Int64
    let civicDid: String
    let key: String
    let action: Action
    let body: Data

    var preview: String { String(data: body, encoding: .utf8) ?? "" }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        did == snapshot.did && revision == snapshot.revision && snapshot.automaticActive && !snapshot.paused
    }
    static func make(review: WorkApprovalReview, snapshot: AutonomySnapshot, action: Action, publicJSON: String) -> WorkApproval? {
        guard review.current(for: snapshot), let data = publicJSON.data(using: .utf8),
              let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], valid(action, fields) else { return nil }
        let obs = review.observation
        let card = obs.work
        let hash = obs.workSha256
        if action == .create {
            guard card == nil, obs.works != nil, obs.count == obs.works?.count else { return nil }
        } else {
            guard let card, UUID(uuidString: card.id)?.uuidString.lowercased() == card.id, card.version > 0,
                  let hash, hash.count == 64, hash.allSatisfy({ "0123456789abcdef".contains($0) }),
                  obs.may?.contains(action.op) == true else { return nil }
        }
        let key = UUID().uuidString.lowercased()
        let value: [String: Any] = ["did": snapshot.did, "revision": snapshot.revision, "operation_key": key,
            "action": action.rawValue, "work_id": card?.id as Any? ?? NSNull(), "version": card?.version as Any? ?? NSNull(),
            "expected_work_sha256": hash as Any? ?? NSNull(), "public_fields": fields]
        guard let body = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .prettyPrinted]) else { return nil }
        return WorkApproval(did: snapshot.did, revision: snapshot.revision, civicDid: obs.civicDid, key: key, action: action, body: body)
    }

    private static func valid(_ action: Action, _ fields: [String: Any]) -> Bool {
        func exact(_ keys: [String]) -> Bool { Set(fields.keys) == Set(keys) }
        func text(_ value: Any?, max: Int = 1000, empty: Bool = false) -> Bool {
            guard let s = value as? String, s.utf16.count <= max, s == s.trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
            return empty || !s.isEmpty
        }
        func strings(_ value: Any?, minimum: Int, max: Int, limit: Int) -> Bool {
            guard let a = value as? [Any], a.count >= minimum, a.count <= max else { return false }
            return a.allSatisfy { text($0, max: limit) }
        }
        func bool(_ value: Any?) -> Bool? {
            guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
            return n.boolValue
        }
        func tick(_ value: Any?) -> Bool {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return false }
            let d = n.doubleValue
            return d.isFinite && d >= 0 && d <= 9_007_199_254_740_991 && d.rounded() == d
        }
        switch action {
        case .create:
            return exact(["goal","for_whom","builder"]) && text(fields["goal"], max: 500) && text(fields["for_whom"], max: 200) &&
                text(fields["builder"], max: 255) && (fields["builder"] as? String)?.hasPrefix("did:civic:noesis:") == true
        case .answer:
            guard exact(["accept","reason"]), let accept = bool(fields["accept"]) else { return false }
            return text(fields["reason"], empty: accept)
        case .define:
            return exact(["for_what","how","which","checks"]) && text(fields["for_what"]) && text(fields["how"]) &&
                strings(fields["which"], minimum: 0, max: 20, limit: 120) && strings(fields["checks"], minimum: 1, max: 20, limit: 300)
        case .plan:
            guard exact(["steps"]), let steps = fields["steps"] as? [[String:Any]], !steps.isEmpty, steps.count <= 50 else { return false }
            return steps.allSatisfy { Set($0.keys) == ["do","by_tick"] && text($0["do"]) && tick($0["by_tick"]) }
        case .planApprove: return fields.isEmpty
        case .verify: return exact(["confirm","reason"]) && bool(fields["confirm"]) != nil && text(fields["reason"])
        case .notice:
            return exact(["goal_info","guide","presentation"]) && ["goal_info","guide","presentation"].allSatisfy { text(fields[$0], max: 4000) }
        }
    }
}
