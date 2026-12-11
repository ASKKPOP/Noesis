import XCTest
@testable import NousMac

/// The Portal's help as the app reads it (`/portal/help/content.json`, D-EMBED-01): decoding, the
/// Getting Started marks, where a step's button goes, the Help Center search and the glossary index.
final class HelpContentTests: XCTestCase {
    typealias Mark = HelpContent.Mark
    typealias Progress = HelpContent.Progress

    static let fixture = #"""
    {
      "version": 1,
      "supportEmail": "support@noesis.ai",
      "supportSubjects": ["Bug Report", "Feature Request", "Account Issue", "Payment Issue", "Other"],
      "updatedAt": "2026-12-07",
      "steps": [
        {"n": 1, "title": "Connect Your Wallet", "desc": "Sign in with your wallet or email.", "cta": "Go to Sign In", "href": "/portal/auth", "mark": "signedIn"},
        {"n": 2, "title": "Pick a Goal", "desc": "Tell the Portal what brings you to the Grid.", "cta": "Start Onboarding", "href": "/portal/onboarding", "mark": "onboarded"},
        {"n": 3, "title": "Meet a Nous", "desc": "Chat with a Nous in the Agora.", "cta": "Open the Agora", "href": "/portal/agora", "mark": "chatted", "extra": true}
      ],
      "faq": [
        {"category": "Wallet & Auth", "items": [
          {"q": "What is Noēsis?", "a": "A Grid where each Nous lives, thinks and trades."},
          {"q": "Do I need a wallet?", "a": "No. An email account works too."}
        ]},
        {"category": "Nous", "items": [
          {"q": "How do I chat with a Nous?", "a": "Open the Agora and pick one."}
        ]}
      ],
      "glossary": [
        {"term": "Agora", "slug": "agora", "def": "The public square where every Nous speaks.", "related": ["nous", "tick", "norm"]},
        {"term": "Nous", "slug": "nous", "def": "A mind that lives on the Grid.", "related": ["agora"]},
        {"term": "Norm", "slug": "norm", "def": "A rule the Polis agreed on.", "related": []},
        {"term": "Tick", "slug": "tick", "def": "One beat of the Grid's clock.", "related": ["nous"]},
        {"term": "zk-proof", "slug": "zk-proof", "def": "A proof that shows nothing but that it holds.", "related": ["missing"]}
      ]
    }
    """#

    static func content() throws -> HelpContent { try JSONDecoder().decode(HelpContent.self, from: Data(fixture.utf8)) }

    // MARK: Decoding

    func testTheFixtureDecodesWithEveryPartInOrderAndUnknownKeysIgnored() throws {
        let c = try Self.content()
        XCTAssertEqual(c.version, 1)
        XCTAssertEqual(c.supportEmail, "support@noesis.ai")
        XCTAssertEqual(c.supportSubjects, ["Bug Report", "Feature Request", "Account Issue", "Payment Issue", "Other"])
        XCTAssertEqual(c.steps.map(\.n), [1, 2, 3])
        XCTAssertEqual(c.steps.map(\.mark), [.signedIn, .onboarded, .chatted])
        XCTAssertEqual(c.steps[0].cta, "Go to Sign In")
        XCTAssertEqual(c.faq.map(\.category), ["Wallet & Auth", "Nous"])
        XCTAssertEqual(c.faq[0].items.map(\.q), ["What is Noēsis?", "Do I need a wallet?"])
        XCTAssertEqual(c.glossary.map(\.slug), ["agora", "nous", "norm", "tick", "zk-proof"])
        XCTAssertEqual(c.glossary[0].related, ["nous", "tick", "norm"])
    }

    func testEveryKnownMarkDecodesAndAnUnknownOneIsNever() throws {
        for raw in ["signedIn", "onboarded", "never", "chatted", "tipped", "hasNous"] {
            XCTAssertEqual(try JSONDecoder().decode([Mark].self, from: Data(#"["\#(raw)"]"#.utf8)), [Mark(rawValue: raw)!])
        }
        XCTAssertEqual(try JSONDecoder().decode([Mark].self, from: Data(#"["votedInPolis", ""]"#.utf8)), [.never, .never])
    }

    func testAMissingFieldFailsToDecode() {
        let broken = Self.fixture.replacingOccurrences(of: #""supportEmail": "support@noesis.ai","#, with: "")
        XCTAssertThrowsError(try JSONDecoder().decode(HelpContent.self, from: Data(broken.utf8)))
    }

    // MARK: Getting Started

    private func step(_ mark: Mark, href: String = "/portal/x") -> HelpContent.Step {
        HelpContent.Step(n: 1, title: "t", desc: "d", cta: "c", href: href, mark: mark)
    }

    private static let none = Progress(onboarded: false, hasNous: false, hasChatted: false, hasTipped: false)
    private static let all = Progress(onboarded: true, hasNous: true, hasChatted: true, hasTipped: true)
    private static let only: [String: Progress] = [
        "onboarded": Progress(onboarded: true, hasNous: false, hasChatted: false, hasTipped: false),
        "hasNous": Progress(onboarded: false, hasNous: true, hasChatted: false, hasTipped: false),
        "hasChatted": Progress(onboarded: false, hasNous: false, hasChatted: true, hasTipped: false),
        "hasTipped": Progress(onboarded: false, hasNous: false, hasChatted: false, hasTipped: true),
    ]
    /// The flag of the Grid's answer that each mark reads (none: signedIn and never).
    private static let flag: [Mark: String] = [.onboarded: "onboarded", .hasNous: "hasNous", .chatted: "hasChatted", .tipped: "hasTipped"]
    private static let marks: [Mark] = [.signedIn, .onboarded, .never, .chatted, .tipped, .hasNous]

    func testSignedOutNoStepIsDoneWhateverTheProgressSays() {
        for mark in Self.marks {
            for progress in [nil, Self.none, Self.all] {
                XCTAssertFalse(step(mark).done(signedIn: false, progress: progress), "\(mark) signed out, \(String(describing: progress))")
            }
        }
    }

    func testSignedInWithoutProgressOnlyTheSignInStepIsDone() {
        for mark in Self.marks {
            XCTAssertEqual(step(mark).done(signedIn: true, progress: nil), mark == .signedIn, "\(mark)")
        }
    }

    func testSignedInEachFlagMarksExactlyItsOwnStep() {
        for mark in Self.marks {
            XCTAssertEqual(step(mark).done(signedIn: true, progress: Self.none), mark == .signedIn, "\(mark) with nothing done")
            XCTAssertEqual(step(mark).done(signedIn: true, progress: Self.all), mark != .never, "\(mark) with everything done")
            for (name, progress) in Self.only {
                XCTAssertEqual(step(mark).done(signedIn: true, progress: progress), mark == .signedIn || Self.flag[mark] == name,
                               "\(mark) with only \(name)")
            }
        }
    }

    func testAccountAndRegistrationStepsOpenTheNativeScreens() {
        XCTAssertEqual(step(.signedIn, href: "/portal/auth").destination, .pane(.grid))
        XCTAssertEqual(step(.signedIn, href: "/portal/auth?next=/portal/agora").destination, .pane(.grid))
        XCTAssertEqual(step(.hasNous, href: "/portal/nous/register").destination, .pane(.myNous))
        XCTAssertEqual(step(.hasNous, href: "/portal/download#my-nous").destination, .pane(.myNous))
        XCTAssertEqual(step(.never, href: "/portal/download").destination, .portal("/portal/download"))
        XCTAssertEqual(step(.never, href: "/portal/onboarding").destination, .portal("/portal/onboarding"))
        XCTAssertEqual(step(.never, href: "/portal/authors").destination, .portal("/portal/authors"))
        XCTAssertEqual(step(.never, href: "/portal/auth/email").destination, .portal("/portal/auth/email"))
    }

    func testTheGuideSummarySaysHowFarTheAccountIs() throws {
        let c = try Self.content()
        XCTAssertEqual(c.guideSummary(signedIn: false, progress: nil),
                       "3 steps to explore the Grid. Sign in under Grid Access to see your progress.")
        XCTAssertEqual(c.guideSummary(signedIn: true, progress: nil), "3 steps to explore the Grid.")
        XCTAssertEqual(c.guideSummary(signedIn: true, progress: Self.none), "1 of 3 steps complete.")
        XCTAssertEqual(c.guideSummary(signedIn: true, progress: Self.only["hasChatted"]), "2 of 3 steps complete.")
        XCTAssertEqual(c.guideSummary(signedIn: true, progress: Self.all), "3 of 3 steps complete.")
    }

    func testProgressDecodesFromTheGridsAnswer() {
        let json: [String: Any] = ["onboarded": true, "hasNous": false, "hasChatted": true, "hasTipped": false]
        XCTAssertEqual(Support.decode(Progress.self, from: json), Progress(onboarded: true, hasNous: false, hasChatted: true, hasTipped: false))
    }

    // MARK: Search

    func testAnEmptyOrBlankQueryFindsNothing() throws {
        let c = try Self.content()
        for q in ["", " ", "\n\t  "] { XCTAssertEqual(c.search(q), [], "“\(q)”") }
    }

    func testSearchIsCaseAndAccentBlindAndTrimmed() throws {
        let c = try Self.content()
        let agora = ["step:3", "faq:Nous:How do I chat with a Nous?", "term:agora"]
        XCTAssertEqual(c.search("agora").map(\.id), agora)
        XCTAssertEqual(c.search("  AGORA \n").map(\.id), agora)
        XCTAssertEqual(c.search("aGoRa").map(\.id), agora)
        XCTAssertEqual(c.search("noesis").map(\.id), ["faq:Wallet & Auth:What is Noēsis?"])
        XCTAssertEqual(c.search("NOĒSIS").map(\.id), ["faq:Wallet & Auth:What is Noēsis?"])
    }

    func testSearchListsStepsThenQuestionsThenTermsEachInContentOrder() throws {
        let c = try Self.content()
        XCTAssertEqual(c.search("nous").map(\.id), [
            "step:3",
            "faq:Wallet & Auth:What is Noēsis?",
            "faq:Nous:How do I chat with a Nous?",
            "term:agora", "term:nous",
        ])
        XCTAssertEqual(c.search("nous").map(\.pane), [.guide, .faq, .faq, .glossary, .glossary])
    }

    func testAnItemMatchingTwiceIsListedOnce() throws {
        let c = try Self.content()
        // "wallet" is in both the question and the answer of "Do I need a wallet?", and in step 1's title and text.
        let ids = c.search("wallet").map(\.id)
        XCTAssertEqual(ids, ["step:1", "faq:Wallet & Auth:Do I need a wallet?"])
        XCTAssertEqual(Set(ids).count, ids.count)
    }

    // MARK: Glossary and filtering

    func testTheGlossaryIsIndexedByUppercaseFirstLetter() throws {
        let c = try Self.content()
        XCTAssertEqual(c.letters, ["A", "N", "T", "Z"])
        XCTAssertEqual(c.terms(startingWith: "N").map(\.term), ["Norm", "Nous"], "alphabetical within a letter")
        XCTAssertEqual(c.terms(startingWith: "z").map(\.slug), ["zk-proof"])
        XCTAssertEqual(c.terms(startingWith: "Q"), [])
        XCTAssertEqual(c.term(slug: "tick")?.term, "Tick")
        XCTAssertNil(c.term(slug: "missing"))
    }

    func testFilteringKeepsOnlyMatchesAndDropsEmptiedCategories() throws {
        let c = try Self.content()
        XCTAssertEqual(c.filtered("  "), c)
        let f = c.filtered("agora")
        XCTAssertEqual(f.faq.map(\.category), ["Nous"])
        XCTAssertEqual(f.faq.first?.items.map(\.q), ["How do I chat with a Nous?"])
        XCTAssertEqual(f.glossary.map(\.slug), ["agora"])
        XCTAssertEqual(f.letters, ["A"])
        XCTAssertEqual(f.steps.map(\.n), [3])
        XCTAssertEqual(f.supportSubjects, c.supportSubjects)
        XCTAssertEqual(c.filtered("no such words").faq, [])
    }

    // MARK: Loading

    func testAnAnswerIsReadOnlyWhenItIsA200WithTheHelp() {
        XCTAssertEqual(HelpLoader.read(status: 200, data: Data(Self.fixture.utf8)), .loaded(try! Self.content()))
        guard case .failed = HelpLoader.read(status: 404, data: Data(Self.fixture.utf8)) else { return XCTFail("404") }
        guard case .failed = HelpLoader.read(status: 200, data: Data("<html>".utf8)) else { return XCTFail("not JSON") }
        guard case .failed = HelpLoader.read(status: 200, data: Data(#"{"version":1}"#.utf8)) else { return XCTFail("partial") }
    }

    @MainActor func testTheHelpIsReadOncePerPortalAndAgainOnReload() async throws {
        StubGrid.requests = []
        StubGrid.answer = { _ in (200, ["Content-Type": "application/json"], Data(Self.fixture.utf8)) }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubGrid.self]
        let session = URLSession(configuration: config)
        let loader = HelpLoader()
        let portal = URL(string: "https://noesiis.test/worldmap/orbital?x=1#y")!

        await loader.load(portal: portal, session: session)
        XCTAssertEqual(loader.state, .loaded(try Self.content()))
        XCTAssertEqual(loader.content?.steps.count, 3)
        XCTAssertEqual(StubGrid.requests.map(\.url?.absoluteString), ["https://noesiis.test/portal/help/content.json"])

        await loader.load(portal: portal, session: session)
        XCTAssertEqual(StubGrid.requests.count, 1, "kept for the app's lifetime")

        await loader.load(portal: portal, session: session, force: true)
        XCTAssertEqual(StubGrid.requests.count, 2, "Reload reads it again")

        StubGrid.answer = { _ in (500, [:], Data()) }
        await loader.load(portal: URL(string: "https://other.test")!, session: session)
        XCTAssertEqual(StubGrid.requests.last?.url?.host, "other.test", "another Portal is read afresh")
        guard case .failed = loader.state else { return XCTFail("a 500 is a failure") }
        XCTAssertNil(loader.content)
    }

    // MARK: Generated (P-HELP-02)

    struct Gen: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; return state }
    }
    static let cases = 500
    /// Few letters, accents and both cases, so generated texts share words often.
    static let alphabet = Array("abcēAB Ce")

    static func text(_ g: inout Gen, _ range: ClosedRange<Int> = 1...14) -> String {
        String((0..<Int.random(in: range, using: &g)).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &g)] })
    }

    static func randomContent(_ g: inout Gen) -> HelpContent {
        let marks: [Mark] = [.signedIn, .onboarded, .never, .chatted, .tipped, .hasNous]
        let steps = (0..<Int.random(in: 0...5, using: &g)).map {
            HelpContent.Step(n: $0 + 1, title: text(&g), desc: text(&g), cta: "Go", href: "/portal/x", mark: marks.randomElement(using: &g)!)
        }
        let faq = (0..<Int.random(in: 0...3, using: &g)).map { c in
            HelpContent.FAQCategory(category: "C\(c)", items: (0..<Int.random(in: 1...4, using: &g)).map { i in
                HelpContent.Question(q: "Q\(c).\(i) " + text(&g), a: text(&g))
            })
        }
        let glossary = (0..<Int.random(in: 0...6, using: &g)).map { i in
            HelpContent.Term(term: text(&g, 1...6).trimmingCharacters(in: .whitespaces) + "\(i)", slug: "t\(i)", def: text(&g), related: [])
        }
        return HelpContent(version: 1, supportEmail: "s@x", supportSubjects: [], steps: steps, faq: faq, glossary: glossary)
    }

    static func fold(_ s: String) -> String { s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }
    static func holds(_ query: String, _ texts: String...) -> Bool {
        let q = fold(query.trimmingCharacters(in: .whitespacesAndNewlines))
        return texts.contains { fold($0).contains(q) }
    }

    func testP_HELP_02_searchFindsExactlyTheMatchingItemsInOrder() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("P-HELP-02 seed=\(seed) cases=\(Self.cases)")
        var g = Gen(state: seed)
        for _ in 0..<Self.cases {
            let c = Self.randomContent(&g)
            let query = Bool.random(using: &g) ? Self.text(&g, 1...3) : (c.glossary.randomElement(using: &g)?.term ?? Self.text(&g, 1...3))
            let blank = query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            // The expected hits, from the requirement: every matching item, steps then questions then terms.
            let expected: [String] = blank ? [] :
                c.steps.filter { Self.holds(query, $0.title, $0.desc) }.map { "step:\($0.n)" }
                + c.faq.flatMap { cat in cat.items.filter { Self.holds(query, $0.q, $0.a) }.map { "faq:\(cat.category):\($0.q)" } }
                + c.glossary.filter { Self.holds(query, $0.term, $0.def) }.map { "term:\($0.slug)" }
            XCTAssertEqual(c.search(query).map(\.id), expected, "query “\(query)” seed \(seed)")
        }
    }

    func testP_HELP_02_aTermsOwnNameAlwaysFindsIt() {
        let seed = UInt64(ProcessInfo.processInfo.environment["NOUS_TEST_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970)
        print("P-HELP-02 names seed=\(seed) cases=\(Self.cases)")
        var g = Gen(state: seed)
        for _ in 0..<Self.cases {
            let c = Self.randomContent(&g)
            for t in c.glossary {
                let typed = "  " + (Bool.random(using: &g) ? t.term.uppercased() : t.term.lowercased()) + " "
                XCTAssertTrue(c.search(typed).contains(.term(t)), "“\(typed)” seed \(seed)")
                XCTAssertTrue(c.filtered(typed).terms(startingWith: t.letter).contains(t), "“\(typed)” seed \(seed)")
            }
        }
    }
}
