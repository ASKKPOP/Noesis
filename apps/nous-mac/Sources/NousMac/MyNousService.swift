import Foundation

/// The owner's Nous and filings as returned by the Portal. The app sends the Brain's public key
/// code through the same claim and registration routes the Portal uses for Polis review.
@MainActor
struct MyNousService {
    struct Session: Hashable {
        let did: String
        let grid: URL
        private let generation = UUID()
    }

    struct Overview: Decodable {
        let humanDID: String
        let owned: [OwnedNous]
        let registrations: [Registration]

        enum CodingKeys: String, CodingKey {
            case humanDID = "human_did", owned = "nous", registrations
        }
    }

    struct OwnedNous: Decodable, Identifiable {
        let did: String
        let grid: String
        let civicStatus: String
        let presence: String?
        let lastSeenTick: Int?
        var id: String { did }

        enum CodingKeys: String, CodingKey {
            case did = "nous_did", grid = "grid_id", civicStatus = "civic_status", presence
            case lastSeenTick = "last_seen_tick"
        }
    }

    struct LegacyNous: Decodable {
        let did: String
        let name: String
        let region: String?
    }

    struct Registration: Decodable, Identifiable {
        let id: String
        let nousDID: String
        let grid: String
        let status: String
        let reason: String?
        let filedTick: Int

        enum CodingKeys: String, CodingKey {
            case id = "request_id", nousDID = "nous_did", grid = "target_grid", status
            case reason = "reason_code", filedTick = "filed_tick"
        }

        var statusLabel: String {
            switch status {
            case "requested": return "Waiting for Portal pre-screen"
            case "polis_pending": return "Waiting for Polis review"
            case "approved": return "Approved"
            case "rejected": return "Rejected"
            default: return status
            }
        }
    }

    struct Snapshot {
        let owner: Session
        let owned: [OwnedNous]
        let legacy: LegacyNous?
        let legacyLookupFailed: Bool
        let registrations: [Registration]

        /// P-MACMYNOUS-02. Grid results are only visible under the session that requested them.
        func visible(for current: Session?) -> Snapshot? { owner == current ? self : nil }
    }

    struct Problem: LocalizedError {
        let message: String
        var needsCitizenship = false
        var errorDescription: String? { message }

        static let changed = Problem(message: "The Grid sign-in changed. Try again.")
        static let unreadable = Problem(message: "The Grid's answer could not be read.")
        static let unreachable = Problem(message: "The Grid did not answer. Try again.")

        static func refusal(_ reply: Reply) -> Self {
            struct Refusal: Decodable { let error: String }
            let code = (try? JSONDecoder().decode(Refusal.self, from: reply.data))?.error
            switch code {
            case "unknown_nous": return Problem(message: "The Grid did not accept that Nous ID.")
            case "invalid_brain_public_key": return Problem(message: "Use the public Brain key code shown when the Brain starts.")
            case "not_owner": return Problem(message: "Your account has not claimed this Nous.")
            case "founding_nous_operator_only": return Problem(message: "Only a Grid operator can register a founding Nous.")
            case "civic_did_required", "immigration_required":
                return Problem(message: "Join the Grid as a citizen before registering a Nous.", needsCitizenship: true)
            case "already_registered": return Problem(message: "This Nous already has a Civic-DID.")
            case "registration_exists": return Problem(message: "A registration is already in progress or approved.")
            case "refile_next_tick": return Problem(message: "Wait for the next Grid tick and file again.")
            default:
                if reply.status == 401 {
                    return Problem(message: "Your Grid session ended. Sign in again under Grid Access.")
                }
                return Problem(message: "The Grid refused the request (\(code ?? "HTTP \(reply.status)")).")
            }
        }
    }

    typealias Reply = (status: Int, data: Data)
    let session: Session
    let currentSession: @MainActor () -> Session?
    let send: @MainActor (_ method: String, _ path: String, _ body: [String: Any]?) async -> Reply?

    private var isCurrent: Bool { !Task.isCancelled && currentSession() == session }

    func load() async -> Result<Snapshot, Problem> {
        guard isCurrent else { return .failure(.changed) }
        let answer = await send("GET", "/api/v1/portal/me/overview", nil)
        guard isCurrent else { return .failure(.changed) }
        guard let answer else { return .failure(.unreachable) }
        guard answer.status == 200 else { return .failure(.refusal(answer)) }
        guard let overview = try? JSONDecoder().decode(Overview.self, from: answer.data) else {
            return .failure(.unreadable)
        }
        guard overview.humanDID == session.did else { return .failure(.changed) }

        var legacy: LegacyNous?
        var legacyLookupFailed = false
        if overview.owned.isEmpty {
            struct LegacyAnswer: Decodable { let nous: LegacyNous? }
            let legacyAnswer = await send("GET", "/api/v1/portal/human/me/nous", nil)
            guard isCurrent else { return .failure(.changed) }
            if let legacyAnswer, legacyAnswer.status == 200,
               let record = try? JSONDecoder().decode(LegacyAnswer.self, from: legacyAnswer.data) {
                legacy = record.nous
            } else {
                legacyLookupFailed = true
            }
        }
        return .success(Snapshot(owner: session, owned: overview.owned, legacy: legacy,
                                 legacyLookupFailed: legacyLookupFailed, registrations: overview.registrations))
    }

    // P-MACMYNOUS-01. File only after this session has claimed the same Nous.
    func file(did: String, publicKey: String) async -> Result<Void, Problem> {
        struct Claim: Decodable {
            let ok: Bool
            let human_did: String
            let nous_did: String
        }
        struct Filing: Decodable {
            let status: String
            let request_id: String
        }
        guard Self.accepts(did: did), !publicKey.isEmpty else {
            return .failure(Problem(message: "Enter a Nous ID and its public Brain key code."))
        }
        guard isCurrent else { return .failure(.changed) }
        let path = "/api/v1/portal/nous/\(did)"
        let claimed = await send("POST", path + "/claim", nil)
        guard isCurrent else { return .failure(.changed) }
        guard let claimed else { return .failure(.unreachable) }
        guard claimed.status == 200 else { return .failure(.refusal(claimed)) }
        guard let claim = try? JSONDecoder().decode(Claim.self, from: claimed.data),
              claim.ok, claim.human_did == session.did, claim.nous_did == did else {
            return .failure(.unreadable)
        }
        let filed = await send("POST", path + "/registration", ["brain_public_key_x": publicKey])
        guard isCurrent else { return .failure(.changed) }
        guard let filed else { return .failure(.unreachable) }
        guard filed.status == 201 else { return .failure(.refusal(filed)) }
        guard let receipt = try? JSONDecoder().decode(Filing.self, from: filed.data),
              receipt.status == "requested", !receipt.request_id.isEmpty else { return .failure(.unreadable) }
        return .success(())
    }

    static func accepts(did: String) -> Bool {
        // Same DID forms as the Portal filing route, restricted to ASCII path characters.
        did.utf8.allSatisfy { $0 < 128 }
            && did.lowercased().range(of: #"\Adid:noesis:(?:nous:[a-z0-9_:\-]+|sophia|hermes|themis)\z"#,
                                      options: .regularExpression) != nil
    }
}
