import Foundation

enum AutonomyMode: String, Codable, CaseIterable, Identifiable {
    case automatic, confirm, orders

    var id: Self { self }

    var title: String {
        switch self {
        case .automatic: return "100% Automatic"
        case .confirm: return "Confirm with me"
        case .orders: return "Only on my order"
        }
    }

    var explanation: String {
        switch self {
        case .automatic: return "Nous chooses goals and carries out permitted work."
        case .confirm: return "Nous proposes work and waits for your approval before acting."
        case .orders: return "Nous starts work when you give an explicit order."
        }
    }
}

struct AutonomySnapshot: Decodable, Equatable {
    struct Proposal: Decodable, Equatable {
        let id: String
        let summary: String
        let expiresTick: Int64

        private enum CodingKeys: String, CodingKey {
            case id, summary
            case expiresTick = "expires_tick"
        }
    }

    let did: String
    let mode: AutonomyMode
    let configured: Bool
    let paused: Bool
    let revision: Int64
    let status: String
    let proposal: Proposal?
    let goal: String?
    let task: String?
    let outcome: String?
    let tick: Int64?
    let history: [Activity]?

    struct Activity: Decodable, Equatable, Identifiable {
        let id: Int64
        let task: String
        let state: String

        var stateLabel: String {
            switch state {
            case "dispatch_recorded": return "Waiting for Grid evidence"
            case "done": return "Complete"
            case "blocked": return "Blocked"
            default: return "Ready"
            }
        }
    }

    var effectiveMode: AutonomyMode? { configured ? mode : nil }

    var statusLabel: String {
        switch status {
        case "choose_mode": return "Choose an automation mode"
        case "paused": return "Paused"
        case "awaiting_approval": return "Waiting for your approval"
        case "approved": return "Approved"
        case "waiting_for_order": return "Waiting for an order"
        case "planning": return "Planning"
        case "ready": return "Ready"
        case "declined": return "Proposal declined"
        case "expired": return "Approval expired"
        default: return status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}

enum AutonomyChange: Equatable {
    case mode(AutonomyMode), pause(Bool), approve(String), decline(String), order(String)

    struct Command: Encodable {
        let did: String
        let revision: Int64
        var mode: AutonomyMode?
        var paused: Bool?
        var approve: String?
        var decline: String?
        var goal: String?
    }

    func command(for snapshot: AutonomySnapshot) -> Command {
        var command = Command(did: snapshot.did, revision: snapshot.revision)
        switch self {
        case .mode(let mode): command.mode = mode
        case .pause(let paused): command.paused = paused
        case .approve(let id): command.approve = id
        case .decline(let id): command.decline = id
        case .order(let goal): command.goal = goal
        }
        return command
    }

    var path: String {
        if case .order = self { return "/local/autonomy/order" }
        return "/local/autonomy"
    }

    static func orderGoal(_ input: String) -> String? {
        let goal = input.trimmingCharacters(in: .whitespacesAndNewlines)
        return (1...500).contains(goal.unicodeScalars.count) ? goal : nil
    }
}
