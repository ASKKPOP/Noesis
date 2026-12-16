// P-ACTIVITY-02. Saved records and the selected chart window never drive Now.
enum ActivityStatus: Equatable {
    case reply
    case detail(String)

    static func resolve(running: Bool, replying: Bool, stopping: Bool, step: LiveStep?,
                        goal: String?, available: Bool = true) -> Self {
        guard running else { return .detail("Brain stopped") }
        if replying {
            if stopping { return .detail("Stopping reply…") }
            guard let step, case .tool(let name, .running) = step.kind else { return .reply }
            switch name {
            case "nous_relationships", "grid_relationships_graph": return .detail("Checking relationships")
            case "act_direct_message", "conversation_post": return .detail("Sending a message")
            case "parcel_build": return .detail(step.buildsHome ? "Building a house" : "Building a structure")
            case "parcel_build_from_blueprint": return .detail("Building from a blueprint")
            case "memory_search", "memory_recent": return .detail("Reviewing memories")
            case "plan_set": return .detail("Planning")
            default: return .detail("Running · " + name)
            }
        }
        guard available else { return .detail("Waiting for Brain status") }
        return .detail(goal.map { "Current goal · " + $0 } ?? "Ready")
    }

    func label(word: String) -> String {
        switch self {
        case .reply: return word + "…"
        case .detail(let text): return text
        }
    }
}
