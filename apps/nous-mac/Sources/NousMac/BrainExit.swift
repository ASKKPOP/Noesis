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
