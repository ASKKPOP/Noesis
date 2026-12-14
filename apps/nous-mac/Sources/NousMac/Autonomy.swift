import Foundation

enum AutonomyMode: String, Codable {
    case automatic, confirm, orders
}

struct AutonomySnapshot: Decodable, Equatable {
    let did: String
    let mode: AutonomyMode
    let configured: Bool
    let paused: Bool
    let revision: Int64
    let status: String
    let goal: String?
    let task: String?
    let outcome: String?
    let tick: Int64?
    let history: [Activity]?
    let publicResearch: Bool?
    let publicTopic: String?
    let publicResearchActivity: ResearchActivity?
    let planProgress: PlanProgress?
    let peerActivity: PeerActivity?

    struct PeerActivity: Decodable, Equatable {
        let status: String
        let peer: String
        let goal: String
        let cardId: String?

        private enum CodingKeys: String, CodingKey {
            case status, peer, goal
            case cardId = "card_id"
        }

        var statusLabel: String {
            switch status {
            case "draft": return "Preparing invitation"
            case "dispatched": return "Waiting for Grid receipt"
            case "linked": return "Work Card linked"
            case "done": return "Complete"
            default: return status.capitalized
            }
        }
    }

    struct PlanProgress: Decodable, Equatable {
        let completed: Int
        let total: Int
    }

    struct ResearchActivity: Decodable, Equatable {
        let topic: String
        let phase: String
        let retrievedSources: Int
        let candidateCount: Int
        let coverage: String?
        let reason: String?
        let findings: [Finding]?
        let comparison: Comparison?

        struct Comparison: Decodable, Equatable {
            let summary: String
            let sharedTerms: [String]
            let sourceSpecificTerms: [String]

            private enum CodingKeys: String, CodingKey {
                case summary
                case sharedTerms = "shared_terms"
                case sourceSpecificTerms = "source_specific_terms"
            }
        }

        struct Finding: Decodable, Equatable {
            let quote: String
            let url: URL
        }

        private enum CodingKeys: String, CodingKey {
            case topic, phase, coverage, reason, findings, comparison
            case retrievedSources = "retrieved_sources"
            case candidateCount = "candidate_count"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case did, mode, configured, paused, revision, status, goal, task, outcome, tick, history
        case publicResearch = "public_research"
        case publicTopic = "public_topic"
        case publicResearchActivity = "public_research_activity"
        case planProgress = "plan_progress"
        case peerActivity = "peer_activity"
    }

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

    var automaticActive: Bool { configured && mode == .automatic }
    var automationLabel: String { automaticActive ? "100% Automatic" : "Brain update required" }

    var statusLabel: String {
        guard automaticActive else { return "Brain update required" }
        switch status {
        case "paused": return "Paused"
        case "planning": return "Planning"
        case "ready": return "Ready"
        default: return status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}

enum AutonomyChange: Equatable {
    case pause(Bool), publicResearch(Bool), publicTopic(String)

    struct Command: Encodable {
        let did: String
        let revision: Int64
        var paused: Bool?
        var enabled: Bool?
        var topic: String?
    }

    func command(for snapshot: AutonomySnapshot) -> Command {
        var command = Command(did: snapshot.did, revision: snapshot.revision)
        switch self {
        case .pause(let paused): command.paused = paused
        case .publicResearch(let enabled): command.enabled = enabled
        case .publicTopic(let topic): command.topic = topic
        }
        return command
    }

    var path: String {
        switch self {
        case .publicResearch: return "/local/autonomy/research"
        case .publicTopic: return "/local/autonomy/research-topic"
        case .pause: return "/local/autonomy"
        }
    }
}
