import Foundation

enum ActivityCandidateKind: String, CaseIterable, Identifiable {
    case physics = "physics_check"
    case move = "act_move"
    case join = "parcel_join"
    case leave = "parcel_leave"

    var id: String { rawValue }
    var title: String {
        switch self {
        case .physics: return "Physics check"
        case .move: return "Move between regions"
        case .join: return "Join a parcel"
        case .leave: return "Leave a parcel"
        }
    }
    var endpoint: String {
        self == .physics ? "/local/activity-comparison/physics" : "/local/activity-comparison/movement"
    }
    func validTarget(_ target: String) -> Bool {
        if self == .physics { return ["Earth-orbit", "Moon", "Mars"].contains(target) }
        let pattern = self == .move ? "^[a-z0-9_-]{1,128}$" : "^[a-z0-9_-]+:[a-z0-9_]+:[0-9]{4}$"
        return target.range(of: pattern, options: .regularExpression) != nil && !target.contains("\n")
    }
    func path(did: String, target: String? = nil) -> String? {
        var components = URLComponents()
        components.path = endpoint
        components.queryItems = [URLQueryItem(name: "did", value: did)]
        if self != .physics {
            guard let target, validTarget(target) else { return nil }
            components.queryItems?.append(contentsOf: [
                URLQueryItem(name: "action", value: rawValue), URLQueryItem(name: "target", value: target)
            ])
        }
        return components.string
    }
}

private let maximumExactInteger: UInt64 = 9_007_199_254_740_991

struct ActivityCandidateReview: Equatable {
    struct Task: Decodable, Equatable, Identifiable {
        let taskID: UInt64
        let description: String
        var id: UInt64 { taskID }
        enum CodingKeys: String, CodingKey { case taskID = "task_id", description }
    }
    struct Goal: Decodable, Equatable, Identifiable {
        let goalID: String
        let goalRevision: UInt64
        let description: String
        let deadlineTick: UInt64?
        let tasks: [Task]
        var id: String { goalID }
        enum CodingKeys: String, CodingKey {
            case goalID = "goal_id", goalRevision = "goal_revision", description, deadlineTick = "deadline_tick", tasks
        }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            goalID = try c.decode(String.self, forKey: .goalID)
            goalRevision = try c.decode(UInt64.self, forKey: .goalRevision)
            description = try c.decode(String.self, forKey: .description)
            guard c.contains(.deadlineTick) else {
                throw DecodingError.keyNotFound(CodingKeys.deadlineTick, .init(codingPath: c.codingPath, debugDescription: "Missing reviewed deadline"))
            }
            deadlineTick = try c.decodeIfPresent(UInt64.self, forKey: .deadlineTick)
            tasks = try c.decode([Task].self, forKey: .tasks)
        }
    }
    struct Raw: Decodable {
        let did: String
        let policyRevision: UInt64
        let observation: JSON
        let goals: [Goal]
        enum CodingKeys: String, CodingKey { case did, policyRevision = "policy_revision", observation, goals }
    }
    let kind: ActivityCandidateKind
    let did: String
    let revision: UInt64
    let observation: JSON
    let goals: [Goal]
    var grid: String { observation["grid_name"].text }
    var civic: String { observation["civic_did"].text }
    var lifetimeTick: UInt64? { Self.uint(observation["lifetime_tick"]) }
    var clockTick: UInt64? { Self.uint(observation["clock_tick"]) }
    var clockOrigin: UInt64? {
        guard let lifetimeTick, let clockTick, lifetimeTick >= clockTick else { return nil }
        return lifetimeTick - clockTick
    }
    var movement: JSON { observation["projection"] }
    var environments: [JSON] { observation["environments"].items }
    var eligible: Bool { kind == .physics ? observation["eligible"] == .bool(true) : movement["eligible"] == .bool(true) }

    static func uint(_ json: JSON) -> UInt64? {
        guard case .number(let n) = json, n.isFinite, n >= 0, n <= Double(maximumExactInteger), n.rounded() == n else { return nil }
        return UInt64(n)
    }
    static func fingerprint(_ json: JSON) -> String? {
        guard case .string(let hash) = json, hash.count == 64,
              hash.allSatisfy({ "0123456789abcdef".contains($0) }) else { return nil }
        return hash
    }
    init(_ raw: Raw, kind: ActivityCandidateKind, expectedDID: String, target: String?) throws {
        self.kind = kind; did = raw.did; revision = raw.policyRevision; observation = raw.observation
        goals = raw.goals.filter { !$0.tasks.isEmpty }
        guard did == expectedDID, revision <= maximumExactInteger,
              !grid.isEmpty, civic.hasPrefix("did:civic:"), !civic.lowercased().hasPrefix("did:civic:noesis:human:"),
              lifetimeTick != nil,
              Set(raw.goals.map(\.id)).count == raw.goals.count,
              raw.goals.allSatisfy({ $0.id.hasPrefix("g-") && $0.goalRevision > 0 && $0.goalRevision <= maximumExactInteger
                  && ($0.deadlineTick ?? 0) <= maximumExactInteger
                  && Set($0.tasks.map(\.id)).count == $0.tasks.count
                  && $0.tasks.allSatisfy({ $0.id > 0 && $0.id <= maximumExactInteger }) }) else {
            throw BrainAPIError(message: "The comparison review has an invalid scope.")
        }
        if kind == .physics {
            guard observation["comparison_cas_version"] == .number(1),
                  (1...3).contains(environments.count), Self.uint(observation["count"]) == UInt64(environments.count),
                  Set(environments.map { $0["environment"]["name"].text }).count == environments.count,
                  environments.allSatisfy({ row in
                      kind.validTarget(row["environment"]["name"].text) && Self.fingerprint(row["environment_sha256"]) != nil
                  }) else { throw BrainAPIError(message: "The physics environments could not be reviewed.") }
        } else {
            guard observation["movement_cas_version"] == .number(1), clockOrigin != nil,
                  let target, kind.validTarget(target), movement["action"] == .string(kind.rawValue),
                  movement["target"] == .string(target), movement["cost_wei"] == .string("0"),
                  Self.uint(movement["travel_budget_ticks"]) != nil,
                  Self.fingerprint(observation["projection_sha256"]) != nil else {
                throw BrainAPIError(message: "The route or parcel projection could not be reviewed.")
            }
        }
    }
    func goal(_ goalID: String, taskID: UInt64) -> Goal? {
        goals.first { $0.id == goalID && $0.tasks.contains(where: { $0.id == taskID }) }
    }
    func environment(_ name: String) -> JSON? {
        environments.first { $0["environment"]["name"] == .string(name) }
    }
}

struct ActivityCandidateInput: Equatable {
    static let physicsFields: [(key: String, title: String)] = [
        ("mass_kg", "Mass (kg)"), ("massIn_kg", "Mass in (kg)"), ("massOut_kg", "Mass out (kg)"),
        ("energyIn_J", "Energy in (J)"), ("energyOut_J", "Energy out (J)"),
        ("load_N", "Load (N)"), ("yield_N", "Yield (N)"),
        ("dissipated_W", "Dissipated (W)"), ("radiated_W", "Radiated (W)"),
        ("generation_W", "Generation (W)"), ("consumption_W", "Consumption (W)"), ("altitude_km", "Altitude (km)")
    ]
    var target = ""
    var goalID = ""
    var taskID: UInt64 = 0
    var spec: [String: String] = [:]
    var actionBudget = ""
    var travelBudget = ""
    var relevance = ""
    var consent = false

    func approval(review: ActivityCandidateReview, tick: UInt64?, planID: UUID = UUID()) -> ActivityCandidateApproval? {
        guard consent, review.eligible, let goal = review.goal(goalID, taskID: taskID),
              let relevance = UInt64(relevance), relevance <= 10_000,
              let budget = UInt64(actionBudget), (1...maximumExactInteger).contains(budget),
              review.kind.validTarget(target) else { return nil }
        let current = review.kind == .physics ? tick : review.clockTick.map { max($0, tick ?? $0) }
        if let deadline = goal.deadlineTick {
            guard let current, current <= deadline else { return nil }
        }
        var numeric: [String: Double] = [:]
        let travel: UInt64
        let hash: String
        let projection: JSON
        if review.kind == .physics {
            guard let env = review.environment(target), let fingerprint = ActivityCandidateReview.fingerprint(env["environment_sha256"]),
                  Set(spec.keys) == Set(Self.physicsFields.map(\.key)) else { return nil }
            for (key, raw) in spec {
                guard let value = Double(raw), value.isFinite, abs(value) <= Double(maximumExactInteger) else { return nil }
                numeric[key] = value == 0 ? 0 : value
            }
            hash = fingerprint; travel = 0; projection = env
        } else {
            guard review.movement["target"] == .string(target),
                  let fingerprint = ActivityCandidateReview.fingerprint(review.observation["projection_sha256"]),
                  let ticks = ActivityCandidateReview.uint(review.movement["travel_budget_ticks"]),
                  let travelBudget = UInt64(travelBudget), travelBudget <= maximumExactInteger, ticks <= travelBudget else { return nil }
            if let deadline = goal.deadlineTick, let current, ticks > deadline - current { return nil }
            hash = fingerprint; travel = travelBudget; projection = review.movement
        }
        return ActivityCandidateApproval(kind: review.kind, did: review.did, policyRevision: review.revision,
            grid: review.grid, civic: review.civic, goal: goal, taskID: taskID, planID: planID.uuidString.lowercased(),
            target: target, hash: hash, spec: numeric, budget: budget, travelBudget: travel, relevance: relevance,
            clockOrigin: review.clockOrigin, projection: projection)
    }
}

struct ActivityCandidateApproval: Equatable {
    let kind: ActivityCandidateKind
    let did: String
    let policyRevision: UInt64
    let grid: String
    let civic: String
    let goal: ActivityCandidateReview.Goal
    let taskID: UInt64
    let planID: String
    let target: String
    let hash: String
    let spec: [String: Double]
    let budget: UInt64
    let travelBudget: UInt64
    let relevance: UInt64
    let clockOrigin: UInt64?
    let projection: JSON
    var body: [String: Any] {
        var result: [String: Any] = ["did": did, "policy_revision": policyRevision, "goal_id": goal.id,
            "goal_revision": goal.goalRevision, "task_id": taskID, "plan_id": planID, "relevance": relevance]
        if kind == .physics {
            result["env"] = target; result["expected_environment_sha256"] = hash
            result["spec"] = spec; result["check_budget"] = budget; result["public_spec"] = true
        } else {
            result["action"] = kind.rawValue; result["target"] = target; result["expected_projection_sha256"] = hash
            result["move_budget"] = budget; result["travel_tick_budget"] = travelBudget; result["visibility_consent"] = true
        }
        return result
    }
    func stillCurrent(_ review: ActivityCandidateReview, tick: UInt64?) -> Bool {
        // P-MACCOMP-01/02: reconstruct the exact approval solely from the fresh scoped review.
        var input = ActivityCandidateInput(target: target, goalID: goal.id, taskID: taskID,
            spec: spec.mapValues { String($0) }, actionBudget: String(budget), travelBudget: String(travelBudget),
            relevance: String(relevance), consent: true)
        if kind != .physics { input.spec = [:] }
        guard let id = UUID(uuidString: planID),
              let fresh = input.approval(review: review, tick: tick, planID: id) else { return false }
        return fresh == self
    }
}
