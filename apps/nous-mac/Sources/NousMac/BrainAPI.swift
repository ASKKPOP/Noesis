import Foundation

/// Any JSON value. The Brain's local state is read defensively: a field that is missing
/// or of another shape shows as empty rather than failing the whole screen.
enum JSON: Decodable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }

    subscript(key: String) -> JSON {
        if case .object(let o) = self { return o[key] ?? .null }
        return .null
    }

    var items: [JSON] {
        if case .array(let a) = self { return a }
        return []
    }

    var fields: [(key: String, value: JSON)] {
        if case .object(let o) = self { return o.sorted { $0.key < $1.key } }
        return []
    }

    var isNull: Bool { self == .null }

    /// The value as it reads to a person; empty for null.
    var text: String {
        switch self {
        case .null: return ""
        case .bool(let b): return b ? "yes" : "no"
        case .number(let n): return n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
        case .string(let s): return s
        case .array(let a): return a.map(\.text).joined(separator: ", ")
        case .object(let o): return o.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value.text)" }.joined(separator: ", ")
        }
    }
}

/// One thing the Nous did while answering (D-MIND-16): a tool it ran — its own, or the Grid's.
struct ChatAction: Codable, Equatable {
    let tool: String
    /// "read" or "act" for a Grid tool, "own" for the Nous's own tools.
    let kind: String
    /// The Grid said no; the Nous's reply says which rule.
    let refused: Bool
    /// What the tool was asked and what it answered, as the stream showed it; nil when not seen
    /// and for older saved chats.
    var input: String? = nil
    var output: String? = nil
}

/// The Brain's answer to a chat message: the reply and what the Nous did to give it.
struct ChatReply: Equatable {
    let text: String
    let actions: [ChatAction]

    init(text: String, actions: [ChatAction] = []) {
        self.text = text
        self.actions = actions
    }

    /// Read defensively: a missing or odd `actions` field is no actions. `/local/chat` puts the text
    /// under `reply`; the stream's reply event puts it under `text`.
    init(_ json: JSON, textKey: String = "reply") {
        text = json[textKey].text
        actions = json["actions"].items.compactMap { a in
            let tool = a["tool"].text
            guard !tool.isEmpty else { return nil }
            return ChatAction(tool: tool, kind: a["kind"].text, refused: a["refused"] == .bool(true))
        }
    }
}

struct BrainAPIError: LocalizedError {
    let message: String
    /// Nothing answered on the Brain's port at all (not a late or refused answer).
    var notAnswering = false
    var errorDescription: String? { message }
}

/// The Brain's local HTTP interface on this machine.
struct BrainAPI {
    let port: Int
    let secret: String

    private func request(_ path: String, body: Data? = nil, timeout: TimeInterval) async throws -> Data {
        guard let url = URL(string: "http://127.0.0.1:\(port)\(path)") else {
            throw BrainAPIError(message: "Bad address for the Brain.")
        }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.setValue(secret, forHTTPHeaderField: "X-Brain-Secret")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch let error as URLError where error.code == .timedOut {
            throw BrainAPIError(message: "The Brain took too long to answer.")
        } catch {
            throw BrainAPIError(message: "The Brain is not answering on port \(port). Is it running?", notAnswering: true)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200..<300: return data
        case 401: throw BrainAPIError(message: "The Brain refused this app's secret. It was probably started outside this app; stop it and start it here.")
        case 503:
            let reason = (try? JSONDecoder().decode(JSON.self, from: data))?["error"].text ?? ""
            throw BrainAPIError(message: reason.isEmpty ? "The Brain cannot answer right now." : reason + " Check the model on the Local AI screen.")
        case 404: throw BrainAPIError(message: "This Brain is too old for that request (no \(path)).")
        default: throw BrainAPIError(message: "The Brain answered with an error (\(status)): \(String(decoding: data.prefix(300), as: UTF8.self))")
        }
    }

    func get(_ path: String, timeout: TimeInterval = 10) async throws -> JSON {
        try JSONDecoder().decode(JSON.self, from: try await request(path, timeout: timeout))
    }

    func activityCandidateReview(_ kind: ActivityCandidateKind, did: String, target: String? = nil) async throws -> ActivityCandidateReview {
        guard let path = kind.path(did: did, target: target) else {
            throw BrainAPIError(message: "Enter an exact Grid target.")
        }
        let raw = try JSONDecoder().decode(ActivityCandidateReview.Raw.self, from: try await request(path, timeout: 10))
        return try ActivityCandidateReview(raw, kind: kind, expectedDID: did, target: target)
    }

    func approveActivityCandidate(_ approval: ActivityCandidateApproval, tick: UInt64?,
                                  scopeIsCurrent: @MainActor () -> Bool = { true }) async throws {
        guard await scopeIsCurrent() else { throw BrainAPIError(message: "The active Nous changed.") }
        let review = try await activityCandidateReview(approval.kind, did: approval.did, target: approval.target)
        guard !Task.isCancelled, await scopeIsCurrent(), approval.stillCurrent(review, tick: tick) else {
            throw BrainAPIError(message: "The reviewed scope, evidence, deadline or task changed. Review again.")
        }
        let body = try JSONSerialization.data(withJSONObject: approval.body)
        let result = try JSONDecoder().decode(JSON.self, from: try await request(approval.kind.endpoint, body: body, timeout: 10))
        guard result["comparison_only"] == .bool(true), result["plan_id"] == .string(approval.planID) else {
            throw BrainAPIError(message: "The Brain did not confirm this exact comparison plan.")
        }
    }

    func registerRight(_ fields: [String: String]) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: fields)
        let data = try await request("/local/ip-rights", body: body, timeout: 20)
        return try JSONDecoder().decode(JSON.self, from: data)
    }

    func roomAvatars(grid: String, civic: String, room: String, avatar: Int) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: [
            "grid": grid, "civic_did": civic, "room": room, "avatar": avatar, "confirmed": true
        ])
        return try JSONDecoder().decode(JSON.self, from: try await request("/local/room-avatars", body: body, timeout: 10))
    }

    func actOnRoomPilot(grid: String, civic: String, fields: [String: Any]) async throws -> JSON {
        var command = fields
        command["grid"] = grid
        command["civic_did"] = civic
        let body = try JSONSerialization.data(withJSONObject: command)
        let data = try await request("/local/room-pilot", body: body, timeout: 10)
        return try JSONDecoder().decode(JSON.self, from: data)
    }

    func joinCommunity(id: String, civic: String, grid: String) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: [
            "community_id": id, "civic_did": civic, "grid": grid, "confirmed": true
        ])
        return try JSONDecoder().decode(JSON.self, from: try await request("/local/community/join", body: body, timeout: 20))
    }

    func goalSharing(_ command: [String: Any]) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: command)
        return try JSONDecoder().decode(JSON.self, from: try await request("/local/goal-sharing", body: body, timeout: 10))
    }

    func communityParticipation(_ command: [String: Any]) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: command)
        return try JSONDecoder().decode(JSON.self, from: try await request("/local/community-participation", body: body, timeout: 10))
    }

    func publicationDraft(_ command: [String: Any]) async throws -> JSON {
        let body = try JSONSerialization.data(withJSONObject: command)
        return try JSONDecoder().decode(JSON.self, from: try await request("/local/publication-drafts", body: body, timeout: 5))
    }

    func telos(for did: String) async throws -> TelosProfile {
        let data = try await request("/local/telos", timeout: 5)
        let profile = try JSONDecoder().decode(TelosProfile.self, from: data)
        guard profile.did == did else { throw BrainAPIError(message: "The running Brain belongs to a different Nous.") }
        return profile
    }

    func mutateTelos(_ command: TelosCommand) async throws -> TelosReceipt {
        let data = try await request("/local/telos", body: JSONEncoder().encode(command), timeout: 5)
        let receipt = try JSONDecoder().decode(TelosReceipt.self, from: data)
        guard receipt.did == command.did, receipt.requestID == command.requestID else {
            throw BrainAPIError(message: "The Brain returned a different goal receipt.")
        }
        return receipt
    }

    func autonomy(for did: String) async throws -> AutonomySnapshot {
        try await readAutonomy("/local/autonomy", did: did)
    }

    func changeAutonomy(_ change: AutonomyChange, from snapshot: AutonomySnapshot) async throws -> AutonomySnapshot {
        let body = try JSONEncoder().encode(change.command(for: snapshot))
        return try await readAutonomy(change.path, did: snapshot.did, body: body)
    }

    func procurementReview(_ target: ProcurementReview.Target, for snapshot: AutonomySnapshot) async throws -> ProcurementReview {
        guard let path = target.path else { throw BrainAPIError(message: "Enter a valid procurement notice ID.") }
        let data = try await request(path, timeout: 10)
        let result = try JSONDecoder().decode(ProcurementReview.self, from: data)
        guard result.current(for: snapshot), result.matches(target) else {
            throw BrainAPIError(message: "Procurement review changed. Review the current Grid record again.")
        }
        return result
    }

    func approveProcurement(_ approval: ProcurementGrant, from snapshot: AutonomySnapshot) async throws {
        guard approval.current(for: snapshot) else { throw BrainAPIError(message: "Automation changed. Review the Grid record again.") }
        let data = try await request("/local/autonomy/procurement", body: JSONEncoder().encode(approval), timeout: 10)
        // Both runtime endpoints acknowledge with the local identity and revision. A success
        // only registers the grant locally; the Grid duty continues in the background.
        struct Acknowledgment: Decodable { let did: String; let revision: Int64 }
        let acknowledgment = try JSONDecoder().decode(Acknowledgment.self, from: data)
        guard acknowledgment.did == approval.did, acknowledgment.revision == approval.revision else {
            throw BrainAPIError(message: "Procurement approval acknowledgment could not be confirmed.")
        }
    }

    func workApprovalReview(workID: String?, for snapshot: AutonomySnapshot) async throws -> WorkApprovalReview {
        let query: String
        if let workID {
            guard UUID(uuidString: workID)?.uuidString.lowercased() == workID else { throw BrainAPIError(message: "Invalid Work Card ID.") }
            query = "work_id=\(workID)"
        } else { query = "role=owner" }
        let data = try await request("/local/autonomy/work?\(query)", timeout: 15)
        let review = try JSONDecoder().decode(WorkApprovalReview.self, from: data)
        guard review.current(for: snapshot), workID == nil ? review.observation.works != nil : review.observation.work?.id == workID else {
            throw BrainAPIError(message: "Review the current Work and identity again.")
        }
        return review
    }

    func submitWorkApproval(_ approval: WorkApproval, for snapshot: AutonomySnapshot) async throws {
        guard approval.current(for: snapshot) else { throw BrainAPIError(message: "Work authority changed.") }
        let data = try await request("/local/autonomy/work", body: approval.body, timeout: 15)
        let response = try JSONDecoder().decode(JSON.self, from: data)
        guard response["did"].text == snapshot.did, response["revision"] == .number(Double(snapshot.revision)) else {
            throw BrainAPIError(message: "The Work approval response is uncertain.")
        }
    }

    func curationReview(entryID: String, for snapshot: AutonomySnapshot) async throws -> CurationReview {
        guard CurationReview.uuid(entryID) else { throw BrainAPIError(message: "Invalid library entry ID.") }
        let data = try await request("/local/autonomy/curation?entry_id=\(entryID)", timeout: 10)
        let review = try JSONDecoder().decode(CurationReview.self, from: data)
        guard review.current(for: snapshot, entryID: entryID) else { throw BrainAPIError(message: "Curator authority or entry changed.") }
        return review
    }

    func submitCurationApproval(_ approval: CurationApproval, for snapshot: AutonomySnapshot) async throws {
        guard approval.current(for: snapshot) else { throw BrainAPIError(message: "Curator authority changed.") }
        let data = try await request("/local/autonomy/curation", body: approval.body, timeout: 10)
        struct Acknowledgment: Decodable { let did: String; let revision: Int64 }
        let ack = try JSONDecoder().decode(Acknowledgment.self, from: data)
        guard ack.did == approval.did, ack.revision == approval.revision else { throw BrainAPIError(message: "Curation approval acknowledgment is uncertain.") }
    }

    func deckDraftReview(for snapshot: AutonomySnapshot) async throws -> DeckDraftReview {
        let data = try await request("/local/autonomy/deck-draft", timeout: 10)
        let review = try JSONDecoder().decode(DeckDraftReview.self, from: data)
        guard review.did == snapshot.did, review.revision == snapshot.revision else {
            throw BrainAPIError(message: "Bill disclosure review changed.")
        }
        return review
    }

    func approveDeckDraft(_ approval: DeckDraftReview.Approval, for snapshot: AutonomySnapshot) async throws -> DeckDraftReview {
        guard approval.did == snapshot.did, approval.revision == snapshot.revision, !snapshot.paused else {
            throw BrainAPIError(message: "Automation changed. Review the bill again.")
        }
        let data = try await request("/local/autonomy/deck-draft", body: JSONEncoder().encode(approval), timeout: 10)
        let review = try JSONDecoder().decode(DeckDraftReview.self, from: data)
        guard review.did == snapshot.did, review.revision == snapshot.revision else {
            throw BrainAPIError(message: "Bill disclosure approval could not be confirmed.")
        }
        return review
    }

    func hearingReview(for snapshot: AutonomySnapshot) async throws -> HearingReview {
        let data = try await request("/local/autonomy/hearing", timeout: 10)
        let review = try JSONDecoder().decode(HearingReview.self, from: data)
        guard review.did == snapshot.did, review.revision == snapshot.revision else { throw BrainAPIError(message: "Hearing review changed.") }
        return review
    }

    func approveHearing(_ approval: HearingReview.Approval, for snapshot: AutonomySnapshot) async throws -> HearingReview {
        guard approval.did == snapshot.did, approval.revision == snapshot.revision, !snapshot.paused else { throw BrainAPIError(message: "Hearing authority changed.") }
        let data = try await request("/local/autonomy/hearing", body: JSONEncoder().encode(approval), timeout: 10)
        let review = try JSONDecoder().decode(HearingReview.self, from: data)
        guard review.did == snapshot.did, review.revision == snapshot.revision else { throw BrainAPIError(message: "Hearing disclosure approval is uncertain.") }
        return review
    }

    func appealReview(for snapshot: AutonomySnapshot) async throws -> AppealReview {
        let data = try await request("/local/autonomy/appeal", timeout: 10)
        let result = try JSONDecoder().decode(AppealReview.self, from: data)
        guard result.current(for: snapshot) else { throw BrainAPIError(message: "The own-sanction review changed.") }
        return result
    }

    func approveAppeal(_ approval: AppealGrant, from snapshot: AutonomySnapshot) async throws {
        guard approval.current(for: snapshot) else { throw BrainAPIError(message: "Automation changed. Review the current sanction again.") }
        let data = try await request("/local/autonomy/appeal", body: JSONEncoder().encode(approval), timeout: 10)
        struct Acknowledgment: Decodable { let did: String; let revision: Int64; let status: String }
        let result = try JSONDecoder().decode(Acknowledgment.self, from: data)
        guard result.did == approval.did, result.revision == approval.revision, result.status == "ready" else { throw BrainAPIError(message: "Appeal approval was not confirmed.") }
    }

    func marketReview(for snapshot: AutonomySnapshot) async throws -> MarketReview {
        let data = try await request("/local/autonomy/market", timeout: 10)
        let result = try JSONDecoder().decode(MarketReview.self, from: data)
        guard result.current(for:snapshot) else { throw BrainAPIError(message:"The escrow review changed.") }
        return result
    }

    func approveMarket(_ grant: MarketGrant, from snapshot: AutonomySnapshot) async throws {
        guard grant.current(for:snapshot), let body=grant.body else { throw BrainAPIError(message:"Automation changed. Review the escrow again.") }
        let data=try await request("/local/autonomy/market",body:body,timeout:10)
        struct Acknowledgment: Decodable { let did:String; let revision:Int64; let status:String }
        let result=try JSONDecoder().decode(Acknowledgment.self,from:data)
        guard result.did == grant.did, result.revision == grant.revision, result.status == "ready" else {
            throw BrainAPIError(message:"Marketplace approval was not confirmed.")
        }
    }

    func complaintReview(_ selected: ComplaintSelection, for snapshot: AutonomySnapshot) async throws -> ComplaintReview {
        guard selected.valid else { throw BrainAPIError(message:"Invalid complaint selection.") }
        struct Preview: Encodable { let preview_selection: ComplaintSelection }
        let data=try await request("/local/autonomy/complaint",body:JSONEncoder().encode(Preview(preview_selection:selected)),timeout:10)
        let result=try JSONDecoder().decode(ComplaintReview.self,from:data)
        guard result.current(for:snapshot,selection:selected) else { throw BrainAPIError(message:"The complaint review changed.") }
        return result
    }

    func approveComplaint(_ grant: ComplaintGrant, from snapshot: AutonomySnapshot) async throws {
        guard grant.current(for:snapshot) else { throw BrainAPIError(message:"Automation changed. Review the evidence again.") }
        let data=try await request("/local/autonomy/complaint",body:JSONEncoder().encode(grant),timeout:10)
        struct Acknowledgment: Decodable { let did:String; let revision:Int64; let status:String }
        let result=try JSONDecoder().decode(Acknowledgment.self,from:data)
        guard result.did == grant.did,result.revision == grant.revision,result.status == "ready" else {
            throw BrainAPIError(message:"Complaint approval was not confirmed.")
        }
    }

    private func readAutonomy(_ path: String, did: String, body: Data? = nil) async throws -> AutonomySnapshot {
        let data = try await request(path, body: body, timeout: 5)
        let snapshot = try JSONDecoder().decode(AutonomySnapshot.self, from: data)
        guard snapshot.did == did else {
            throw BrainAPIError(message: "The running Brain belongs to a different Nous. Open its configuration or restart the Brain for this Nous.")
        }
        return snapshot
    }

    /// Say something to the Nous and wait for its reply. `history` is the conversation so
    /// far, oldest first, as (said by the human?, text). Stays on this machine.
    /// The same turn as `chat`, as it happens (D-MIND-16): each event is handed to `onEvent` as it
    /// arrives. Returns false when this Brain has no stream (an older Brain): then use `chat`.
    func chatStream(_ text: String, history: [(human: Bool, text: String)], images: [Data] = [],
                    onEvent: @escaping @MainActor (ChatEvent) -> Void) async throws -> Bool {
        guard let url = URL(string: "http://127.0.0.1:\(port)" + ChatImages.path(stream: true, images: images.count)) else {
            throw BrainAPIError(message: "Bad address for the Brain.")
        }
        var request = URLRequest(url: url, timeoutInterval: 300)
        request.httpMethod = "POST"
        request.setValue(secret, forHTTPHeaderField: "X-Brain-Secret")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try ChatImages.body(text: text, history: history, images: images)
        let bytes: URLSession.AsyncBytes
        let response: URLResponse
        do {
            (bytes, response) = try await URLSession.shared.bytes(for: request)
        } catch {
            throw BrainAPIError(message: "The Brain is not answering on port \(port). Is it running?", notAnswering: true)
        }
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200: break
        case 404, 405: return false
        case 400, 413:
            var said = ""
            for try await line in bytes.lines { said += line }
            throw BrainAPIError(message: said.isEmpty ? "The Brain refused the message." : "The Brain refused the message: \(said)")
        case 401: throw BrainAPIError(message: "The Brain refused this app's secret. It was probably started outside this app; stop it and start it here.")
        case let status: throw BrainAPIError(message: "The Brain answered with an error (\(status)).")
        }
        for try await line in bytes.lines {
            if let event = ChatEvent.parse(line) { await onEvent(event) }
        }
        return true
    }

    /// Voice input (D-APP-14, P-VOICE-03): a 16 kHz mono 16-bit WAV to `POST /local/transcribe`; the Brain sends
    /// it to Cohere Transcribe 2.0 with `key` and answers the text. The key travels on 127.0.0.1 only.
    func transcribe(wav: Data, language: String, key: String) async throws -> String {
        guard let url = URL(string: "http://127.0.0.1:\(port)/local/transcribe?language=\(language)") else {
            throw BrainAPIError(message: "Bad address for the Brain.")
        }
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue(secret, forHTTPHeaderField: "X-Brain-Secret")
        request.setValue(key, forHTTPHeaderField: "X-Cohere-Key")
        request.setValue("audio/wav", forHTTPHeaderField: "Content-Type")
        request.httpBody = wav
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch let error as URLError where error.code == .timedOut {
            throw BrainAPIError(message: "The Brain took too long to transcribe.")
        } catch {
            throw BrainAPIError(message: "The Brain is not answering on port \(port). Is it running?", notAnswering: true)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let body = String(decoding: data.prefix(300), as: UTF8.self)
        switch status {
        case 200:
            guard let text = (try? JSONDecoder().decode(JSON.self, from: data))?["text"].text else {
                throw BrainAPIError(message: "The Brain answered without a transcript.")
            }
            return text
        case 400, 413: throw BrainAPIError(message: body)
        case 401: throw BrainAPIError(message: "The Brain refused this app's secret. It was probably started outside this app; stop it and start it here.")
        case 404, 405: throw BrainAPIError(message: "This Brain is too old for voice input. Update the app.")
        case 503:
            let reason = (try? JSONDecoder().decode(JSON.self, from: data))?["error"].text ?? ""
            throw BrainAPIError(message: reason.isEmpty ? "Cohere could not transcribe." : reason)
        default: throw BrainAPIError(message: "The Brain answered with an error (\(status)): \(body)")
        }
    }

    /// Stop the running turn after its current tool (D-MIND-16).
    func stopChat() async {
        _ = try? await request("/local/chat/stop", body: Data("{}".utf8), timeout: 5)
    }

    func createWikiPages(_ pages: [WikiDraft]) async throws {
        let body = try JSONEncoder().encode(["pages": pages])
        let data = try await request("/local/wiki/create", body: body, timeout: 30)
        guard try JSONDecoder().decode(JSON.self, from: data)["created"] == .number(Double(pages.count)) else {
            throw BrainAPIError(message: "Could not confirm creation. Check Personal Wiki.")
        }
    }

    func discuss(_ text: String, history: [(human: Bool, text: String)]) async throws -> String {
        struct Answer: Decodable { let reply: String }
        let body = try ChatImages.body(text: text, history: history, images: [])
        let data = try await request("/local/discuss", body: body, timeout: 300)
        return try JSONDecoder().decode(Answer.self, from: data).reply
    }

    func chat(_ text: String, history: [(human: Bool, text: String)], images: [Data] = []) async throws -> ChatReply {
        let data = try await request(ChatImages.path(stream: false, images: images.count),
                                     body: try ChatImages.body(text: text, history: history, images: images), timeout: 300)
        return ChatReply(try JSONDecoder().decode(JSON.self, from: data))
    }
}

/// The local model server on this machine. Asked directly, so the list works
/// whether or not the Brain is running.
enum LocalModels {
    struct Model: Identifiable, Equatable {
        let name: String
        let sizeBytes: Double
        let parameters: String
        var id: String { name }
    }

    enum Server: Hashable {
        case ollama(String), omlx(String, keyRevision: Int)
    }

    struct Catalog {
        struct Request: Equatable {
            let server: Server
            let id: UUID
        }
        private(set) var request: Request?
        private(set) var models: [Model] = []
        private(set) var loaded = false
        private(set) var problem: String?

        mutating func begin(_ server: Server) -> Request {
            let next = Request(server: server, id: UUID())
            request = next
            models = []
            loaded = false
            problem = nil
            return next
        }

        mutating func finish(_ completed: Request, active: Server?, result: Result<[Model], Error>) {
            guard request == completed, completed.server == active else { return }
            loaded = true
            switch result {
            case .success(let list): models = list
            case .failure(let error): problem = error.localizedDescription
            }
        }

        func accepts(_ name: String, active: Server?) -> Bool {
            request?.server == active && loaded && problem == nil && models.contains { $0.name == name }
        }
    }

    static func omlxOrigin(_ address: String) -> URL? {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.range(of: #"^http://(?:127[.]0[.]0[.]1|localhost|\[::1\])(?::[0-9]{1,5})?/?$"#,
                         options: [.regularExpression]) != nil,
              var url = URLComponents(string: text) else { return nil }
        if let port = url.port, !(1...65535).contains(port) { return nil }
        if url.host?.lowercased() == "localhost" { url.host = "127.0.0.1" }
        url.path = ""
        return url.url
    }

    static func installed(_ server: Server) async throws -> [Model] {
        switch server {
        case .ollama(let host): return try await installed(host: host)
        case .omlx(let host, _): return try await omlxModels(host: host, key: BrainAPIKey.omlx.read())
        }
    }

    static func omlxModels(host: String, key: String?) async throws -> [Model] {
        guard let origin = omlxOrigin(host) else {
            throw BrainAPIError(message: "Enter a local oMLX address such as http://127.0.0.1:8000.")
        }
        var request = URLRequest(url: origin.appendingPathComponent("v1/models"), timeoutInterval: 5)
        if let key, !key.isEmpty { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = ["HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0, "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0]
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw BrainAPIError(message: "oMLX is not answering. Start oMLX and check its server address.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode
        if status == 401 || status == 403 {
            throw BrainAPIError(message: "oMLX rejected the request. Check the oMLX API key in Settings → Brain.")
        }
        guard status == 200 else { throw BrainAPIError(message: "oMLX did not return its model list.") }
        return try parseOMLXModels(data)
    }

    static func parseOMLXModels(_ data: Data) throws -> [Model] {
        struct Response: Decodable {
            struct Entry: Decodable {
                let id: String
                let model_type: String?
            }
            let data: [Entry]
        }
        let response = try JSONDecoder().decode(Response.self, from: data)
        var seen = Set<String>()
        return response.data.compactMap {
            guard $0.model_type == nil || $0.model_type == "llm" || $0.model_type == "vlm",
                  !$0.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  seen.insert($0.id).inserted else { return nil }
            return Model(name: $0.id, sizeBytes: 0, parameters: "")
        }
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func installed(host: String) async throws -> [Model] {
        guard let url = URL(string: host.trimmingCharacters(in: .whitespaces) + "/api/tags") else {
            throw BrainAPIError(message: "The model server address is not valid.")
        }
        let data: Data
        do {
            (data, _) = try await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 5))
        } catch {
            throw BrainAPIError(message: "No local model server is answering at \(host). Start Ollama, or check the address.")
        }
        let json = try JSONDecoder().decode(JSON.self, from: data)
        return json["models"].items.map {
            Model(name: $0["name"].text, sizeBytes: Double($0["size"].text) ?? 0, parameters: $0["details"]["parameter_size"].text)
        }
    }
}
