import XCTest
@testable import NousMac

/// P-CHATHOME-01, P-CHATLINK-01, P-CHATLINK-02 (D-APP-16, 2026-12-08): the greeting word for the hour,
/// the address "Add a link" accepts, and a message's text with its web addresses made clickable.
/// Generated input: CHATCOMPOSE_SEED / CHATCOMPOSE_RUNS (default 2000); the seed is printed.
final class ChatComposeTests: XCTestCase {
    struct Gen: RandomNumberGenerator { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ a: [T]) -> T { a[int(a.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATCOMPOSE_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATCOMPOSE_RUNS"] ?? "") ?? 2000

    static let pieces: [String] = ["a", "Z", "9", ".", "/", "?", "#", ":", "-", "_", "%", "=", "&", "@", " ", "\t", "\n", "\r", "\u{00A0}", "\u{2003}", "\u{0}", "\u{7F}",
                                   "é", "한", "👋🏽", "e\u{301}", "http://", "https://", "HTTPS://", "Http://", "ftp://", "file:///", "javascript:", "mailto:", "example.com", "noesiis.com/reports/", "www."]

    func text(_ g: inout Gen, max: Int = 12) -> String {
        (0..<g.int(max + 1)).map { _ in g.pick(Self.pieces) }.joined()
    }

    func isBlank(_ u: Unicode.Scalar) -> Bool { u.properties.isWhitespace || u.value < 0x20 || u.value == 0x7F }

    /// P-CHATHOME-01: Morning for 5-11, Afternoon for 12-17, Evening for every other number.
    func testP01GreetingForEveryHour() {
        print("[P-CHATHOME-01] seed=\(seed) runs=\(runs)")
        for h in -48...72 {
            let want = (5...11).contains(h) ? "Morning" : ((12...17).contains(h) ? "Afternoon" : "Evening")
            XCTAssertEqual(ChatCompose.greeting(hour: h), want, "hour \(h)")
        }
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let h = Int(truncatingIfNeeded: g.next())
            let word = ChatCompose.greeting(hour: h)
            XCTAssertTrue(["Morning", "Afternoon", "Evening"].contains(word))
            XCTAssertEqual(word == "Morning", h >= 5 && h <= 11)
            XCTAssertEqual(word == "Afternoon", h >= 12 && h <= 17)
        }
    }

    /// P-CHATLINK-01: what the box accepts is a web address: http:// or https://, then a host
    /// character, no whitespace or control character, at most `linkMax` characters; it is the typed
    /// text with the spaces around it dropped, with https:// in front only when it had neither
    /// start; taking it again changes nothing. Added to a draft, the draft stays in front, whole,
    /// and the link is the end.
    func testP01LinkAcceptedIsAWebAddress() {
        print("[P-CHATLINK-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var accepted = 0
        for i in 0..<runs {
            var raw = text(&g)
            if i % 3 == 0 { raw = g.pick(["", " ", "\n "]) + g.pick(["https://", "http://", "HTTP://", ""]) + g.pick(["example.com", "noesiis.com/reports/?a=1#x", "한.kr", "localhost:8090/x"]) + g.pick(["", " ", "\n"]) }
            if i % 97 == 0 { raw = "https://e.com/" + String(repeating: "a", count: ChatCompose.linkMax - 15 + g.int(3)) }
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let link = ChatCompose.link(raw) else {
                // Refused: empty, too long, or not a web address either as typed or with https:// in front.
                let lower = trimmed.lowercased()
                let had = lower.hasPrefix("http://") || lower.hasPrefix("https://")
                let candidate = had ? trimmed : "https://" + trimmed
                XCTAssertTrue(trimmed.isEmpty || candidate.count > ChatCompose.linkMax || !ChatCompose.isWebAddress(candidate), "refused a good address: \(raw.debugDescription)")
                continue
            }
            accepted += 1
            let lower = link.lowercased()
            XCTAssertTrue(lower.hasPrefix("http://") || lower.hasPrefix("https://"), link.debugDescription)
            XCTAssertFalse(link.unicodeScalars.contains(where: isBlank), link.debugDescription)
            XCTAssertLessThanOrEqual(link.count, ChatCompose.linkMax)
            let rest = link.dropFirst(lower.hasPrefix("https://") ? 8 : 7)
            XCTAssertFalse(rest.isEmpty)
            XCTAssertFalse(["/", "?", "#"].contains(rest.first!), link.debugDescription)
            XCTAssertTrue(link == trimmed || link == "https://" + trimmed, "changed what was typed: \(raw.debugDescription) → \(link.debugDescription)")
            XCTAssertEqual(link == trimmed, trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://"))
            XCTAssertEqual(ChatCompose.link(link), link, "not stable")
            let draft = text(&g)
            let out = ChatCompose.appended(draft, link: link)
            XCTAssertTrue(out.hasPrefix(draft) && out.hasSuffix(link))
            XCTAssertTrue(out == draft + link || out == draft + " " + link)
            XCTAssertEqual(out == draft + link, draft.isEmpty || draft.last!.isWhitespace)
        }
        XCTAssertGreaterThan(accepted, runs / 5, "the generator made too few good addresses")
    }

    /// P-CHATLINK-02: whatever stretches a detector reports (also outside the text, negative, empty,
    /// splitting a character, or going somewhere that is not a web address), the text shown is the
    /// message's text, character for character, and every link in it goes to a web address.
    func testP02ShownTextIsTheMessageAndLinksAreWeb() {
        print("[P-CHATLINK-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var links = 0
        for _ in 0..<runs {
            let message = text(&g, max: 20)
            let n = message.utf16.count
            let found = (0..<g.int(5)).map { _ in
                ChatCompose.Found(start: g.int(8) == 0 ? -g.int(5) - 1 : g.int(n + 3),
                                  length: g.int(8) == 0 ? -g.int(3) : g.int(n + 4),
                                  address: g.pick(["https://example.com/a", "http://x.y", "HTTPS://A.B/?q=1", "mailto:a@b.c", "file:///etc/passwd", "javascript:alert(1)", "https://", "https:// a.b", "", "ftp://a.b"]))
            }
            let shown = ChatCompose.linked(message, found: found)
            XCTAssertEqual(String(shown.characters), message)
            for run in shown.runs {
                guard let url = run.link else { continue }
                links += 1
                XCTAssertTrue(ChatCompose.isWebAddress(url.absoluteString), url.absoluteString)
                XCTAssertTrue(["http", "https"].contains(url.scheme?.lowercased() ?? ""))
            }
            // The Mac's own detector, on the same text.
            let real = ChatCompose.linked(message)
            XCTAssertEqual(String(real.characters), message)
            for run in real.runs where run.link != nil {
                XCTAssertTrue(["http", "https"].contains(run.link!.scheme?.lowercased() ?? ""), run.link!.absoluteString)
            }
        }
        XCTAssertGreaterThan(links, runs / 20, "the generator made too few links")
    }

    func testExamples() {
        XCTAssertEqual(ChatCompose.link(" noesiis.com/reports/ "), "https://noesiis.com/reports/")
        XCTAssertEqual(ChatCompose.link("http://example.com"), "http://example.com")
        XCTAssertNil(ChatCompose.link("https://"))
        XCTAssertNil(ChatCompose.link("two words"))
        XCTAssertNil(ChatCompose.link("https:///path"))
        let shown = ChatCompose.linked("see https://noesiis.com/reports/ now")
        XCTAssertEqual(shown.runs.compactMap(\.link).map(\.absoluteString), ["https://noesiis.com/reports/"])
        XCTAssertTrue(ChatCompose.linked("write to a@b.co").runs.allSatisfy { $0.link == nil })
    }
}
