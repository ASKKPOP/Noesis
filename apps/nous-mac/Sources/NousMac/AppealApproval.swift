import Foundation
import CryptoKit

/// P-MACAPPEAL-01: the owner previews a current own Grid sanction and exact private grounds.
struct AppealReview: Decodable, Equatable {
    let did: String
    let revision: Int64
    let observation: Observation
    let pending: Pending?

    struct Observation: Decodable, Equatable {
        let version: Int
        let civicDid: String
        let lifetimeTick: Int64
        let sanctions: [Card]
        let count: Int
        enum CodingKeys: String, CodingKey {
            case version = "appeal_cas_version", civicDid = "civic_did", lifetimeTick = "lifetime_tick", sanctions, count
        }
    }
    struct Card: Decodable, Equatable, Identifiable {
        let sanction: Sanction
        let hash: String
        var id: String { sanction.id }
        enum CodingKeys: String, CodingKey { case sanction, hash = "sanction_sha256" }
        func valid(at now: Int64) -> Bool {
            guard sanction.valid, sanction.executedTick <= now, ProcurementReview.hash(hash) else { return false }
            // Every interpolated string is an already-validated UUID or closed sanction kind.
            let s = sanction
            let exact = "{\"sanction_id\":\"\(s.id)\",\"charge_id\":\"\(s.chargeID)\",\"trial_case_id\":\"\(s.trialCaseID)\",\"sanction_type\":\"\(s.kind)\",\"alleged_law_id\":\"\(s.lawID)\",\"executed_tick\":\(s.executedTick)}"
            return SHA256.hash(data: Data(exact.utf8)).map { String(format: "%02x", $0) }.joined() == hash
        }
    }
    struct Sanction: Decodable, Equatable {
        let id: String
        let chargeID: String
        let trialCaseID: String
        let kind: String
        let lawID: String
        let executedTick: Int64
        enum CodingKeys: String, CodingKey {
            case id = "sanction_id", chargeID = "charge_id", trialCaseID = "trial_case_id", kind = "sanction_type", lawID = "alleged_law_id", executedTick = "executed_tick"
        }
        var valid: Bool {
            ProcurementReview.uuid(id) && [chargeID, trialCaseID, lawID].allSatisfy { UUID(uuidString:$0) != nil && $0.utf8.count == 36 } && ["warning", "fine", "freeze", "exile"].contains(kind) && executedTick >= 0
        }
    }
    struct Pending: Decodable, Equatable {
        let grant: AppealGrant
        let phase: String
    }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision && revision >= 0 && revision <= 9_007_199_254_740_991
            && observation.version == 1 && observation.civicDid.hasPrefix("did:civic:") && observation.lifetimeTick >= 0 && observation.lifetimeTick <= 9_007_199_254_740_991
            && observation.sanctions.count == observation.count && observation.count <= 100
            && Set(observation.sanctions.map(\.id)).count == observation.count
            && observation.sanctions.allSatisfy { $0.valid(at: observation.lifetimeTick) }
    }
    func approval(for snapshot: AutonomySnapshot, sanctionID: String, grounds: String, operationKey: UUID = UUID()) -> AppealGrant? {
        guard current(for: snapshot), let card = observation.sanctions.first(where: { $0.id == sanctionID }), AppealGrant.validGrounds(grounds) else { return nil }
        var key = operationKey.uuidString.lowercased()
        if let pending {
            guard pending.grant.did == did, pending.phase != "hold" else { return nil }
            if pending.phase == "sent" {
                guard pending.grant.sanctionID == card.id, pending.grant.sanctionHash == card.hash, pending.grant.grounds == grounds else { return nil }
                key = pending.grant.operationKey
            } else if pending.phase == "ready", pending.grant.sanctionID == card.id, pending.grant.sanctionHash == card.hash, pending.grant.grounds == grounds {
                key = pending.grant.operationKey
            } else if pending.phase != "ready" { return nil }
        }
        guard ProcurementReview.uuid(key) else { return nil }
        return AppealGrant(did: did, revision: revision, operationKey: key, sanctionID: card.id, sanctionHash: card.hash, grounds: grounds)
    }
}

struct AppealGrant: Codable, Equatable {
    let did: String
    let revision: Int64
    let operationKey: String
    let sanctionID: String
    let sanctionHash: String
    let grounds: String
    enum CodingKeys: String, CodingKey {
        case did, revision, operationKey = "operation_key", sanctionID = "sanction_id", sanctionHash = "expected_sanction_sha256", grounds
    }
    static func validGrounds(_ value: String) -> Bool {
        !value.isEmpty && value == value.trimmingCharacters(in: .whitespacesAndNewlines) && value.utf16.count <= 4000 && !value.hasPrefix("\u{FEFF}") && !value.hasSuffix("\u{FEFF}")
    }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision && revision >= 0 && revision <= 9_007_199_254_740_991
            && ProcurementReview.uuid(operationKey) && ProcurementReview.uuid(sanctionID) && ProcurementReview.hash(sanctionHash) && Self.validGrounds(grounds)
    }
}
