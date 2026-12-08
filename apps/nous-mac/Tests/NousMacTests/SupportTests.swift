import XCTest
@testable import NousMac

/// Support from the app (grid/src/api/portal/support.ts): the rules a new ticket is held to, reading the
/// person's tickets and one ticket's thread, and opening a ticket as the signed-in account.
@MainActor
final class SupportTests: XCTestCase {
    static let subjects = ["Bug Report", "Feature Request", "Account Issue", "Payment Issue", "Other"]
    private let grid = URL(string: "https://grid.test")!
    private let service = "com.noesiis.nous.tests.support"
    private let email = "support-tester@grid.test"

    private func account() -> GridAccount {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubGrid.self]
        return GridAccount(session: URLSession(configuration: config), service: service, install: { _ in }, remove: { _ in })
    }

    /// An account signed in on the stub Grid; the requests list starts empty after it.
    private func signedIn() async -> GridAccount {
        StubGrid.answer = { _ in
            (200, ["Set-Cookie": "noesis_portal_token=tok123; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400"],
             Data(#"{"did":"did:noesis:human:abc","is_new":false}"#.utf8))
        }
        let account = account()
        await account.signIn(email: email, password: "test-pass", grid: grid)
        XCTAssertEqual(account.state, .signedIn(did: "did:noesis:human:abc"))
        StubGrid.requests = []
        return account
    }

    override func setUp() async throws {
        StubGrid.requests = []
        Keychain.delete(account: "\(email)@grid.test", service: service)
    }

    override func tearDown() async throws {
        Keychain.delete(account: "\(email)@grid.test", service: service)
    }

    // MARK: Rules

    func testAMessageOf1To1000CharactersWithAKnownSubjectMayBeSent() {
        XCTAssertNil(SupportRules.check(subject: "Bug Report", subjects: Self.subjects, message: "x"))
        XCTAssertNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: String(repeating: "a", count: 1000)))
        XCTAssertNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: "  \n" + String(repeating: "a", count: 1000) + "\n  "),
                     "the spaces around the message do not count")
    }

    func testAnEmptyBlankOrTooLongMessageIsRefused() {
        for message in ["", " ", "\n\t \n"] {
            XCTAssertNotNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: message), "“\(message)”")
        }
        XCTAssertNotNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: String(repeating: "a", count: 1001)))
    }

    func testTheLengthIsCountedAsTheGridCountsIt() {
        // JavaScript counts UTF-16 units: an emoji is two.
        XCTAssertNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: String(repeating: "😀", count: 500)))
        XCTAssertNotNil(SupportRules.check(subject: "Other", subjects: Self.subjects, message: String(repeating: "😀", count: 501)))
    }

    func testASubjectNotOnTheListIsRefused() {
        for subject in ["", "bug report", "Billing", "Other "] {
            XCTAssertNotNil(SupportRules.check(subject: subject, subjects: Self.subjects, message: "Help"), "“\(subject)”")
        }
    }

    // MARK: Decoding

    private static func object(_ text: String) -> [String: Any] {
        try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
    }

    func testTheTicketListDecodesFromTheGridsAnswer() {
        struct List: Decodable { let tickets: [Ticket] }
        let json = Self.object(#"""
        {"tickets":[
          {"id":"t-2","subject":"Bug Report","status":"open","created_at":"2026-12-07T10:00:00.000Z","created_at_ms":1796637600000,"reply_count":2,"last_activity_ms":1796641200000},
          {"id":"t-1","subject":"Other","status":"closed","created_at":"2026-12-01T10:00:00.000Z","created_at_ms":1796119200000,"reply_count":0,"last_activity_ms":1796119200000}
        ]}
        """#)
        let list = Support.decode(List.self, from: json)?.tickets
        XCTAssertEqual(list, [
            Ticket(id: "t-2", subject: "Bug Report", status: "open", createdAtMs: 1796637600000, replyCount: 2),
            Ticket(id: "t-1", subject: "Other", status: "closed", createdAtMs: 1796119200000, replyCount: 0),
        ])
        XCTAssertEqual(list?.first?.created, Date(timeIntervalSince1970: 1796637600))
    }

    func testATicketThreadDecodesFromTheGridsAnswer() {
        let json = Self.object(#"""
        {"ticket":{"id":"t-2","subject":"Bug Report","message":"The map is blank.","status":"open","created_at_ms":1796637600000,"last_activity_ms":1796641200000},
         "replies":[{"id":"r-1","author":"operator","body":"Which browser?","created_at_ms":1796639400000},
                    {"id":"r-2","author":"user","body":"The app.","created_at_ms":1796641200000}]}
        """#)
        let thread = Support.decode(TicketThread.self, from: json)
        XCTAssertEqual(thread?.ticket, TicketThread.Detail(id: "t-2", subject: "Bug Report", message: "The map is blank.", status: "open", createdAtMs: 1796637600000))
        XCTAssertEqual(thread?.replies.map(\.body), ["Which browser?", "The app."])
        XCTAssertEqual(thread?.replies.map(\.fromSupport), [true, false])
    }

    func testAnAnswerMissingAFieldDoesNotDecode() {
        XCTAssertNil(Support.decode(Ticket.self, from: ["id": "t", "subject": "Other", "status": "open"]))
    }

    // MARK: Requests

    func testOpeningATicketPostsTheTrimmedMessageAsTheAccountAndReturnsItsId() async throws {
        let account = await signedIn()
        StubGrid.answer = { _ in (201, [:], Data(#"{"id":"0b5c1c2e-1","status":"open"}"#.utf8)) }
        let result = await Support.open(subject: "Bug Report", message: "  The map is blank.\n\n", subjects: Self.subjects,
                                        account: account, email: email, grid: grid)
        XCTAssertEqual(result, .success("0b5c1c2e-1"))
        let sent = try XCTUnwrap(StubGrid.requests.last)
        XCTAssertEqual(sent.httpMethod, "POST")
        XCTAssertEqual(sent.url?.absoluteString, "https://grid.test/api/v1/portal/support/tickets")
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Cookie"), "noesis_portal_token=tok123")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(sent.httpBodyStreamData)) as? [String: String])
        XCTAssertEqual(body, ["subject": "Bug Report", "message": "The map is blank."])
    }

    func testATicketBreakingTheRulesIsNeverSent() async {
        let account = await signedIn()
        let blank = await Support.open(subject: "Other", message: "   ", subjects: Self.subjects, account: account, email: email, grid: grid)
        let badSubject = await Support.open(subject: "Spam", message: "Hi", subjects: Self.subjects, account: account, email: email, grid: grid)
        guard case .failure = blank, case .failure = badSubject else { return XCTFail("both must be refused") }
        XCTAssertTrue(StubGrid.requests.isEmpty)
    }

    func testTheGridsRefusalIsShown() async {
        let account = await signedIn()
        StubGrid.answer = { _ in (400, [:], Data(#"{"error":"Message must be 1-1000 characters."}"#.utf8)) }
        let result = await Support.open(subject: "Other", message: "Hi", subjects: Self.subjects, account: account, email: email, grid: grid)
        XCTAssertEqual(result, .failure(SupportError(reason: "Message must be 1-1000 characters.")))
    }

    func testSignedOutNothingIsSent() async {
        let account = account()
        let result = await Support.open(subject: "Other", message: "Hi", subjects: Self.subjects, account: account, email: email, grid: grid)
        guard case .failure = result else { return XCTFail("signed out cannot open a ticket") }
        XCTAssertTrue(StubGrid.requests.isEmpty)
    }

    func testTheTicketsAndOneThreadAreReadAsTheAccount() async throws {
        let account = await signedIn()
        StubGrid.answer = { request in
            if request.url?.path == "/api/v1/portal/support/tickets" {
                return (200, [:], Data(#"{"tickets":[{"id":"t-9","subject":"Other","status":"open","created_at":"x","created_at_ms":5,"reply_count":1,"last_activity_ms":6}]}"#.utf8))
            }
            return (200, [:], Data(#"{"ticket":{"id":"t-9","subject":"Other","message":"Hi","status":"open","created_at_ms":5,"last_activity_ms":6},"replies":[{"id":"r","author":"operator","body":"Hello","created_at_ms":6}]}"#.utf8))
        }
        let tickets = await Support.tickets(account: account, email: email, grid: grid)
        XCTAssertEqual(tickets, .success([Ticket(id: "t-9", subject: "Other", status: "open", createdAtMs: 5, replyCount: 1)]))
        let thread = await Support.thread(id: "t-9", account: account, email: email, grid: grid)
        XCTAssertEqual(try thread.get().replies.map(\.body), ["Hello"])
        XCTAssertEqual(StubGrid.requests.map(\.url?.path), ["/api/v1/portal/support/tickets", "/api/v1/portal/support/tickets/t-9"])
        XCTAssertEqual(StubGrid.requests.map(\.httpMethod), ["GET", "GET"])

        StubGrid.answer = { _ in (404, [:], Data(#"{"error":"ticket_not_found"}"#.utf8)) }
        guard case .failure = await Support.thread(id: "someone-else", account: account, email: email, grid: grid) else {
            return XCTFail("another person's ticket is not shown")
        }
    }
}
