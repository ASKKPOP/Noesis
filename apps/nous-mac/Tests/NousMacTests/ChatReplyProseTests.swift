import XCTest
@testable import NousMac

final class ChatReplyProseTests: XCTestCase {
    private let seed = UInt64(ProcessInfo.processInfo.environment["CHATREPLYPROSE_SEED"] ?? "")
        ?? UInt64(Date().timeIntervalSince1970 * 1000)
    private let runs = 1_200

    private func words(_ gen: inout ChatComposeTests.Gen) -> String {
        let pieces = ["plan", "시장", "👋🏽", "école", "決定", "cafe\u{301}", "step"]
        return (0...gen.int(5)).map { _ in gen.pick(pieces) }.joined(separator: " ")
    }

    /// P-CHATDISCUSS-03: block formatting and emphasis leave code literal.
    func testDiscussionProseKeepsFormattingAndLiteralCode() {
        print("[P-CHATDISCUSS-03 formatting] seed=\(seed) runs=\(runs)")
        var gen = ChatComposeTests.Gen(state: seed)
        for index in 0..<runs {
            let title = words(&gen)
            let strong = words(&gen)
            let item = words(&gen)
            let level = 1 + gen.int(6)
            let order = 1 + gen.int(999)
            let fence = gen.pick(["```", "````", "~~~", "~~~~"])
            let code = "# Sample **\(words(&gen))**\n\n  [literal](https://example.com/code)\n"
            let list = gen.pick(["-", "*", "+"])
            let body = """
            \(String(repeating: "#", count: level)) \(title)

            Next **\(strong)**.
            Second line

            \(list) \(item)

            \(order). Selected

            \(fence)text
            \(code)\(fence)
            """
            let reply = index.isMultiple(of: 2) ? body : body.replacingOccurrences(of: "\n", with: "\r\n")
            let blocks = ChatReplyMarkdown.blocks(reply)
            let want: [ChatReplyMarkdown.Kind] = [
                .heading(level), .prose, .list(marker: "•", depth: 0), .list(marker: "\(order).", depth: 0), .code,
            ]
            guard blocks.map(\.kind) == want else { return XCTFail("case \(index) lost block formatting") }
            XCTAssertEqual(blocks.map { String($0.text.characters) }, [title, "Next \(strong).\nSecond line", item, "Selected", code])
            let strongRuns = blocks[1].text.runs.filter { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true }
            XCTAssertEqual(strongRuns.map { String(blocks[1].text[$0.range].characters) }.joined(), strong)
            XCTAssertTrue(blocks[4].text.runs.allSatisfy { $0.link == nil && $0.inlinePresentationIntent == nil })
        }
    }

    /// P-CHATDISCUSS-03: Only HTTP(S) destinations become clickable, and image markup stays text.
    func testLinksStayWebOnly() {
        print("[P-CHATDISCUSS-03 links] seed=\(seed) runs=\(runs)")
        var gen = ChatComposeTests.Gen(state: seed)
        for index in 0..<runs {
            let scheme = gen.pick(["http", "https"])
            let url = "\(scheme)://example.com/review/\(gen.int(10_000))"
            let plainURL = "https://example.org/workshop/\(gen.int(10_000))"
            let badURL = gen.pick([
                "file:///tmp/\(gen.int(1000))", "javascript:alert%281%29", "ftp://example.com",
                "mailto:owner@example.com", "data:text/html,no", "/relative", "https:",
            ])
            let name = words(&gen)
            let text = """
            [\(name)](\(url)) \(plainURL) [www.example.net](\(badURL))
            ![illustration](https://example.com/image.png) `www.example.org`
            """
            let blocks = ChatReplyMarkdown.blocks(text)
            let links = blocks.flatMap { $0.text.runs.compactMap(\.link).map(\.absoluteString) }
            XCTAssertEqual(links, [url, plainURL], "case \(index) for \(badURL)")
            XCTAssertTrue(blocks.allSatisfy { $0.text.runs.allSatisfy { $0.imageURL == nil } })
        }
    }

    func testExistingBareSiteLinkAndNestedLists() {
        let blocks = ChatReplyMarkdown.blocks("""
        Go to noesiis.com/reports/.

        1. Plan
           - Verify
        """)
        XCTAssertEqual(blocks.map(\.kind), [.prose, .list(marker: "1.", depth: 0), .list(marker: "•", depth: 1)])
        XCTAssertEqual(blocks.first?.text.runs.compactMap(\.link).first?.host, "noesiis.com")
    }
}
