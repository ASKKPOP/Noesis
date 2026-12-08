/-
Voice input in the chat (D-APP-14, 2026-12-07). Models apps/nous-mac/Sources/NousMac/ChatVoice.swift
(`VoiceLanguage.pick`, `WAV.encode`, `ChatVoice.step`) and brain-rs/server/src/transcribe.rs (the answer the
Brain gives for Cohere's reply).
P-VOICE-01: the language asked for is always one Cohere Transcribe 2.0 knows.
P-VOICE-02: the WAV's sizes follow from the sample count, and reading it back gives the samples.
P-VOICE-03: a 2xx reply with a text is the text; everything else is a refusal that never holds the key.
P-VOICE-04: a transcript is appended at most once per recording, only for the current one while it is
being transcribed, never from a failure or a stale result; a press while transcribing changes nothing.
Nothing is bounded.
-/
namespace ChatVoice

-- ── P-VOICE-01 ─────────────────────────────────────────────────────────────────

/-- The 14 languages of Cohere Transcribe 2.0. -/
def supported : List String := ["ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"]

/-- VoiceLanguage.pick: the Mac's language when supported, else English. -/
def pick (code : Option String) : String :=
  match code with
  | some c => if c ∈ supported then c else "en"
  | none => "en"

theorem pick_supported (code : Option String) : pick code ∈ supported := by
  unfold pick
  cases code with
  | none => decide
  | some c =>
    by_cases h : c ∈ supported
    · simp [h]
    · simp [h]; decide

theorem pick_keeps_supported (c : String) (h : c ∈ supported) : pick (some c) = c := by
  simp [pick, h]

theorem pick_other_is_english (c : String) (h : c ∉ supported) : pick (some c) = "en" := by
  simp [pick, h]

-- ── P-VOICE-02 ─────────────────────────────────────────────────────────────────

/-- The fields of the 44-byte header the app writes for `n` 16-bit samples, and the samples. -/
structure Wav where
  riffSize : Nat
  formatTag : Nat
  channels : Nat
  sampleRate : Nat
  bitsPerSample : Nat
  dataSize : Nat
  samples : List Int

/-- WAV.encode. -/
def encode (samples : List Int) : Wav :=
  { riffSize := 36 + 2 * samples.length, formatTag := 1, channels := 1, sampleRate := 16000,
    bitsPerSample := 16, dataSize := 2 * samples.length, samples := samples }

/-- The Brain's reader (`check_wav`): PCM, mono, 16 kHz, 16-bit and a data chunk whose bytes match. -/
def accepted (w : Wav) : Bool :=
  w.formatTag == 1 && w.channels == 1 && w.sampleRate == 16000 && w.bitsPerSample == 16
    && w.dataSize == 2 * w.samples.length

theorem encode_sizes (s : List Int) :
    (encode s).dataSize = 2 * s.length ∧ (encode s).riffSize = 36 + (encode s).dataSize := ⟨rfl, rfl⟩

theorem decode_encode (s : List Int) : (encode s).samples = s := rfl

/-- Every file the app writes is one the Brain takes. -/
theorem encode_accepted (s : List Int) : accepted (encode s) = true := by
  simp [accepted, encode]

/-- A file with another rate, channel count, width or format tag is refused. -/
theorem other_refused (w : Wav)
    (h : w.formatTag ≠ 1 ∨ w.channels ≠ 1 ∨ w.sampleRate ≠ 16000 ∨ w.bitsPerSample ≠ 16) :
    accepted w = false := by
  unfold accepted
  rcases h with h | h | h | h <;> simp [h]

-- ── P-VOICE-03 ─────────────────────────────────────────────────────────────────

/-- What Cohere answered, as the Brain reads it: the status and, when the body is a JSON object with a
    string `text`, that text; `reason` is what the Brain says about any other body. -/
structure Reply where
  status : Nat
  text : Option String
  reason : String

inductive Answer where
  | text (t : String)
  | failed (why : String)
  deriving DecidableEq

/-- transcribe.rs: the answer of `POST /local/transcribe` from Cohere's reply. The key is not an input. -/
def answer (r : Reply) : Answer :=
  if 200 ≤ r.status ∧ r.status < 300 then
    match r.text with
    | some t => .text t
    | none => .failed s!"Cohere could not transcribe: {r.status} {r.reason}"
  else .failed s!"Cohere could not transcribe: {r.status} {r.reason}"

theorem answer_text_iff (r : Reply) (t : String) :
    answer r = .text t ↔ (200 ≤ r.status ∧ r.status < 300) ∧ r.text = some t := by
  unfold answer
  constructor
  · intro h
    by_cases hs : 200 ≤ r.status ∧ r.status < 300
    · simp only [hs, and_self, if_true] at h
      cases ht : r.text with
      | none => rw [ht] at h; simp at h
      | some u => rw [ht] at h; simp only [Answer.text.injEq] at h; subst h; exact ⟨hs, rfl⟩
    · simp [hs] at h
  · rintro ⟨hs, ht⟩
    simp [hs, ht]

/-- A refusal is built from the status and the reason only: the answer is a function of the reply, and the
    reply carries no key, so no answer does (`answer_no_key` is this signature). -/
theorem answer_cases (r : Reply) :
    (∃ t, answer r = .text t) ∨ answer r = .failed s!"Cohere could not transcribe: {r.status} {r.reason}" := by
  unfold answer
  by_cases hs : 200 ≤ r.status ∧ r.status < 300
  · cases ht : r.text with
    | none => right; simp [hs]
    | some t => left; exact ⟨t, by simp [hs]⟩
  · right; simp [hs]

-- ── P-VOICE-04 ─────────────────────────────────────────────────────────────────

inductive Phase where
  | idle
  | recording (id : Nat)
  | transcribing (id : Nat)
  deriving DecidableEq

inductive Event where
  | press
  | recordingFailed (id : Nat)
  /-- The Brain's answer for a recording: `some words` with words in them, `none` for nothing or a refusal. -/
  | transcribed (id : Nat) (words : Option String)
  deriving DecidableEq

structure State where
  phase : Phase
  next : Nat
  deriving DecidableEq

inductive Effect where
  | startRecording (id : Nat)
  | stopAndTranscribe (id : Nat)
  deriving DecidableEq

structure Outcome where
  state : State
  effect : Option Effect
  append : Option String
  deriving DecidableEq

/-- ChatVoice.step. -/
def step (s : State) (e : Event) : Outcome :=
  match s.phase, e with
  | .idle, .press => ⟨⟨.recording s.next, s.next + 1⟩, some (.startRecording s.next), none⟩
  | .recording id, .press => ⟨⟨.transcribing id, s.next⟩, some (.stopAndTranscribe id), none⟩
  | .transcribing _, .press => ⟨s, none, none⟩
  | .recording id, .recordingFailed f =>
      if id = f then ⟨⟨.idle, s.next⟩, none, none⟩ else ⟨s, none, none⟩
  | .transcribing id, .transcribed d words =>
      if id = d then ⟨⟨.idle, s.next⟩, none, words⟩ else ⟨s, none, none⟩
  | _, _ => ⟨s, none, none⟩

/-- A transcript is appended only for the recording being transcribed, from its own successful answer. -/
theorem append_only_current (s : State) (e : Event) (w : String) (h : (step s e).append = some w) :
    ∃ id, s.phase = .transcribing id ∧ e = .transcribed id (some w) := by
  unfold step at h
  cases hp : s.phase with
  | idle => cases he : e <;> simp [hp, he] at h
  | recording id =>
    cases he : e with
    | recordingFailed f => simp only [hp, he] at h; split at h <;> simp at h
    | press => simp [hp, he] at h
    | transcribed _ _ => simp [hp, he] at h
  | transcribing id =>
    cases he : e with
    | transcribed d words =>
      simp only [hp, he] at h
      by_cases hid : id = d
      · simp only [hid, if_true] at h
        exact ⟨d, by simp [hp, hid], by simp [he, h]⟩
      · simp [hid] at h
    | press => simp [hp, he] at h
    | recordingFailed _ => simp [hp, he] at h

/-- A failure (no words) appends nothing. -/
theorem failure_no_append (s : State) (id : Nat) : (step s (.transcribed id none)).append = none := by
  unfold step
  cases hp : s.phase with
  | idle => rfl
  | recording _ => rfl
  | transcribing i => by_cases h : i = id <;> simp [h]

/-- A result for another recording changes nothing. -/
theorem stale_unchanged (s : State) (id d : Nat) (words : Option String) (hs : s.phase = .transcribing id)
    (hd : id ≠ d) : step s (.transcribed d words) = ⟨s, none, none⟩ := by
  unfold step; simp [hs, hd]

/-- A press while transcribing changes nothing. -/
theorem press_transcribing_noop (s : State) (id : Nat) (hs : s.phase = .transcribing id) :
    step s .press = ⟨s, none, none⟩ := by
  unfold step; simp [hs]

/-- After a transcript is appended the phase is idle, so the same recording cannot append again: the next
    append needs a new press, which gives a new number. -/
theorem append_ends_phase (s : State) (e : Event) (w : String) (h : (step s e).append = some w) :
    (step s e).state.phase = .idle := by
  obtain ⟨id, hp, he⟩ := append_only_current s e w h
  unfold step; simp [hp, he]

/-- Every recording number is given out once: a press from idle takes `next` and moves it on. -/
theorem press_idle_fresh (s : State) (hs : s.phase = .idle) :
    (step s .press).state.phase = .recording s.next ∧ (step s .press).state.next = s.next + 1 := by
  unfold step; simp [hs]

#print axioms pick_supported
#print axioms pick_keeps_supported
#print axioms encode_accepted
#print axioms other_refused
#print axioms answer_text_iff
#print axioms answer_cases
#print axioms append_only_current
#print axioms failure_no_append
#print axioms stale_unchanged
#print axioms press_transcribing_noop
#print axioms append_ends_phase
#print axioms press_idle_fresh

end ChatVoice
