import Foundation

// P-PULSE-02. Both approval and refusal consume the pending request.
struct JoinConsent {
    // The Brain addresses services at the HTTPS origin, regardless of a trailing slash.
    static func origin(_ value: String) -> String? {
        guard var parts = URLComponents(string: value), parts.scheme?.lowercased() == "https",
              parts.user == nil, parts.password == nil, let host = parts.host, !host.isEmpty,
              parts.path.isEmpty || parts.path == "/", parts.query == nil, parts.fragment == nil else { return nil }
        parts.scheme = "https"
        parts.host = host.lowercased()
        parts.path = ""
        if parts.port == 443 { parts.port = nil }
        return parts.string
    }

    struct Request: Equatable {
        let owner: String
        let community: String
    }
    var pending: Request?

    mutating func decide(_ current: Request, confirmed: Bool) -> Bool {
        defer { pending = nil }
        return confirmed && pending == current
    }
}
