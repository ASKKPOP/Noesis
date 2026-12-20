import CryptoKit
import Foundation

struct CurationReview: Decodable, Equatable {
    let did: String
    let revision: Int64
    let observation: Observation
    struct Term: Decodable, Equatable {
        let termKey: String
        let startLifetimeTick, endLifetimeTick: Int64
        enum CodingKeys: String, CodingKey {
            case termKey = "term_key", startLifetimeTick = "start_lifetime_tick", endLifetimeTick = "end_lifetime_tick"
        }
    }
    struct Entry: Decodable, Equatable {
        let entryId, contentHash, title, body, category, status: String
        let pinned: Bool
        enum CodingKeys: String, CodingKey {
            case entryId = "entry_id", contentHash = "content_hash", title, body, category, status, pinned
        }
        var valid: Bool {
            CurationReview.uuid(entryId) && status == "published" &&
            SHA256.hash(data: Data((title + "\n" + body).utf8)).map { String(format: "%02x", $0) }.joined() == contentHash
        }
    }
    struct Observation: Decodable, Equatable {
        let version: Int
        let civicDid: String
        let lifetimeTick: Int64
        let term: Term
        let categories: [String]
        let entry: Entry?
        let entrySHA256: String?
        enum CodingKeys: String, CodingKey {
            case version = "curation_cas_version", civicDid = "civic_did", lifetimeTick = "lifetime_tick"
            case term, categories, entry, entrySHA256 = "entry_sha256"
        }
    }

    static func uuid(_ value: String) -> Bool {
        value.range(of: #"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"#, options: .regularExpression) != nil
    }
    static func digest(_ value: String) -> Bool {
        value.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil
    }
    func current(for snapshot: AutonomySnapshot, entryID: String) -> Bool {
        did == snapshot.did && revision == snapshot.revision && snapshot.automaticActive && !snapshot.paused &&
        observation.version == 1 && observation.civicDid.hasPrefix("did:civic:noesis:") &&
        Self.uuid(observation.term.termKey) && observation.term.startLifetimeTick >= 0 &&
        observation.term.startLifetimeTick <= observation.lifetimeTick &&
        observation.lifetimeTick < observation.term.endLifetimeTick &&
        observation.term.endLifetimeTick <= 9_007_199_254_740_991 &&
        observation.entry?.entryId == entryID && observation.entry?.valid == true &&
        observation.entrySHA256.map(Self.digest) == true
    }
}

struct CurationApproval: Equatable {
    enum Action: String, CaseIterable, Identifiable {
        case pin, flag, categorize, link
        var id: String { rawValue }
        var title: String { rawValue.capitalized }
    }
    let did: String
    let revision: Int64
    let action: Action
    let body: Data
    let preview: String

    func current(for snapshot: AutonomySnapshot) -> Bool {
        did == snapshot.did && revision == snapshot.revision && snapshot.automaticActive && !snapshot.paused
    }

    static func make(review: CurationReview, related: CurationReview?, snapshot: AutonomySnapshot,
                     action: Action, category: String) -> CurationApproval? {
        guard let entry = review.observation.entry,
              review.current(for: snapshot, entryID: entry.entryId),
              let fingerprint = review.observation.entrySHA256 else { return nil }
        var fields: [String: Any] = [
            "did": snapshot.did, "revision": snapshot.revision, "operation_key": UUID().uuidString.lowercased(),
            "term_key": review.observation.term.termKey, "entry_id": entry.entryId,
            "expected_entry_sha256": fingerprint, "action": action.rawValue,
            "category": NSNull(), "related_entry_id": NSNull(), "expected_related_sha256": NSNull()
        ]
        switch action {
        case .pin:
            guard !entry.pinned else { return nil }
        case .flag: break
        case .categorize:
            guard category != entry.category, !category.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  category.utf16.count <= 32, review.observation.categories.contains(category) else { return nil }
            fields["category"] = category
        case .link:
            guard let related, let target = related.observation.entry, let hash = related.observation.entrySHA256,
                  related.current(for: snapshot, entryID: target.entryId),
                  related.observation.civicDid == review.observation.civicDid,
                  related.observation.term == review.observation.term, target.entryId != entry.entryId else { return nil }
            fields["related_entry_id"] = target.entryId
            fields["expected_related_sha256"] = hash
        }
        guard let body = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys, .prettyPrinted]),
              let preview = String(data: body, encoding: .utf8) else { return nil }
        return .init(did: snapshot.did, revision: snapshot.revision, action: action, body: body, preview: preview)
    }
}
