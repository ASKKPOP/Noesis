import Foundation

/// The Nous ID the Brain goes by when NOUS_DID is not set. The same rule as the Brain's
/// noesis_brain/identity.py: the Grid takes a Nous only as `did:noesis:nous:<id>`; the three
/// system agents keep `did:noesis:<name>`. P-ENROLL-01.
enum NousID {
    static let systemAgents: Set<String> = ["sophia", "hermes", "themis"]

    static func slug(_ name: String) -> String {
        name.lowercased()
            .replacingOccurrences(of: "[^a-z0-9_-]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }

    /// `override` (NOUS_DID) when given; otherwise the default; nil when the name has nothing usable.
    static func did(name: String, override: String?) -> String? {
        if let o = override?.trimmingCharacters(in: .whitespaces), !o.isEmpty { return o }
        let s = slug(name)
        guard !s.isEmpty else { return nil }
        return systemAgents.contains(s) ? "did:noesis:\(s)" : "did:noesis:nous:\(s)"
    }
}

/// How the Brain ended. Exit code 78 (EX_CONFIG) is the Brain saying the Grid refused this Nous
/// for a reason waiting will not fix (noesis_brain/__main__.py EXIT_GRID_REFUSED); restarting
/// cannot help, so the app stops and says why. Every other exit is restarted. P-ENROLL-02.
enum BrainExit {
    static let gridRefused: Int32 = 78
    static let marker = "GRID_REFUSED: "

    /// The reason to show when the Brain must not be restarted; nil to restart as usual.
    static func refusal(status: Int32, logs: [String]) -> String? {
        guard status == gridRefused else { return nil }
        guard let line = logs.last(where: { $0.contains(marker) }),
              let range = line.range(of: marker) else { return "the Grid refused this Nous" }
        let why = line[range.upperBound...].trimmingCharacters(in: .whitespaces)
        return why.isEmpty ? "the Grid refused this Nous" : why
    }
}

/// Why a running Brain is not answering yet, and what it waits for to join its Grid. Since D-APP-19 the Brain
/// opens its port and answers chat at once, and joins its Grid in the background, saying in its output what it
/// waits for (brain-rs/server/src/grid.rs); a Brain from before opened its port only once the Grid let it in.
/// P-APPWAIT-01, P-APPWAIT-02.
enum BrainWait {
    static let prefix = "[Brain] "
    static let markers = ["waiting for approval", "trying again"]
    static let lead = "The Brain is running but cannot answer yet. "

    /// What the Brain waits for: its newest line, when that line says it is waiting; nil otherwise.
    static func reason(logs: [String]) -> String? {
        guard let line = logs.last(where: { $0.hasPrefix(prefix) }),
              markers.contains(where: line.contains) else { return nil }
        return String(line.dropFirst(prefix.count))
    }

    /// What to show for a failed request: the Brain's own reason when nothing answered on its port, it is
    /// running and it says it is waiting; the error as it is otherwise.
    static func explain(_ error: Error, running: Bool, logs: [String]) -> String {
        guard running, (error as? BrainAPIError)?.notAnswering == true, let why = reason(logs: logs) else {
            return error.localizedDescription
        }
        return lead + why
    }

    /// The sidebar notice while a running Brain is not on its Grid yet (D-APP-19, P-APPWAIT-02): shown beside the
    /// chat, never in place of an answer. The newest line that is the Brain's or a refusal decides: the Grid's
    /// refusal, what the Brain says it waits for (the key code to file, or the Grid to answer), else nothing.
    static func notice(running: Bool, logs: [String]) -> String? {
        guard running, let line = logs.last(where: { $0.hasPrefix(prefix) || $0.contains(BrainExit.marker) }) else { return nil }
        if let range = line.range(of: BrainExit.marker) {
            let why = line[range.upperBound...].trimmingCharacters(in: .whitespaces)
            return "The Grid refused this Nous (\(why.isEmpty ? "no reason given" : why)). It keeps chatting on this Mac only. "
                + "Fix its registration on the Portal, then restart the Brain."
        }
        guard let why = reason(logs: [line]) else { return nil }
        return "Not on the Grid yet: " + why + " Chat works meanwhile, on this Mac only."
    }
}
