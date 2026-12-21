import Foundation
import CryptoKit

struct ComplaintSelection: Codable, Equatable {
    let accused_civic_did: String
    let cited_law_id: String
    let evidence_event_ids: [Int64]
    var valid: Bool {
        accused_civic_did.hasPrefix("did:civic:noesis:") && UUID(uuidString:cited_law_id)?.uuidString.lowercased() == cited_law_id
            && (1...10).contains(evidence_event_ids.count)
            && evidence_event_ids.allSatisfy { (1...9_007_199_254_740_991).contains($0) }
            && evidence_event_ids == Array(Set(evidence_event_ids)).sorted()
    }

}
struct ComplaintReview: Decodable, Equatable {
    let did: String
    let revision: Int64
    let observation: Observation
    struct Observation: Decodable, Equatable {
        let civic_cas_version: Int
        let civic_did: String
        let lifetime_tick: Int64
        let candidate: Candidate
    }
    struct Candidate: Decodable, Equatable {
        let source_json: String
        let source_sha256: String
    }
    private struct Source: Decodable {
        let selection: ComplaintSelection
        let complainant: String
        let law: Law
        let evidence: [Evidence]
        struct Law: Decodable { let law: Rule; struct Rule: Decodable { let id:String; let status:String } }
        struct Evidence: Decodable { let id:Int64; let event_hash:String }
    }
    func current(for snapshot: AutonomySnapshot, selection: ComplaintSelection) -> Bool {
        let o=observation, data=Data(o.candidate.source_json.utf8)
        guard snapshot.automaticActive, !snapshot.paused, did == snapshot.did, revision == snapshot.revision,
              selection.valid, o.civic_cas_version == 1, o.lifetime_tick >= 0, data.count <= 256_000,
              ProcurementReview.hash(o.candidate.source_sha256),
              SHA256.hash(data:data).map({String(format:"%02x",$0)}).joined() == o.candidate.source_sha256,
              let source=try? JSONDecoder().decode(Source.self,from:data), source.selection == selection,
              source.complainant == o.civic_did, source.complainant != selection.accused_civic_did,
              source.law.law.id == selection.cited_law_id, source.law.law.status == "active",
              source.evidence.map(\.id) == selection.evidence_event_ids,
              source.evidence.allSatisfy({ProcurementReview.hash($0.event_hash)}) else { return false }
        return true
    }
    func approval(for snapshot: AutonomySnapshot, selection: ComplaintSelection) -> ComplaintGrant? {
        guard current(for:snapshot,selection:selection) else { return nil }
        return .init(did:did,revision:revision,operation_key:UUID().uuidString.lowercased(),selection:selection,
                     expected_source_sha256:observation.candidate.source_sha256)
    }
}
struct ComplaintGrant: Codable, Equatable {
    let did: String
    let revision: Int64
    let operation_key: String
    let selection: ComplaintSelection
    let expected_source_sha256: String
    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision
            && ProcurementReview.uuid(operation_key) && selection.valid && ProcurementReview.hash(expected_source_sha256)
    }
}
