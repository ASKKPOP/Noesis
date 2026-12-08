import Foundation

/// Voice input for the chat (D-APP-14, 2026-12-07): the owner speaks a message; the recording is turned into
/// text by Cohere Transcribe 2.0 through the Brain (`POST /local/transcribe`) and appended to the composer
/// for the owner to read and send. Off unless `AppSettings.voiceInput` is on.
///
/// The pure part lives here (P-VOICE-01, -02, -04): which language is asked for, the WAV the app sends,
/// and the composer's voice phases. The microphone itself is `VoiceRecorder`.
enum ChatVoice {
    /// One recording, by number; a result that names another recording is stale and changes nothing.
    enum Phase: Equatable {
        case idle
        case recording(Int)
        case transcribing(Int)
    }

    enum Event: Equatable {
        /// The microphone button.
        case press
        /// The recorder could not start or stopped with nothing (the microphone refused, no input device).
        case recordingFailed(Int, String)
        /// The Brain's answer for a recording: the text, or why not.
        case transcribed(Int, Result<String, Failure>)
    }

    struct Failure: Error, Equatable {
        let why: String
    }

    enum Effect: Equatable {
        case startRecording(Int)
        case stopAndTranscribe(Int)
    }

    struct State: Equatable {
        var phase: Phase = .idle
        /// The number the next recording gets.
        var next = 1
        /// Why the last recording gave no text; cleared by the next press.
        var note: String?
    }

    struct Outcome: Equatable {
        var state: State
        var effect: Effect?
        /// Text to append to the composer: at most once per recording, only for the current one.
        var append: String?
    }

    /// P-VOICE-04: idle → recording → transcribing → idle; a press while transcribing changes nothing; a
    /// result for the current recording ends its phase and appends its text once when it is a success with
    /// words in it; a result for any other recording, and every failure, appends nothing.
    static func step(_ s: State, _ e: Event) -> Outcome {
        var s = s
        switch (s.phase, e) {
        case (.idle, .press):
            let id = s.next
            s.phase = .recording(id)
            s.next += 1
            s.note = nil
            return Outcome(state: s, effect: .startRecording(id))
        case (.recording(let id), .press):
            s.phase = .transcribing(id)
            return Outcome(state: s, effect: .stopAndTranscribe(id))
        case (.transcribing, .press):
            return Outcome(state: s)
        case (.recording(let id), .recordingFailed(let failed, let why)) where id == failed:
            s.phase = .idle
            s.note = why
            return Outcome(state: s)
        case (.transcribing(let id), .transcribed(let done, let result)) where id == done:
            s.phase = .idle
            switch result {
            case .success(let text):
                let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
                if words.isEmpty {
                    s.note = "Nothing was heard."
                    return Outcome(state: s)
                }
                return Outcome(state: s, append: words)
            case .failure(let f):
                s.note = f.why
                return Outcome(state: s)
            }
        default:
            // A stale result, or one for a phase that cannot take it.
            return Outcome(state: s)
        }
    }

    /// The draft with a transcript added: after a space when the draft has words that do not end in one.
    static func appended(_ draft: String, _ words: String) -> String {
        if draft.isEmpty || draft.last?.isWhitespace == true { return draft + words }
        return draft + " " + words
    }
}

/// The language Cohere Transcribe 2.0 is asked for (P-VOICE-01): the API requires one (ISO 639-1).
enum VoiceLanguage {
    /// The 14 languages of Cohere Transcribe 2.0, as its API names them.
    static let supported: [String] = ["ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"]

    /// The Mac's language when it is one of them, else English.
    static func pick(_ code: String?) -> String {
        guard let code, supported.contains(code) else { return "en" }
        return code
    }

    /// This Mac's language code (`zh`, not `zh-Hans`).
    static var current: String {
        pick(Locale.current.language.languageCode?.identifier)
    }
}

/// The audio the app sends: a RIFF/WAVE file of 16-bit PCM at 16 kHz, one channel (P-VOICE-02).
enum WAV {
    static let sampleRate: UInt32 = 16_000
    static let channels: UInt16 = 1
    static let bitsPerSample: UInt16 = 16
    static let headerSize = 44

    static func encode(samples: [Int16]) -> Data {
        let dataSize = UInt32(samples.count * 2)
        var out = Data(capacity: headerSize + Int(dataSize))
        out.append(contentsOf: Array("RIFF".utf8))
        out.append(le(36 + dataSize))
        out.append(contentsOf: Array("WAVE".utf8))
        out.append(contentsOf: Array("fmt ".utf8))
        out.append(le(UInt32(16)))                    // fmt chunk size
        out.append(le(UInt16(1)))                     // PCM
        out.append(le(channels))
        out.append(le(sampleRate))
        out.append(le(sampleRate * UInt32(channels) * UInt32(bitsPerSample / 8))) // byte rate
        out.append(le(channels * (bitsPerSample / 8))) // block align
        out.append(le(bitsPerSample))
        out.append(contentsOf: Array("data".utf8))
        out.append(le(dataSize))
        for s in samples { out.append(le(UInt16(bitPattern: s))) }
        return out
    }

    private static func le(_ v: UInt32) -> Data { withUnsafeBytes(of: v.littleEndian) { Data($0) } }
    private static func le(_ v: UInt16) -> Data { withUnsafeBytes(of: v.littleEndian) { Data($0) } }
}
