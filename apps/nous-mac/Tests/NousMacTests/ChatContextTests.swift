import XCTest
@testable import NousMac

/// What the Chat panel counts (P-CHATCTX-01..03). Generated inputs: CHATCTX_SEED / CHATCTX_RUNS
/// repeat a run; the seed is printed every time.
final class ChatContextTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATCTX_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATCTX_RUNS"] ?? "") ?? 1000
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    static let alphabet: [Character] = Array("ab Z9\n:#-—é漢👩‍👩‍👧🇰🇷\u{301}") // combining marks, emoji clusters, newlines

    func text(_ g: inout Gen) -> String {
        // Mostly short, sometimes around and past the 4,000 limit.
        let n = g.int(5) == 0 ? 3990 + g.int(30) : g.int(40)
        return String((0..<n).map { _ in g.pick(Self.alphabet) })
    }

    func messages(_ g: inout Gen) -> [ChatMessage] {
        (0..<g.int(45)).map { _ in
            ChatMessage(role: g.pick([.human, .nous, .problem]), text: text(&g))
        }
    }

    func cutRef(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.prefix(4000))) }

    // P-CHATCTX-01
    func testP01HistoryIsWhatTheAppSends() {
        print("[P-CHATCTX-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let ms = messages(&g)
            let got = ChatContext.history(ms)
            // Reference, written another way: walk back from the newest.
            var ref: [(Bool, String)] = []
            for m in ms.reversed() where m.role != .problem {
                if ref.count == 20 { break }
                ref.insert((m.role == .human, cutRef(m.text)), at: 0)
            }
            XCTAssertEqual(got.count, ref.count)
            XCTAssertLessThanOrEqual(got.count, ChatContext.historyMax)
            for (a, b) in zip(got, ref) {
                XCTAssertEqual(a.human, b.0)
                XCTAssertEqual(a.text, b.1)
                XCTAssertLessThanOrEqual(a.text.unicodeScalars.count, ChatContext.textMax)
            }
        }
    }

    /// A system prompt shaped like the Brain's: sections joined by a blank line, each after the
    /// first headed `## `; mood and goals sometimes missing.
    func prompt(_ g: inout Gen) -> (prompt: String, mood: String?) {
        var sections = ["You are X, a Nous.\n\n## Who You Are\n" + text(&g), "## Your Personality\n" + text(&g)]
        // The Brain's mood is one line (`MoodState.describe()`).
        let mood: String? = g.int(6) == 0 ? nil : text(&g).replacingOccurrences(of: "\n", with: " ")
        if let mood { sections.append(ChatContext.moodHeading + mood) }
        if g.int(6) != 0 { sections.append(ChatContext.goalsHeading + text(&g).replacingOccurrences(of: "\n\n## ", with: " ")) }
        sections.append("## Current Context\n- Location: here")
        sections.append("## Important Directives\n" + text(&g).replacingOccurrences(of: "\n\n## ", with: " "))
        return (sections.joined(separator: "\n\n"), mood)
    }

    // P-CHATCTX-02
    func testP02PartsAddUpToWhatTheModelIsSent() {
        print("[P-CHATCTX-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 1)
        for _ in 0..<runs {
            let (p, _) = prompt(&g)
            let ms = messages(&g)
            let name = g.pick(["June", "Sophia", "漢 Ω", ""])
            let draft = g.pick(["", "  ", "hello\n", text(&g)])
            let parts = ChatContext.parts(systemPrompt: p, name: name, messages: ms, draft: draft)
            let request = ChatContext.request(name: name, history: ChatContext.history(ms),
                                              text: draft.trimmingCharacters(in: .whitespacesAndNewlines))
            XCTAssertEqual(parts.map(\.chars).reduce(0, +), p.unicodeScalars.count + request.unicodeScalars.count)
            XCTAssertEqual(parts.map(\.kind), ChatContext.Part.Kind.allCases)
            for part in parts {
                XCTAssertGreaterThanOrEqual(part.chars, 0)
                XCTAssertGreaterThanOrEqual(part.tokens * 4, part.chars)
                XCTAssertLessThan(part.tokens * 4, part.chars + 4)
            }
        }
    }

    // P-CHATCTX-03
    func testP03LiveMoodChangesOnlyTheMood() {
        print("[P-CHATCTX-03] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 2)
        for _ in 0..<runs {
            let (p, mood) = prompt(&g)
            let live = text(&g).replacingOccurrences(of: "\n", with: " ")
            let out = ChatContext.withMood(p, mood: live)
            guard let mood else { XCTAssertEqual(out, p); continue }
            XCTAssertEqual(out, p.replacingOccurrences(of: ChatContext.moodHeading + mood + "\n\n## ",
                                                      with: ChatContext.moodHeading + live + "\n\n## "))
            XCTAssertEqual(out.unicodeScalars.count, p.unicodeScalars.count - mood.unicodeScalars.count + live.unicodeScalars.count)
        }
    }

    // P-CHATCTX-04: the Rust core's prompt, as Chat sends it, is the Python Brain's prompt exactly.
    // brain/test/fixtures/local-chat-prompt-<name>.txt are written by the Python Brain's
    // build_system_prompt with no body state (as `local_chat` calls it); a Python test keeps them current.
    func testP04RustPromptAsChatSendsItIsThePythonPrompt() throws {
        for name in ["sophia", "hermes", "themis"] {
            let yaml = try String(contentsOf: Self.repo.appendingPathComponent("brain/data/nous/\(name).yaml"), encoding: .utf8)
            let python = try String(contentsOf: Self.repo.appendingPathComponent("brain/test/fixtures/local-chat-prompt-\(name).txt"), encoding: .utf8)
            let rust = try BrainCore.view(yaml: yaml, tick: 0).systemPrompt
            XCTAssertTrue(rust.contains("## Your body (Bios)"), name) // the core shows the body; Chat does not
            XCTAssertEqual(ChatContext.asLocalChat(rust), python, name)
        }
    }

    // P-CHATCTX-04: generated prompts: only the body section and the time lines go, nothing else.
    func testP04BodyLeavesNothingElse() {
        print("[P-CHATCTX-04] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed &+ 3)
        for _ in 0..<runs {
            let (p, _) = prompt(&g)
            let loc = "- Location: " + text(&g).replacingOccurrences(of: "\n", with: " ")
            var body = ""
            if g.int(2) == 0 { body += "\n\n## Your body (Bios)\n- energy: low\n- sustenance: " + g.pick(["low", "med", "high"]) }
            if g.int(2) == 0 { body += "\n- ticks since your birth: \(g.int(10_000))" }
            if g.int(2) == 0 { body += "\n- subjective time sense: 1.\(g.int(99))x (1.00 = neutral)" }
            let plain = p.replacingOccurrences(of: "## Current Context\n- Location: here", with: "## Current Context\n" + loc)
            let withBody = plain.replacingOccurrences(of: "## Current Context\n" + loc, with: "## Current Context\n" + loc + body)
            XCTAssertEqual(ChatContext.asLocalChat(withBody), plain)
            XCTAssertEqual(ChatContext.asLocalChat(plain), plain)
        }
    }

    /// The wording the app mirrors is the Brain's: a change there fails here.
    func testTheWordingIsTheBrains() throws {
        func source(_ path: String) throws -> String {
            try String(contentsOf: Self.repo.appendingPathComponent(path), encoding: .utf8)
        }
        let handler = try source("brain/src/noesis_brain/rpc/handler.py")
        XCTAssertTrue(handler.contains(#"f"Your human is talking with you privately, on their own machine. The conversation so far:\n\n""#))
        XCTAssertTrue(handler.contains(#"f"{transcript}\n\n""#))
        XCTAssertTrue(handler.contains(#"f"Reply to their last message in character as {self.psyche.name}. ""#))
        XCTAssertTrue(handler.contains(#"f"Plain prose, 1-4 sentences. Give only your reply.","#))
        XCTAssertTrue(handler.contains(#"f"{'Your human' if role == 'human' else self.psyche.name}: {said}" for role, said in turns"#))
        XCTAssertTrue(handler.contains(#"transcript = "\n".join("#))
        XCTAssertTrue(handler.contains("max_tokens=\(ChatContext.replyMaxTokens), purpose=\"conversation\""))
        let chat = try source("brain/src/noesis_brain/http/local_chat.py")
        XCTAssertTrue(chat.contains("CHAT_TEXT_MAX = \(ChatContext.textMax)\n"))
        XCTAssertTrue(chat.contains("CHAT_HISTORY_MAX = \(ChatContext.historyMax)\n"))
        let system = try source("brain/src/noesis_brain/prompts/system.py")
        XCTAssertTrue(system.contains("\"\"\"## Current Emotional State\n{mood.describe()}\"\"\""))
        XCTAssertTrue(system.contains("\"\"\"## Your Goals\n{telos.describe()}\"\"\""))
        XCTAssertTrue(system.contains("return \"\\n\\n\".join(sections)"))
    }

    /// June's prompt as the Python Brain built it (brain-v0.1.3, 2026-12-02): sections of
    /// 221 + 407 + 67 + 359 + 44 + 469 characters, 1,577 in all.
    func testJunesMeasuredPrompt() {
        let sections = [String(repeating: "i", count: 221), "## Your Personality\n" + String(repeating: "p", count: 407 - 20),
                        ChatContext.moodHeading + String(repeating: "m", count: 67 - 27),
                        ChatContext.goalsHeading + String(repeating: "g", count: 359 - 14),
                        "## Current Context\n" + String(repeating: "c", count: 44 - 19),
                        "## Important Directives\n" + String(repeating: "d", count: 469 - 24)]
        let p = sections.joined(separator: "\n\n")
        XCTAssertEqual(p.count, 1577)
        let parts = ChatContext.parts(systemPrompt: p, name: "June", messages: [], draft: "")
        XCTAssertEqual(parts[1].chars, 67 + 2)
        XCTAssertEqual(parts[2].chars, 359 + 2)
        XCTAssertEqual(parts[0].chars, 1577 - 69 - 361)
    }
}
