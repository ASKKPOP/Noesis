# Chat voice input — design (2026-12-07)

**Goal (operator):** "chat voice support by https://huggingface.co/CohereLabs/cohere-transcribe-2.0" and, the same
minute, "It's optional, by setting." The owner speaks a chat message in the Nous Mac app instead of typing it. The
speech is turned into text by **Cohere Transcribe 2.0**, put into the composer for the owner to read, and sent as any
typed message. Off by default; one switch in Settings turns it on.

**Smallest change that meets it:** a microphone button in the chat composer (shown only while the switch is on), a
recorder that makes a 16 kHz mono WAV, one new Brain route that sends the WAV to Cohere's hosted transcription API with
the owner's own Cohere key and answers the text, and a Settings section with the switch and the key.

## Decision: D-APP-14 (wiki/1-design/decisions.md)

- **Optional.** `voiceInput` in the app's settings, default off. Nothing of this shows while it is off; the chat is as
  before.
- **The owner's own Cohere key**, kept in this Mac's Keychain (`com.noesiis.nous.cohere`, like the Anthropic key), never
  in a file, never to the Grid. The app sends it to the Brain with each recording (`X-Cohere-Key`, on 127.0.0.1); the
  Brain keeps nothing of it. Cohere bills the owner's account (free tier with rate limits today).
- **The audio goes to Cohere's API, through the Brain.** The Brain is the one place the Nous's outside HTTPS calls are
  made (D-PQC-01: rustls + aws-lc-rs preferring X25519MLKEM768, `brain-rs/server/src/tls.rs`), so the recording leaves
  the Mac over the same hybrid post-quantum TLS as a Claude call. The app itself opens no new outside connection.
- **The Nous's model choice is not involved.** Transcription is the owner's input device, not the Nous's mind, so the
  "What your Nous thinks with" setting (local AI or Claude) does not apply. The two cases of D-MODEL (local or Claude)
  for *this* model are: hosted Cohere API (built here) and the open weights on the Mac (not built: Cohere Transcribe 2.0
  is 2B parameters in BF16, served through `transformers` from git main on Python 3.11, or vLLM; the Nano model (450M)
  is the one meant for laptops. A local runner would be one more Python MCP server run by the app's uv, and the same
  route would call it instead of Cohere. Left as a follow-up until the owner asks.)
- **Language.** Cohere's API requires an ISO 639-1 language. The app sends the Mac's language when it is one of the 14
  Cohere Transcribe 2.0 knows (ar de el en es fr it ja ko nl pl pt vi zh), else `en`.
- **The transcript is a draft.** It is appended to the composer, never sent by itself. The owner reads it and presses
  Send.

## Contract

### App → Brain: `POST /local/transcribe?language=<xx>`

- Headers: `X-Brain-Secret` (as every route), `X-Cohere-Key: <key>`; `Content-Type: audio/wav`.
- Body: a RIFF/WAVE file, PCM (format tag 1), 1 channel, 16 000 Hz, 16 bits per sample, with a `data` chunk. Other
  chunks (`LIST`, …) may be present and are skipped. At most **25 MiB** (`TRANSCRIBE_MAX`; Cohere's file limit).
- Answers, in the order the checks run:
  - any method but POST → 405, `Allow: POST`;
  - wrong or missing secret → 401 `401: Unauthorized`;
  - body over 25 MiB → 413, the same text as `/local/chat`'s;
  - no `X-Cohere-Key` or blank → 400 `cohere key is required`;
  - no `language` → 400 `language is required`; not one of the 14 → 400 `unsupported language: <xx>`;
  - body not such a WAV → 400 `body must be a 16 kHz mono 16-bit PCM WAV`; a `data` chunk of 0 bytes → 400 `no audio`;
  - Cohere answered 2xx with a JSON object holding a string `text` → 200 `{"text": "<as Cohere gave it>"}`;
  - Cohere answered anything else → 503 `{"error": "Cohere could not transcribe: <status> <reason>"}` where `<reason>`
    is the body's `message` string when the body is a JSON object with one, else the first 200 characters of the body;
  - Cohere could not be reached (connect, TLS, timeout) → 503 `{"error": "Cohere could not be reached: <why>"}`.
  - No answer, and no log line, ever contains the key.

### Brain → Cohere

`POST {COHERE_BASE_URL}/v2/audio/transcriptions` (`COHERE_BASE_URL` from the environment, stripped, default
`https://api.cohere.com`; a test points it at a scripted server), `Authorization: Bearer <key>`,
`Accept: application/json`, `Content-Type: multipart/form-data; boundary=<random>`, parts in this order, each exactly once:
`model` = `cohere-transcribe-2.0`, `language` = `<xx>`, `file` (filename `audio.wav`, `Content-Type: audio/wav`, the
request body byte for byte). Connect timeout 10 s, read timeout 120 s, no redirects, through `tls::client_builder()`.

Reference: https://docs.cohere.com/reference/create-audio-transcription (fields `model`, `language`, `file`;
answer `{"text": ...}`).

## App

- `AppSettings.voiceInput` (Bool, default false; older settings files decode to false).
- Settings → new section **Chat** (`bubble.left.and.bubble.right`): row `voiceInput` (switch) and row `cohereKey`
  (the same Keychain control as the Anthropic key, generalised: `KeychainKeyControl`).
- `CohereKey` (read / save / forget) beside `AnthropicKey` in `BrainChoice.swift`.
- `VoiceLanguage.pick(_ code: String?) -> String`: the code when supported, else `en`.
- `WAV.encode(samples: [Int16]) -> Data`: 44-byte header + little-endian samples (16 kHz, mono, 16-bit).
- `ChatVoice` (pure reducer, `ChatVoice.swift`): phase `idle | recording(id) | transcribing(id)`; events `press`,
  `recordingFailed(id, why)`, `transcribed(id, Result<String, String>)`; outcome = new state, an effect
  (`startRecording(id)`, `stopAndTranscribe(id)`, none) and `append: String?`. Rules: press in idle starts recording
  `id = next`; press while recording stops it and transcribes; press while transcribing does nothing; a result for
  the current id ends the phase and, when it is a success with non-blank text, appends once; any result for another
  id, and any failure, appends nothing; a failure sets `note`.
- `VoiceRecorder` (`AVAudioEngine` tap → `AVAudioConverter` to 16 kHz mono Int16 → `WAV.encode`), stops itself after
  300 s. Asks for microphone access (`AVCaptureDevice.requestAccess(for: .audio)`); `NSMicrophoneUsageDescription`
  in `Info.plist`.
- `BrainAPI.transcribe(wav:language:key:) async throws -> String`: 120 s; 400 → its text, 503 → the `error`, 404 →
  "This Brain is too old for voice".
- `ChatPane` composer: the mic button left of Send while `voiceInput` is on; disabled with a help text when no Cohere
  key is saved; recording shows a red stop symbol and "Listening…", transcribing a small spinner; the note shows under
  the composer and clears on the next press.

## Verification (Triple Verification Rule)

| ID | Class | Property | TLA+ | Lean | PBT |
|----|-------|----------|------|------|-----|
| P-VOICE-01 | B | The language sent to Cohere is always one of its 14 codes: the Mac's language when supported, else `en`. | N/A (V-9.2) pure | `Verification/ChatVoice.lean` `pick_supported`, `pick_keeps_supported` | `ChatVoiceTests.swift` |
| P-VOICE-02 | B | The app's WAV is RIFF/WAVE, PCM, mono, 16 kHz, 16-bit, `RIFF` size = 36 + data, data = 2 × samples; the Brain's reader accepts exactly such files (extra chunks skipped) and refuses every other with the 400 text, never reading past the body. | N/A (V-9.2) pure | `ChatVoice.lean` `encode_sizes`, `decode_encode` | Swift: `ChatVoiceTests` (writer); Rust: `server/tests/transcribe_properties.rs` (reader, mutations) |
| P-VOICE-03 | B | The Brain's request to Cohere carries the bearer key, `model`, `language` and the audio each exactly once and the audio byte for byte; a 2xx JSON `text` is answered 200 `{text}`, every other answer or failure 503 with a reason; the key appears in no answer. The route refuses as the contract lists. | N/A (V-9.2) pure per request | `ChatVoice.lean` `answer_cases`, `answer_no_key` | Rust: `transcribe_properties.rs` with a scripted server |
| P-VOICE-04 | A | The composer's voice phases cycle idle → recording → transcribing → idle; the draft gains one transcript per recording at most, only for the latest recording, never from a failure or a stale result; a press while transcribing changes nothing. | `verification/tla/ChatVoice.tla` | `ChatVoice.lean` `append_only_current`, `failure_no_append`, `stale_unchanged`, `press_transcribing_noop` | Swift: `ChatVoiceTests` generated event sequences (stateful) |

Mutation for each leg: break the rule once on purpose (e.g. append on a stale id; accept 44 100 Hz; let the stale
transcript through in the TLA+ model), see the leg fail, revert.

## Not in this change

- Local open-weights transcription (see D-APP-14).
- Text to speech (the Nous speaking back).
- Changing the Portal's help text (`content.json`) to mention voice.
