import Foundation

/// The Portal's help (Getting Started, FAQ, Glossary, Support's subjects), written once on the Portal
/// (D-EMBED-02) and read by the app as JSON from `/portal/help/content.json`. The app writes none of it.
struct HelpContent: Decodable, Equatable {
    let version: Int
    let supportEmail: String
    let supportSubjects: [String]
    let steps: [Step]
    let faq: [FAQCategory]
    let glossary: [Term]

    /// What a Getting Started step is done by. A mark this app does not know yet reads as `never`.
    enum Mark: String, Decodable {
        case signedIn, onboarded, never, chatted, tipped, hasNous

        init(from decoder: Decoder) throws {
            self = Mark(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .never
        }
    }

    /// The Grid's `GET /api/v1/portal/human/me/progress` answer, for the signed-in account.
    /// Nested so it does not hide Foundation's `Progress` in the module.
    struct Progress: Decodable, Equatable {
        let onboarded: Bool
        let hasNous: Bool
        let hasChatted: Bool
        let hasTipped: Bool
    }

    /// Where a step's button goes: one of this app's own screens, or a Portal page in the Mac's browser.
    enum Destination: Equatable {
        case pane(Pane)
        case portal(String)
    }

    struct Step: Decodable, Equatable, Identifiable {
        let n: Int
        let title: String
        let desc: String
        let cta: String
        let href: String
        let mark: Mark
        var id: Int { n }

        func done(signedIn: Bool, progress: Progress?) -> Bool {
            guard signedIn else { return false }
            switch mark {
            case .signedIn: return true
            case .never: return false
            case .onboarded: return progress?.onboarded ?? false
            case .chatted: return progress?.hasChatted ?? false
            case .tipped: return progress?.hasTipped ?? false
            case .hasNous: return progress?.hasNous ?? false
            }
        }

        var destination: Destination {
            let link = URLComponents(string: href)
            switch (link?.path, link?.fragment) {
            case ("/portal/auth", _): return .pane(.grid)
            case ("/portal/nous/register", _), ("/portal/download", "my-nous"): return .pane(.myNous)
            default: return .portal(href)
            }
        }
    }

    struct FAQCategory: Decodable, Equatable, Identifiable {
        let category: String
        let items: [Question]
        var id: String { category }
    }

    struct Question: Decodable, Equatable, Identifiable {
        let q: String
        let a: String
        var id: String { q }
    }

    struct Term: Decodable, Equatable, Identifiable {
        let term: String
        let slug: String
        let def: String
        let related: [String]
        var id: String { slug }

        /// The letter the term is filed under in the glossary.
        var letter: String { term.first.map { String($0).uppercased() } ?? "" }
    }

    /// One search result of the Help Center.
    enum Hit: Identifiable, Equatable {
        case step(Step)
        case question(Question, category: String)
        case term(Term)

        var id: String {
            switch self {
            case .step(let s): return "step:\(s.n)"
            case .question(let q, let category): return "faq:\(category):\(q.q)"
            case .term(let t): return "term:\(t.slug)"
            }
        }

        /// The Help screen that shows this result.
        var pane: Pane {
            switch self {
            case .step: return .guide
            case .question: return .faq
            case .term: return .glossary
            }
        }
    }

    /// Steps, then questions, then terms, each in the content's order. Empty for an empty query.
    func search(_ query: String) -> [Hit] {
        guard let needle = Self.needle(query) else { return [] }
        let steps = steps.filter { Self.has(needle, $0.title, $0.desc) }.map(Hit.step)
        let questions = faq.flatMap { c in
            c.items.filter { Self.has(needle, $0.q, $0.a) }.map { Hit.question($0, category: c.category) }
        }
        let terms = glossary.filter { Self.has(needle, $0.term, $0.def) }.map(Hit.term)
        return steps + questions + terms
    }

    /// The help narrowed to a query: FAQ categories keep only matching questions (an emptied category
    /// goes), the glossary only matching terms. An empty query keeps everything.
    func filtered(_ query: String) -> HelpContent {
        guard let needle = Self.needle(query) else { return self }
        let faq = faq.compactMap { c -> FAQCategory? in
            let items = c.items.filter { Self.has(needle, $0.q, $0.a) }
            return items.isEmpty ? nil : FAQCategory(category: c.category, items: items)
        }
        return HelpContent(version: version, supportEmail: supportEmail, supportSubjects: supportSubjects,
                           steps: steps.filter { Self.has(needle, $0.title, $0.desc) }, faq: faq,
                           glossary: glossary.filter { Self.has(needle, $0.term, $0.def) })
    }

    /// The glossary's letters, sorted, each once.
    var letters: [String] { Array(Set(glossary.map(\.letter).filter { !$0.isEmpty })).sorted() }

    /// The terms filed under a letter, in alphabetical order.
    func terms(startingWith letter: String) -> [Term] {
        glossary.filter { $0.letter == letter.uppercased() }
            .sorted { $0.term.localizedCaseInsensitiveCompare($1.term) == .orderedAscending }
    }

    func term(slug: String) -> Term? { glossary.first { $0.slug == slug } }

    /// The Getting Started subtitle: how far the account is, when the Grid has said.
    func guideSummary(signedIn: Bool, progress: Progress?) -> String {
        guard signedIn else { return "\(steps.count) steps to explore the Grid. Sign in under Grid Access to see your progress." }
        guard let progress else { return "\(steps.count) steps to explore the Grid." }
        let done = steps.filter { $0.done(signedIn: true, progress: progress) }.count
        return "\(done) of \(steps.count) steps complete."
    }

    private static func needle(_ query: String) -> String? {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return q.isEmpty ? nil : q
    }

    /// Case- and accent-blind, so "noesis" finds "Noēsis".
    private static func has(_ needle: String, _ texts: String...) -> Bool {
        texts.contains { $0.range(of: needle, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }
}

/// The Portal's help, read once and kept for the app's lifetime; the five Help screens share it.
@MainActor
final class HelpLoader: ObservableObject {
    enum Loaded: Equatable {
        case idle, loading, loaded(HelpContent), failed(String)
    }

    static let shared = HelpLoader()
    static let path = "/portal/help/content.json"

    @Published private(set) var state = Loaded.idle
    var content: HelpContent? {
        if case .loaded(let c) = state { return c }
        return nil
    }
    /// The Portal the current state belongs to: another Portal is read afresh.
    private var source: URL?

    /// Read the help unless it is already here (or on its way) from this Portal. `force` reads it again.
    func load(portal: URL, session: URLSession = .shared, force: Bool = false) async {
        let url = MapBrowser.page(Self.path, on: portal)
        if !force, source == url {
            switch state {
            case .loaded, .loading: return
            case .idle, .failed: break
            }
        }
        source = url
        state = .loading
        let answer: Loaded
        do {
            let (data, response) = try await session.data(from: url)
            answer = Self.read(status: (response as? HTTPURLResponse)?.statusCode ?? 0, data: data)
        } catch {
            answer = .failed(error.localizedDescription)
        }
        // A later load for another Portal wins over this one.
        if source == url { state = answer }
    }

    /// What one answer from the Portal means.
    nonisolated static func read(status: Int, data: Data) -> Loaded {
        guard status == 200 else { return .failed("The Portal answered with an error (\(status)).") }
        guard let content = try? JSONDecoder().decode(HelpContent.self, from: data) else {
            return .failed("The Portal's help could not be read.")
        }
        return .loaded(content)
    }
}

extension HelpContent.Progress {
    /// The signed-in account's progress on the Grid; nil when signed out or the Grid gave none.
    @MainActor
    static func fetch(account: GridAccount, email: String, grid: URL) async -> Self? {
        guard let answer = await account.call("GET", "/api/v1/portal/human/me/progress", email: email, grid: grid),
              answer.status == 200 else { return nil }
        return Support.decode(Self.self, from: answer.json)
    }
}
