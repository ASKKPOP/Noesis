import Foundation

enum ProcessCommand: String, CaseIterable {
    case start = "Start", stop = "Stop", restart = "Restart"
}

// P-MYNCTRL-01
struct ProcessConsent {
    private(set) var pending: ProcessCommand?

    mutating func request(_ command: ProcessCommand) {
        if pending == nil { pending = command }
    }

    mutating func cancel() { pending = nil }

    mutating func confirm() -> ProcessCommand? {
        defer { pending = nil }
        return pending
    }
}

enum DesktopCommand: Equatable {
    case process(ProcessCommand)
    case detail(Pane)

    static let destinations: [Pane] = [.grid, .works, .memory, .localAI, .logs, .skills, .wiki, .connectors, .config, .myNous]

    static func title(_ pane: Pane) -> String {
        pane == .myNous ? "Activity & registration" : pane.title
    }

    // Only a whole, owner-entered command can open a local control. Never parse a model reply.
    static func parse(_ text: String) -> Self? {
        var words = text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".!?")).split(whereSeparator: \.isWhitespace)[...]
        if words.first == "please" { words = words.dropFirst() }
        guard let verb = words.popFirst() else { return nil }
        if let word = words.first, ["the", "my", "your"].contains(word) { words = words.dropFirst() }
        let target = words.joined(separator: " ")
        if ["brain", "brain process"].contains(target),
           let action = ProcessCommand.allCases.first(where: { $0.rawValue.lowercased() == verb }) {
            return .process(action)
        }
        guard ["show", "open", "manage"].contains(verb) else { return nil }
        return destinations.first { title($0).lowercased() == target }.map(Self.detail)
    }
}
