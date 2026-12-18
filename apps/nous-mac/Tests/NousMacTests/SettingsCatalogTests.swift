import XCTest
@testable import NousMac

/// P-SETTINGS-01/02: the Settings window's catalog and its search. Generated sections and queries:
/// SETTINGS_SEED / SETTINGS_RUNS (default 1000); the seed is printed.
final class SettingsCatalogTests: XCTestCase {
    struct Gen: RandomNumberGenerator { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["SETTINGS_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["SETTINGS_RUNS"] ?? "") ?? 1000

    // Small alphabet with case pairs and spaces, so matches and near-misses are common.
    static let letters: [Character] = ["a", "A", "b", "B", "é", "É", " ", "\n", "-"]
    static let words = ["Brain", "brain", "key", "Grid", "grid", "Map", "secret", "Ollama", "https://", "Noēsis"]

    func text(_ g: inout Gen) -> String {
        var s = ""
        for _ in 0..<g.int(4) { s += g.int(2) == 0 ? g.pick(Self.words) : String(g.pick(Self.letters)) }
        return s
    }

    func sections(_ g: inout Gen) -> [SettingsSection] {
        (0..<g.int(6)).map { _ in
            SettingsSection(id: g.pick(SettingsSectionID.allCases), title: text(&g), symbol: "x",
                            rows: (0..<g.int(5)).map { _ in SettingsRow(id: g.pick(SettingsRowID.allCases), title: text(&g), detail: text(&g)) })
        }
    }

    /// The query as a user types it: a piece of some title or detail, a word, or noise, in any case,
    /// with spaces or newlines around it; sometimes blank.
    func query(_ g: inout Gen, from sections: [SettingsSection]) -> String {
        let texts = sections.flatMap { s in [s.title] + s.rows.flatMap { [$0.title, $0.detail] } }.filter { !$0.isEmpty }
        var core: String
        switch g.int(4) {
        case 0 where !texts.isEmpty:
            let t = Array(g.pick(texts)); let a = g.int(t.count); core = String(t[a..<min(t.count, a + 1 + g.int(4))])
        case 1: core = ""
        case 2: core = g.pick(Self.words)
        default: core = text(&g)
        }
        if g.int(2) == 0 { core = g.int(2) == 0 ? core.uppercased() : core.lowercased() }
        let pad = [" ", "\n", "  ", "\t", ""]
        return g.pick(pad) + core + g.pick(pad)
    }

    /// The requirement, written separately from the code: does `text` hold the typed query?
    func holds(_ text: String, _ query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.range(of: q, options: .caseInsensitive) != nil
    }

    func isSubsequence<T: Equatable>(_ xs: [T], of ys: [T]) -> Bool {
        var i = ys.startIndex
        for x in xs {
            guard let j = ys[i...].firstIndex(of: x) else { return false }
            i = ys.index(after: j)
        }
        return true
    }

    /// P-SETTINGS-01: a blank query shows the sections unchanged; any other shows only sections
    /// with a row left, only rows that hold the query (or sit in a section whose title does), every
    /// such row, and in the order given.
    func testP01Search() {
        print("[P-SETTINGS-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let given = sections(&g)
            let q = query(&g, from: given)
            let shown = SettingsCatalog.search(q, in: given)
            if q.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                XCTAssertEqual(shown, given, "blank query \(q.debugDescription)")
                continue
            }
            // order kept, and each shown section is one of the given ones with some of its rows
            var rest = given[...]
            for s in shown {
                guard let at = rest.firstIndex(where: { $0.id == s.id && $0.title == s.title && $0.symbol == s.symbol && isSubsequence(s.rows, of: $0.rows) }) else {
                    return XCTFail("q=\(q.debugDescription): \(s.title.debugDescription) is not a given section in order")
                }
                XCTAssertFalse(s.rows.isEmpty, "q=\(q.debugDescription): an empty section is shown")
                for r in s.rows { XCTAssertTrue(holds(s.title, q) || holds(r.title, q) || holds(r.detail, q), "q=\(q.debugDescription): \(r) does not match") }
                rest = given[given.index(after: at)...]
            }
            // nothing that matches is left out
            let shownRows = shown.flatMap { s in s.rows.map { [s.title, $0.title, $0.detail] } }
            for s in given {
                for r in s.rows where holds(s.title, q) || holds(r.title, q) || holds(r.detail, q) {
                    XCTAssertTrue(shownRows.contains([s.title, r.title, r.detail]), "q=\(q.debugDescription): \(r) is missing")
                }
            }
        }
    }

    /// P-SETTINGS-02 on generated catalogs: rows shown by a search are some of the given rows, so ids
    /// unique in the catalog stay unique in every search.
    func testP02SearchKeepsIdsUnique() {
        print("[P-SETTINGS-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 1)
        for _ in 0..<runs {
            var ids = SettingsRowID.allCases.shuffled(using: &g)[...]
            let given = sections(&g).map { s in
                SettingsSection(id: s.id, title: s.title, symbol: s.symbol, rows: s.rows.compactMap { r in ids.popFirst().map { SettingsRow(id: $0, title: r.title, detail: r.detail) } })
            }
            let shown = SettingsCatalog.search(query(&g, from: given), in: given).flatMap(\.rows).map(\.id)
            XCTAssertEqual(Set(shown).count, shown.count)
        }
        // and on the real catalog, for every word of every title and detail
        let words = Set(SettingsCatalog.sections.flatMap { s in ([s.title] + s.rows.flatMap { [$0.title, $0.detail] }).flatMap { $0.split(separator: " ").map(String.init) } })
        for w in words {
            let shown = SettingsCatalog.search(w, in: SettingsCatalog.sections)
            let ids = shown.flatMap(\.rows).map(\.id)
            XCTAssertFalse(ids.isEmpty, w)
            XCTAssertEqual(Set(ids).count, ids.count, w)
            XCTAssertTrue(shown.allSatisfy { !$0.rows.isEmpty }, w)
        }
    }

    /// P-SETTINGS-02: the catalog lists each row once, every row the window draws, and no section is empty.
    func testP02Catalog() {
        let s = SettingsCatalog.sections
        XCTAssertEqual(s.map(\.id), [.nous, .account, .appearance, .brain, .chat, .map, .notifications, .background, .privacy, .advanced, .app])
        XCTAssertEqual(s.map(\.id), SettingsSectionID.allCases)
        let ids = s.flatMap(\.rows).map(\.id)
        XCTAssertEqual(ids.count, Set(ids).count, "a row is listed twice")
        XCTAssertEqual(Set(ids), Set(SettingsRowID.allCases), "a row the window draws is not in the catalog")
        for section in s {
            XCTAssertFalse(section.rows.isEmpty, section.title)
            XCTAssertFalse(section.title.isEmpty)
            XCTAssertFalse(section.symbol.isEmpty)
            for r in section.rows { XCTAssertFalse(r.title.isEmpty, "\(r.id)") }
        }
    }

    func testWalletConnectionIsDiscoverableInAccountSettings() {
        let results = SettingsCatalog.search("connect wallet", in: SettingsCatalog.sections)
        XCTAssertEqual(results.map(\.id), [.account])
        XCTAssertEqual(results.flatMap(\.rows).map(\.id), [.wallet])
        let account = SettingsCatalog.sections.first { $0.id == .account }
        XCTAssertEqual(account?.rows.map(\.id), [.gridAddress, .account, .wallet, .joinGrid])
    }

    func testRoomSocialPreferencesAreDiscoverableInNousSettings() {
        for query in ["Share my avatar", "Automatic friendship"] {
            let found = SettingsCatalog.search(query, in: SettingsCatalog.sections)
            XCTAssertEqual(found.map(\.id), [.nous])
            XCTAssertEqual(found.flatMap(\.rows).map(\.id), [.roomSocial])
        }
    }

    func testGenesisMapDefaultAndSavedOverride() throws {
        let address = "https://noesiis.com/world/genesis"
        XCTAssertEqual(AppSettings().mapURL, address)
        let oldSettings = try JSONDecoder().decode(AppSettings.self, from: Data("{}".utf8))
        XCTAssertEqual(oldSettings.mapURL, address)

        var custom = AppSettings()
        custom.mapURL = "https://example.test/map?grid=moon"
        let restored = try JSONDecoder().decode(AppSettings.self, from: JSONEncoder().encode(custom))
        XCTAssertEqual(restored.mapURL, custom.mapURL)
    }

    /// Settings saved before Appearance and Notifications existed keep everything else and get the
    /// defaults (system look, alerts on); a choice made is read back.
    func testAppearanceAndAlertsAreSaved() throws {
        let old = try JSONDecoder().decode(AppSettings.self, from: Data(#"{"httpPort": 9001, "keepNousRunningAfterQuit": false}"#.utf8))
        XCTAssertEqual(old.appearance, .system)
        XCTAssertTrue(old.alerts)
        XCTAssertEqual(old.httpPort, 9001)
        XCTAssertFalse(old.keepNousRunningAfterQuit)
        var s = AppSettings()
        s.appearance = .dark
        s.alerts = false
        let back = try JSONDecoder().decode(AppSettings.self, from: JSONEncoder().encode(s))
        XCTAssertEqual(back, s)
        XCTAssertEqual(back.appearance, .dark)
        XCTAssertFalse(back.alerts)
        XCTAssertNil(Appearance.system.nsAppearance)
        XCTAssertEqual(Appearance.dark.nsAppearance?.name, .darkAqua)
        XCTAssertEqual(Appearance.light.nsAppearance?.name, .aqua)
    }

    func testExamples() {
        let all = SettingsCatalog.sections
        XCTAssertEqual(SettingsCatalog.search("", in: all), all)
        XCTAssertEqual(SettingsCatalog.search(" \n ", in: all), all)
        XCTAssertEqual(SettingsCatalog.search("  KEYCHAIN ", in: all).flatMap(\.rows).map(\.id), [.anthropicKey, .omlxKey, .openAIKey, .cohereKey, .staysHere])
        XCTAssertEqual(SettingsCatalog.search("oMLX", in: all).flatMap(\.rows).map(\.id), [.thinksWith, .omlxKey])
        XCTAssertEqual(SettingsCatalog.search("privacy", in: all).map(\.id), [.privacy])
        XCTAssertEqual(SettingsCatalog.search("privacy", in: all).first?.rows.count, 3)
        XCTAssertEqual(SettingsCatalog.search("zzzz", in: all), [])
    }
}
