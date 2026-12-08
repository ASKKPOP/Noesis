import XCTest
@testable import NousMac

/// Voice input (D-APP-14): P-VOICE-01 (the language asked for), P-VOICE-02 (the WAV the app writes) and
/// P-VOICE-04 (the composer's voice phases) on `ChatVoice`, `VoiceLanguage` and `WAV`, with generated inputs.
/// VOICE_SEED / VOICE_RUNS (default 1000); the seed is printed.
final class ChatVoiceTests: XCTestCase {
    struct Gen { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func pick<T>(_ xs: [T]) -> T { xs[int(xs.count)] }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["VOICE_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["VOICE_RUNS"] ?? "") ?? 1000

    // MARK: P-VOICE-01

    func testP01LanguageIsAlwaysOneCohereKnows() {
        print("[P-VOICE-01] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let codes: [String?] = VoiceLanguage.supported + ["", "EN", "en-US", "zh-Hans", "ko_KR", "xx", "sv", "ru", "hi", "k", "eng", nil, " en", "é"]
        for _ in 0..<runs {
            let code = g.int(3) == 0 ? String((0..<g.int(4)).map { _ in g.pick(Array("abcdefghijklmnopqrstuvwxyz-_ ")) }) : g.pick(codes)
            let picked = VoiceLanguage.pick(code)
            XCTAssertTrue(VoiceLanguage.supported.contains(picked), "\(String(describing: code)) → \(picked)")
            if let code, VoiceLanguage.supported.contains(code) { XCTAssertEqual(picked, code) } else { XCTAssertEqual(picked, "en") }
        }
        XCTAssertEqual(VoiceLanguage.supported.count, 14)
        XCTAssertTrue(VoiceLanguage.supported.contains(VoiceLanguage.current))
    }

    // MARK: P-VOICE-02

    private func u32(_ d: Data, _ at: Int) -> UInt32 { d[at..<at + 4].withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }.littleEndian }
    private func u16(_ d: Data, _ at: Int) -> UInt16 { d[at..<at + 2].withUnsafeBytes { $0.loadUnaligned(as: UInt16.self) }.littleEndian }

    func testP02WavIsSixteenKilohertzMonoPcm() {
        print("[P-VOICE-02] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let n = g.int(4) == 0 ? 0 : g.int(5000)
            let samples = (0..<n).map { _ in Int16(truncatingIfNeeded: g.next()) }
            let wav = WAV.encode(samples: samples)
            XCTAssertEqual(wav.count, 44 + 2 * n)
            XCTAssertEqual(String(decoding: wav[0..<4], as: UTF8.self), "RIFF")
            XCTAssertEqual(Int(u32(wav, 4)), 36 + 2 * n)
            XCTAssertEqual(String(decoding: wav[8..<12], as: UTF8.self), "WAVE")
            XCTAssertEqual(String(decoding: wav[12..<16], as: UTF8.self), "fmt ")
            XCTAssertEqual(u32(wav, 16), 16)
            XCTAssertEqual(u16(wav, 20), 1)       // PCM
            XCTAssertEqual(u16(wav, 22), 1)       // mono
            XCTAssertEqual(u32(wav, 24), 16_000)
            XCTAssertEqual(u32(wav, 28), 32_000)  // byte rate
            XCTAssertEqual(u16(wav, 32), 2)       // block align
            XCTAssertEqual(u16(wav, 34), 16)
            XCTAssertEqual(String(decoding: wav[36..<40], as: UTF8.self), "data")
            XCTAssertEqual(Int(u32(wav, 40)), 2 * n)
            // the samples, little-endian, in order
            let back = (0..<n).map { i in Int16(bitPattern: u16(wav, 44 + 2 * i)) }
            XCTAssertEqual(back, samples)
        }
    }

    // MARK: P-VOICE-04

    private func event(_ g: inout Gen, _ s: ChatVoice.State) -> ChatVoice.Event {
        let current: Int
        switch s.phase {
        case .idle: current = 0
        case .recording(let id), .transcribing(let id): current = id
        }
        // the current recording often, a stale or future number sometimes
        let id = g.int(4) == 0 ? g.int(s.next + 2) : current
        switch g.int(5) {
        case 0, 1: return .press
        case 2: return .recordingFailed(id, g.pick(["no microphone", "refused"]))
        case 3: return .transcribed(id, .success(g.pick(["hello", "  two words ", "", "   ", "안녕", "a\nb"])))
        default: return .transcribed(id, .failure(ChatVoice.Failure(why: g.pick(["Cohere could not transcribe: 401 invalid api token", "offline"]))))
        }
    }

    func testP04PhasesAndOneTranscriptPerRecording() {
        print("[P-VOICE-04] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        var appendsSeen = 0, stalesSeen = 0
        for _ in 0..<runs {
            var s = ChatVoice.State()
            var appended: [Int: Int] = [:]  // recording number → transcripts appended for it
            var started = 0
            for _ in 0..<(1 + g.int(12)) {
                let before = s
                let e = event(&g, s)
                let o = ChatVoice.step(s, e)
                s = o.state
                // the phases cycle idle → recording → transcribing → idle, by a press or a result for the current one
                switch (before.phase, o.state.phase) {
                case (.idle, .idle), (.recording, .recording), (.transcribing, .transcribing): break
                case (.idle, .recording(let id)):
                    XCTAssertEqual(e, .press); XCTAssertEqual(id, before.next); XCTAssertEqual(o.effect, .startRecording(id)); started += 1
                case (.recording(let id), .transcribing(let id2)):
                    XCTAssertEqual(e, .press); XCTAssertEqual(id, id2); XCTAssertEqual(o.effect, .stopAndTranscribe(id))
                case (.recording(let id), .idle):
                    guard case .recordingFailed(let f, _) = e else { return XCTFail("left recording on \(e)") }
                    XCTAssertEqual(f, id); XCTAssertNotNil(o.state.note)
                case (.transcribing(let id), .idle):
                    guard case .transcribed(let d, _) = e else { return XCTFail("left transcribing on \(e)") }
                    XCTAssertEqual(d, id)
                default: XCTFail("\(before.phase) → \(o.state.phase) on \(e)")
                }
                if let words = o.append {
                    appendsSeen += 1
                    guard case .transcribing(let id) = before.phase, case .transcribed(let d, .success(let text)) = e else { return XCTFail("appended on \(e)") }
                    XCTAssertEqual(d, id)
                    XCTAssertEqual(words, text.trimmingCharacters(in: .whitespacesAndNewlines))
                    XCTAssertFalse(words.isEmpty)
                    appended[id, default: 0] += 1
                    XCTAssertEqual(o.state.phase, .idle)
                    XCTAssertNil(o.state.note)
                }
                // a stale or future result, a failure, a press while transcribing: nothing appended
                switch e {
                case .press where before.phase == .transcribing(currentID(before)):
                    XCTAssertEqual(o, ChatVoice.Outcome(state: before))
                case .transcribed(let d, _) where d != currentID(before) || before.phase != .transcribing(d):
                    stalesSeen += 1
                    XCTAssertEqual(o, ChatVoice.Outcome(state: before))
                case .recordingFailed(let d, _) where before.phase != .recording(d):
                    XCTAssertEqual(o, ChatVoice.Outcome(state: before))
                case .transcribed(_, .failure):
                    XCTAssertNil(o.append)
                default: break
                }
            }
            for (_, count) in appended { XCTAssertEqual(count, 1) }
            XCTAssertLessThanOrEqual(appended.count, started)
        }
        XCTAssertTrue(runs < 100 || (appendsSeen > 0 && stalesSeen > 0))
    }

    private func currentID(_ s: ChatVoice.State) -> Int {
        switch s.phase {
        case .idle: return 0
        case .recording(let id), .transcribing(let id): return id
        }
    }

    func testAppendedKeepsASpaceBetweenWords() {
        XCTAssertEqual(ChatVoice.appended("", "hello"), "hello")
        XCTAssertEqual(ChatVoice.appended("Dear Nous,", "hello"), "Dear Nous, hello")
        XCTAssertEqual(ChatVoice.appended("line\n", "hello"), "line\nhello")
        XCTAssertEqual(ChatVoice.appended("a ", "b"), "a b")
    }
}
