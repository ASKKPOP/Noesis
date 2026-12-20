import Foundation

// P-MACPROC-01: the local owner reviews one authenticated Grid projection under one current revision.
struct ProcurementReview: Decodable, Equatable {
    let did: String
    let revision: Int64?
    let observation: Observation

    struct Observation: Decodable, Equatable {
        let version: Int
        let civicDid: String
        let lifetimeTick: Int64
        let notice: Notice?
        let noticeHash: String?
        let contracts: [Contract]?

        enum CodingKeys: String, CodingKey {
            case version = "procurement_cas_version", civicDid = "civic_did", lifetimeTick = "lifetime_tick"
            case notice, noticeHash = "notice_sha256", contracts
        }
    }

    struct Notice: Decodable, Equatable {
        let id: String
        let title: String
        let spec: String
        let budgetWei: String
        let zone: String
        let functionType: String
        let status: String
        let deadlineTick: Int64
        let parcelId: String?

        enum CodingKeys: String, CodingKey {
            case id = "notice_id", title, spec, budgetWei = "budget_wei", zone, functionType = "function_type"
            case status, deadlineTick = "deadline_tick", parcelId = "parcel_id"
        }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            spec = try c.decode(String.self, forKey: .spec)
            budgetWei = try c.decode(String.self, forKey: .budgetWei)
            zone = try c.decode(String.self, forKey: .zone)
            functionType = try c.decode(String.self, forKey: .functionType)
            status = try c.decode(String.self, forKey: .status)
            deadlineTick = try c.decode(Int64.self, forKey: .deadlineTick)
            parcelId = try c.decode(String?.self, forKey: .parcelId)
        }
    }

    struct Contract: Decodable, Equatable, Identifiable {
        let id: String
        let noticeId: String
        let title: String
        let parcelId: String?
        let status: String
        let awardWei: String
        let designHash: String?
        let returnedCount: UInt32
        let designNote: String?
        let designBrief: JSON?

        enum CodingKeys: String, CodingKey {
            case id = "contract_id", noticeId = "notice_id", title, parcelId = "parcel_id", status, awardWei = "award_wei"
            case designHash = "design_sha256", returnedCount = "returned_count", designNote = "design_note", designBrief = "design_brief"
        }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            noticeId = try c.decode(String.self, forKey: .noticeId)
            title = try c.decode(String.self, forKey: .title)
            parcelId = try c.decode(String?.self, forKey: .parcelId)
            status = try c.decode(String.self, forKey: .status)
            awardWei = try c.decode(String.self, forKey: .awardWei)
            designHash = try c.decode(String?.self, forKey: .designHash)
            returnedCount = try c.decode(UInt32.self, forKey: .returnedCount)
            designNote = try c.decodeIfPresent(String.self, forKey: .designNote)
            designBrief = try c.decodeIfPresent(JSON.self, forKey: .designBrief)
        }
        var eligible: Bool {
            ProcurementReview.uuid(id) && status == "active" && parcelId?.isEmpty == false
                && (designHash.map(ProcurementReview.hash) ?? true)
        }
    }

    enum Target: Equatable {
        case notice(String), contracts
        var path: String? {
            switch self {
            case .notice(let id): return ProcurementReview.uuid(id) ? "/local/autonomy/procurement?notice_id=\(id)" : nil
            case .contracts: return "/local/autonomy/procurement?contracts=1"
            }
        }
    }

    static func uuid(_ value: String) -> Bool {
        guard let id = UUID(uuidString: value), id.uuidString.lowercased() == value else { return false }
        let chars = Array(value.utf8)
        return chars[14] == 52 && [56, 57, 97, 98].contains(chars[19])
    }
    static func hash(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
    static func wei(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 65 && (value == "0" || !value.hasPrefix("0"))
            && value.utf8.allSatisfy { (48...57).contains($0) }
    }
    static func withinBudget(_ price: String, _ budget: String) -> Bool {
        wei(price) && wei(budget) && (price.count < budget.count || (price.count == budget.count && price <= budget))
    }

    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && did == snapshot.did && revision == snapshot.revision
            && observation.version == 1 && observation.civicDid.hasPrefix("did:civic:") && observation.lifetimeTick >= 0
    }

    func matches(_ target: Target) -> Bool {
        switch target {
        case .notice(let id):
            return observation.notice?.id == id && Self.uuid(id) && observation.noticeHash.map(Self.hash) == true
                && observation.contracts == nil
        case .contracts:
            guard let rows = observation.contracts, observation.notice == nil, observation.noticeHash == nil else { return false }
            return Set(rows.map(\.id)).count == rows.count
        }
    }

    func noticeEligible(_ notice: Notice) -> Bool {
        observation.notice == notice && matches(.notice(notice.id))
            && Self.wei(notice.budgetWei) && notice.status == "open" && notice.deadlineTick >= observation.lifetimeTick
            && (notice.parcelId == nil || notice.parcelId?.isEmpty == false)
    }

    func approval(for snapshot: AutonomySnapshot, input: ProcurementGrant.Input, operationKey: UUID = UUID()) -> ProcurementGrant? {
        guard current(for: snapshot) else { return nil }
        let action: ProcurementGrant.Action
        switch input {
        case .bid(let price, let artifact):
            guard let notice = observation.notice, noticeEligible(notice), notice.parcelId == nil,
                  let fingerprint = observation.noticeHash, Self.withinBudget(price, notice.budgetWei),
                  !artifact.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, artifact.utf16.count <= 4000 else { return nil }
            action = .bid(notice.id, fingerprint, price, artifact)
        case .take(let items):
            guard let notice = observation.notice, noticeEligible(notice), notice.parcelId != nil,
                  notice.budgetWei != "0", let fingerprint = observation.noticeHash, ProcurementDesignItem.valid(items) else { return nil }
            action = .take(notice.id, fingerprint, notice.budgetWei, items)
        case .design(let id, let items):
            guard matches(.contracts), let contract = observation.contracts?.first(where: { $0.id == id }),
                  contract.eligible, ProcurementDesignItem.valid(items) else { return nil }
            action = .design(contract.id, contract.designHash, contract.returnedCount, items)
        }
        let key = operationKey.uuidString.lowercased()
        guard Self.uuid(key) else { return nil }
        return ProcurementGrant(did: snapshot.did, revision: snapshot.revision, operationKey: key, action: action)
    }
}

// P-MACPROC-02: only structured, validated, owner-entered public content can enter a grant.
struct ProcurementDesignItem: Codable, Equatable {
    let kind: String
    let pos: [Double]
    let size: [Double]
    let rotY: Double?
    let color: String?
    let label: String?

    static func parse(_ text: String) -> [Self]? {
        let data = Data(text.utf8)
        guard data.count <= 200 * 1024,
              let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              rows.allSatisfy({ Set($0.keys).isSubset(of: ["kind", "pos", "size", "rotY", "color", "label"]) }),
              let items = try? JSONDecoder().decode([Self].self, from: data), valid(items) else { return nil }
        return items
    }
    private static func numeric(_ value: Double) -> Bool {
        guard value.isFinite, abs(value) <= 1_000_000,
              var decimal = Decimal(string: String(value), locale: Locale(identifier: "en_US_POSIX")) else { return false }
        var rounded = Decimal()
        NSDecimalRound(&rounded, &decimal, 6, .plain)
        return rounded == decimal
    }
    static func valid(_ items: [Self]) -> Bool {
        guard (1...400).contains(items.count) else { return false }
        for item in items {
            let kind = Array(item.kind.utf8)
            guard (1...40).contains(kind.count), (97...122).contains(kind[0]),
                  kind.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 95 }),
                  item.pos.count == 3, item.pos.allSatisfy(numeric), item.size.count == 3,
                  item.size.allSatisfy({ $0 > 0 && $0 <= 60 && numeric($0) }),
                  item.rotY.map(numeric) != false, item.label.map({ $0.utf16.count <= 80 }) != false else { return false }
            if let color = item.color {
                let bytes = Array(color.utf8)
                guard bytes.count == 7, bytes[0] == 35,
                      bytes.dropFirst().allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }) else { return false }
            }
        }
        return true
    }
}

struct ProcurementGrant: Encodable, Equatable {
    enum Input {
        case bid(price: String, artifact: String), take([ProcurementDesignItem]), design(String, [ProcurementDesignItem])
    }
    enum Action: Equatable {
        case bid(String, String, String, String)
        case take(String, String, String, [ProcurementDesignItem])
        case design(String, String?, UInt32, [ProcurementDesignItem])
        var title: String {
            switch self {
            case .bid: return "bid"
            case .take: return "build contract and design"
            case .design: return "contract design"
            }
        }
    }
    let did: String
    let revision: Int64
    let operationKey: String
    let action: Action

    fileprivate init(did: String, revision: Int64, operationKey: String, action: Action) {
        self.did = did
        self.revision = revision
        self.operationKey = operationKey
        self.action = action
    }

    enum CodingKeys: String, CodingKey {
        case did, revision, operationKey = "operation_key", action, targetId = "target_id"
        case noticeHash = "expected_notice_sha256", priceWei = "price_wei", artifactSpec = "artifact_spec", wageWei = "wage_wei"
        case designHash = "expected_design_sha256", returnedCount = "expected_returned_count", designItems = "design_items"
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(did, forKey: .did)
        try c.encode(revision, forKey: .revision)
        try c.encode(operationKey, forKey: .operationKey)
        switch action {
        case let .bid(id, hash, price, artifact):
            try c.encode("bid", forKey: .action)
            try c.encode(id, forKey: .targetId)
            try c.encode(hash, forKey: .noticeHash)
            try c.encode(price, forKey: .priceWei)
            try c.encode(artifact, forKey: .artifactSpec)
        case let .take(id, hash, wage, items):
            try c.encode("take", forKey: .action)
            try c.encode(id, forKey: .targetId)
            try c.encode(hash, forKey: .noticeHash)
            try c.encode(wage, forKey: .wageWei)
            try c.encode(items, forKey: .designItems)
        case let .design(id, hash, round, items):
            try c.encode("design", forKey: .action)
            try c.encode(id, forKey: .targetId)
            try c.encode(hash, forKey: .designHash)
            try c.encode(round, forKey: .returnedCount)
            try c.encode(items, forKey: .designItems)
        }
    }
    func current(for snapshot: AutonomySnapshot) -> Bool {
        snapshot.automaticActive && !snapshot.paused && snapshot.did == did && snapshot.revision == revision
    }
    /// The owner's explicit submit action must carry the same immutable preview.
    func confirmed(by preview: ProcurementGrant?, for snapshot: AutonomySnapshot) -> Bool {
        preview == self && current(for: snapshot)
    }

    var preview: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}
