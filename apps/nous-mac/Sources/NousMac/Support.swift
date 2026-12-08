import Foundation

/// The rules the Grid holds a new support ticket to (grid/src/api/portal/support.ts), checked here
/// first so a ticket the Grid would refuse is never sent.
enum SupportRules {
    static let maxLength = 1000

    /// The message as it is sent: without the spaces and blank lines around it.
    static func trimmed(_ message: String) -> String { message.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The message's length as the Grid counts it (JavaScript's `length`: UTF-16 units).
    static func length(_ message: String) -> Int { trimmed(message).utf16.count }

    /// Nil when the ticket may be sent, else why not.
    static func check(subject: String, subjects: [String], message: String) -> String? {
        guard subjects.contains(subject) else { return "Choose a subject." }
        let n = length(message)
        if n == 0 { return "Write a message." }
        if n > maxLength { return "The message is \(n) characters; at most \(maxLength) fit." }
        return nil
    }
}

/// One of the signed-in person's tickets, from `GET /api/v1/portal/support/tickets`.
struct Ticket: Decodable, Identifiable, Equatable {
    let id: String
    let subject: String
    let status: String
    let createdAtMs: Int
    let replyCount: Int

    enum CodingKeys: String, CodingKey {
        case id, subject, status
        case createdAtMs = "created_at_ms"
        case replyCount = "reply_count"
    }

    var created: Date { Date(timeIntervalSince1970: Double(createdAtMs) / 1000) }
    var isOpen: Bool { status == "open" }
}

/// One ticket with its answers, oldest first, from `GET /api/v1/portal/support/tickets/:id`.
struct TicketThread: Decodable, Equatable {
    struct Detail: Decodable, Equatable {
        let id: String
        let subject: String
        let message: String
        let status: String
        let createdAtMs: Int

        enum CodingKeys: String, CodingKey {
            case id, subject, message, status
            case createdAtMs = "created_at_ms"
        }
    }

    struct Reply: Decodable, Equatable, Identifiable {
        let id: String
        /// "operator" (the Grid's support) or "user" (the person).
        let author: String
        let body: String
        let createdAtMs: Int

        enum CodingKeys: String, CodingKey {
            case id, author, body
            case createdAtMs = "created_at_ms"
        }

        var fromSupport: Bool { author == "operator" }
        var created: Date { Date(timeIntervalSince1970: Double(createdAtMs) / 1000) }
    }

    let ticket: Detail
    let replies: [Reply]
}

/// Why a support request did not work, in words for the person.
struct SupportError: Error, Equatable {
    let reason: String
}

/// The Grid's support desk, as the signed-in account (through `GridAccount.call`).
@MainActor
enum Support {
    static let ticketsPath = "/api/v1/portal/support/tickets"

    /// Open a ticket. Returns the new ticket's id, or why it was not opened.
    static func open(subject: String, message: String, subjects: [String],
                     account: GridAccount, email: String, grid: URL) async -> Result<String, SupportError> {
        if let problem = SupportRules.check(subject: subject, subjects: subjects, message: message) {
            return .failure(SupportError(reason: problem))
        }
        let body = ["subject": subject, "message": SupportRules.trimmed(message)]
        guard let answer = await account.call("POST", ticketsPath, body: body, email: email, grid: grid) else {
            return .failure(unreached(account))
        }
        if answer.status == 201, let id = answer.json["id"] as? String { return .success(id) }
        return .failure(refusal(answer))
    }

    /// The person's tickets, newest first.
    static func tickets(account: GridAccount, email: String, grid: URL) async -> Result<[Ticket], SupportError> {
        struct List: Decodable { let tickets: [Ticket] }
        return await get(List.self, ticketsPath, account: account, email: email, grid: grid).map(\.tickets)
    }

    /// One ticket with its answers.
    static func thread(id: String, account: GridAccount, email: String, grid: URL) async -> Result<TicketThread, SupportError> {
        let safe = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? id
        return await get(TicketThread.self, "\(ticketsPath)/\(safe)", account: account, email: email, grid: grid)
    }

    private static func get<T: Decodable>(_ type: T.Type, _ path: String,
                                          account: GridAccount, email: String, grid: URL) async -> Result<T, SupportError> {
        guard let answer = await account.call("GET", path, email: email, grid: grid) else { return .failure(unreached(account)) }
        guard answer.status == 200 else { return .failure(refusal(answer)) }
        guard let value = decode(type, from: answer.json) else {
            return .failure(SupportError(reason: "The Grid's answer could not be read."))
        }
        return .success(value)
    }

    /// `GridAccount.call` gives nil both with no session and with no answer; the account's state tells which.
    private static func unreached(_ account: GridAccount) -> SupportError {
        if case .signedIn = account.state { return SupportError(reason: "The Grid could not be reached.") }
        return SupportError(reason: "Sign in under Grid Access to contact support.")
    }

    private static func refusal(_ answer: (status: Int, json: [String: Any])) -> SupportError {
        switch answer.status {
        case 400: return SupportError(reason: answer.json["error"] as? String ?? "The Grid did not accept the ticket.")
        case 401: return SupportError(reason: "The Grid did not accept this sign-in. Sign in again under Grid Access.")
        case 404: return SupportError(reason: "That ticket was not found.")
        case 503: return SupportError(reason: "Support is not available on this Grid right now.")
        default: return SupportError(reason: "The Grid answered with an error (\(answer.status)).")
        }
    }

    /// A JSON object `GridAccount.call` already parsed, read into a type.
    nonisolated static func decode<T: Decodable>(_ type: T.Type, from json: [String: Any]) -> T? {
        guard let data = try? JSONSerialization.data(withJSONObject: json) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}
