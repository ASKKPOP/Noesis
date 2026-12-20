import Foundation

struct TelosProfile: Codable, Equatable {
    struct Goal: Codable, Equatable, Identifiable {
        let id: String
        let sequence: Int
        let revision: Int
        let description: String
        let goalType: String
        let priority: Double
        let status: String
        let purpose: String
        let author: String
        let audience: String
        let blockedReason: String?

        enum CodingKeys: String, CodingKey {
            case id, sequence, revision, description, priority, status, purpose, author, audience
            case goalType = "goal_type"
            case blockedReason = "blocked_reason"
        }
    }
    let did: String
    let revision: Int
    let goals: [Goal]
}

/// A command is created once per user action. Retrying a lost reply resends the same object.
struct TelosCommand: Codable, Equatable {
    let did: String
    let requestID: String
    let expectedRevision: Int
    let action: String
    var goalID: String? = nil
    var expectedGoalRevision: Int? = nil
    var description: String? = nil
    var goalType: String? = nil
    var priority: Double? = nil

    enum CodingKeys: String, CodingKey {
        case did, action, description, priority
        case requestID = "request_id"
        case expectedRevision = "expected_revision"
        case goalID = "goal_id"
        case expectedGoalRevision = "expected_goal_revision"
        case goalType = "goal_type"
    }

    static func add(to profile: TelosProfile, description: String, goalType: String, priority: Double) -> TelosCommand {
        TelosCommand(did: profile.did, requestID: UUID().uuidString, expectedRevision: profile.revision,
                     action: "add", description: description, goalType: goalType, priority: priority)
    }

    static func change(_ action: String, in profile: TelosProfile, goal: TelosProfile.Goal,
                       description: String? = nil, priority: Double? = nil) -> TelosCommand {
        TelosCommand(did: profile.did, requestID: UUID().uuidString, expectedRevision: profile.revision,
                     action: action, goalID: goal.id, expectedGoalRevision: goal.revision,
                     description: description, priority: priority)
    }
}

struct TelosReceipt: Decodable, Equatable {
    let did: String
    let requestID: String
    let revision: Int
    let goalID: String
    enum CodingKeys: String, CodingKey {
        case did, revision
        case requestID = "request_id"
        case goalID = "goal_id"
    }
}
