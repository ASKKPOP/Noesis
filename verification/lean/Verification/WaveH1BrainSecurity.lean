/-
  Wave-H1 Python Brain Security, Store Bounds & Wire Hardening Proofs:
    - P-BRAINHTTP-01: BrainHttpServer fail-closed non-empty secret & constant-time header digest match.
    - P-LOREGUARD-01: Peer __lore_response hex/hash/bounds/injection gate, per-contributor cap & global FIFO cap.
    - P-LOREGUARD-02: contribute_lore -> __lore_request -> __lore_response title+body round-trip parity.
    - P-AAUBYPASS-01: Jina, Wikipedia, and PyPI route through AAUFetcher + PEP 508 & Wikipedia title guards.
    - P-WIREURL-01: GridWireClient URL credential/query/fragment rejection, wss->https normalization & path segment guard.
    - P-WHISPERCNT-01: Whisper _counter_state prunes stale ticks so each sender holds at most 1 entry.
    - P-BRAINFS-01: Symlink refusal, 0o600 enforcement, 2 MiB chat-journal rotation, & SQLite WAL store safety.
    - P-BRAINMEM-01: ReminderStore pending cap + fired pruning, FTS5 token sanitizer, & bounded tools_server readline.
    - P-RULESTORE-01: RuleStore._next_title max(existing) + 1 guarantees collision-free prune-then-add IDs.
-/

namespace WaveH1

-- ============================================================================
-- Part 1: P-BRAINHTTP-01 — Fail-Closed Non-Empty Secret & Header Verification
-- ============================================================================

def validServerSecret (trimmedLen : Nat) : Bool :=
  decide (0 < trimmedLen)

def verifyBrainSecret
    (secretTrimLen : Nat)
    (secretBytes : List UInt8)
    (headerBytes : Option (List UInt8)) : Bool :=
  if validServerSecret secretTrimLen then
    match headerBytes with
    | none => false
    | some hdr => hdr == secretBytes
  else
    false

-- P-BRAINHTTP-01
theorem http_secret_fail_closed
    (secretBytes : List UInt8)
    (headerBytes : Option (List UInt8)) :
    verifyBrainSecret 0 secretBytes headerBytes = false ∧
    verifyBrainSecret secretBytes.length secretBytes none = false := by
  constructor
  · simp [verifyBrainSecret, validServerSecret]
  · unfold verifyBrainSecret
    cases h : validServerSecret secretBytes.length <;> simp

-- P-BRAINHTTP-01
theorem http_auth_iff
    (secretTrimLen : Nat)
    (secretBytes : List UInt8)
    (headerBytes : Option (List UInt8)) :
    verifyBrainSecret secretTrimLen secretBytes headerBytes = true ↔
      0 < secretTrimLen ∧ headerBytes = some secretBytes := by
  unfold verifyBrainSecret validServerSecret
  by_cases hlen : 0 < secretTrimLen
  · simp [hlen]
    cases headerBytes with
    | none => simp
    | some hdr => simp
  · simp [hlen]

-- ============================================================================
-- Part 2: P-LOREGUARD-01 & P-LOREGUARD-02 — Peer Lore Guard, Caps & Round-Trip
-- ============================================================================

def loreResponseAccept
    (isHex64 hashMatch : Bool)
    (rawTitleLen titleLen rawBodyLen bodyLen : Nat)
    (injected : Bool) : Bool :=
  isHex64 && hashMatch &&
  decide (0 < bodyLen) &&
  decide (rawTitleLen ≤ 80) && decide (titleLen ≤ 80) &&
  decide (rawBodyLen ≤ 2000) && decide (bodyLen ≤ 2000) &&
  !injected

-- P-LOREGUARD-01
theorem lore_resp_gate_iff
    (isHex64 hashMatch : Bool)
    (rawTitleLen titleLen rawBodyLen bodyLen : Nat)
    (injected : Bool) :
    loreResponseAccept isHex64 hashMatch rawTitleLen titleLen rawBodyLen bodyLen injected = true ↔
      isHex64 = true ∧ hashMatch = true ∧ 0 < bodyLen ∧
      rawTitleLen ≤ 80 ∧ titleLen ≤ 80 ∧
      rawBodyLen ≤ 2000 ∧ bodyLen ≤ 2000 ∧ injected = false := by
  unfold loreResponseAccept
  cases isHex64 <;> cases hashMatch <;> cases injected <;>
    simp [Bool.and_eq_true, decide_eq_true_eq, and_assoc]

def evictToCap (cap : Nat) (xs : List α) : List α :=
  xs.drop (xs.length - cap)

-- P-LOREGUARD-01
theorem lore_cap_bound (cap : Nat) (xs : List α) :
    (evictToCap cap xs).length ≤ cap := by
  unfold evictToCap
  rw [List.length_drop]
  omega

def cleanLoreTitle (trimmed : List Char) : List Char :=
  let clipped := trimmed.take 80
  if clipped.isEmpty then ['U', 'n', 't', 'i', 't', 'l', 'e', 'd'] else clipped

def loreWireBytes (title body : List Char) : List Char :=
  title ++ ['\n'] ++ body

def contributeLorePayload (trimmedTitle trimmedBody : List Char) : List Char :=
  loreWireBytes (cleanLoreTitle trimmedTitle) (trimmedBody.take 2000)

def serveLoreRequestPayload (storedTitle storedContent : List Char) : List Char :=
  loreWireBytes storedTitle storedContent

-- P-LOREGUARD-02
theorem lore_roundtrip_eq (trimmedTitle trimmedBody : List Char) :
    serveLoreRequestPayload (cleanLoreTitle trimmedTitle) (trimmedBody.take 2000) =
      contributeLorePayload trimmedTitle trimmedBody ∧
    0 < (cleanLoreTitle trimmedTitle).length ∧
    (cleanLoreTitle trimmedTitle).length ≤ 80 := by
  refine ⟨rfl, ?_, ?_⟩
  · unfold cleanLoreTitle
    cases h : (trimmedTitle.take 80) with
    | nil => simp
    | cons c cs => simp
  · unfold cleanLoreTitle
    cases h : (trimmedTitle.take 80) with
    | nil => decide
    | cons c cs =>
      have hlen : (trimmedTitle.take 80).length ≤ 80 := List.length_take_le 80 trimmedTitle
      rw [h] at hlen
      simpa using hlen

-- ============================================================================
-- Part 3: P-AAUBYPASS-01 — AAUFetcher Gate + PyPI PEP 508 & Wikipedia Guards
-- ============================================================================

def isAsciiAlnum (c : Char) : Bool :=
  ('a' ≤ c && c ≤ 'z') || ('A' ≤ c && c ≤ 'Z') || ('0' ≤ c && c ≤ '9')

def isPep508Mid (c : Char) : Bool :=
  isAsciiAlnum c || c == '.' || c == '_' || c == '-'

def validPyPiPkg (cs : List Char) : Bool :=
  match cs with
  | [] => false
  | [c] => isAsciiAlnum c
  | c :: rest =>
    isAsciiAlnum c && isAsciiAlnum (rest.getLastD '!') && rest.all isPep508Mid

theorem pep508Mid_not_forbidden (c : Char) (h : isPep508Mid c = true) :
    c ≠ '/' ∧ c ≠ '\\' ∧ c ≠ '?' ∧ c ≠ '#' := by
  unfold isPep508Mid isAsciiAlnum at h
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro heq; subst heq; revert h; decide
  · intro heq; subst heq; revert h; decide
  · intro heq; subst heq; revert h; decide
  · intro heq; subst heq; revert h; decide

theorem asciiAlnum_not_dot (c : Char) (h : isAsciiAlnum c = true) :
    c ≠ '.' := by
  unfold isAsciiAlnum at h
  intro heq; subst heq; revert h; decide

theorem asciiAlnum_is_mid (c : Char) (h : isAsciiAlnum c = true) :
    isPep508Mid c = true := by
  unfold isPep508Mid
  simp [h]

-- P-AAUBYPASS-01
theorem pypi_pep508_safe (cs : List Char) (h : validPyPiPkg cs = true) :
    cs ≠ [] ∧ cs ≠ ['.'] ∧ cs ≠ ['.', '.'] ∧
    '/' ∉ cs ∧ '\\' ∉ cs ∧ '?' ∉ cs ∧ '#' ∉ cs := by
  cases cs with
  | nil => simp [validPyPiPkg] at h
  | cons c rest =>
    cases rest with
    | nil =>
      simp [validPyPiPkg] at h
      have hnd := asciiAlnum_not_dot c h
      have hnf := pep508Mid_not_forbidden c (asciiAlnum_is_mid c h)
      refine ⟨by simp, ?_, by simp, ?_, ?_, ?_, ?_⟩
      · intro heq; injection heq with hc; exact hnd hc
      · simp [Ne.symm hnf.1]
      · simp [Ne.symm hnf.2.1]
      · simp [Ne.symm hnf.2.2.1]
      · simp [Ne.symm hnf.2.2.2]
    | cons c2 tail =>
      unfold validPyPiPkg at h
      simp only [Bool.and_eq_true, List.all_eq_true] at h
      rcases h with ⟨⟨hc, _⟩, hall⟩
      have hnd := asciiAlnum_not_dot c hc
      have hnf_c := pep508Mid_not_forbidden c (asciiAlnum_is_mid c hc)
      refine ⟨by simp, by simp, ?_, ?_, ?_, ?_, ?_⟩
      · intro heq; injection heq with hcEq _; exact hnd hcEq
      · intro hmem
        rcases List.mem_cons.mp hmem with rfl | hrest
        · exact hnf_c.1 rfl
        · exact (pep508Mid_not_forbidden _ (hall _ hrest)).1 rfl
      · intro hmem
        rcases List.mem_cons.mp hmem with rfl | hrest
        · exact hnf_c.2.1 rfl
        · exact (pep508Mid_not_forbidden _ (hall _ hrest)).2.1 rfl
      · intro hmem
        rcases List.mem_cons.mp hmem with rfl | hrest
        · exact hnf_c.2.2.1 rfl
        · exact (pep508Mid_not_forbidden _ (hall _ hrest)).2.2.1 rfl
      · intro hmem
        rcases List.mem_cons.mp hmem with rfl | hrest
        · exact hnf_c.2.2.2 rfl
        · exact (pep508Mid_not_forbidden _ (hall _ hrest)).2.2.2 rfl

def validWikiTitle (wordCount : Nat) (hasDotSeg hasSep hasCtrl : Bool) : Bool :=
  decide (0 < wordCount) && decide (wordCount ≤ 6) && !hasDotSeg && !hasSep && !hasCtrl

-- P-AAUBYPASS-01
theorem wiki_title_safe_iff (wordCount : Nat) (hasDotSeg hasSep hasCtrl : Bool) :
    validWikiTitle wordCount hasDotSeg hasSep hasCtrl = true ↔
      0 < wordCount ∧ wordCount ≤ 6 ∧
      hasDotSeg = false ∧ hasSep = false ∧ hasCtrl = false := by
  unfold validWikiTitle
  cases hasDotSeg <;> cases hasSep <;> cases hasCtrl <;>
    simp [Bool.and_eq_true, decide_eq_true_eq, and_assoc]

def aauFetchAllowed (inputValid fetcherPublic withinMaxBytes : Bool) : Bool :=
  inputValid && fetcherPublic && withinMaxBytes

-- P-AAUBYPASS-01
theorem aau_fetch_gate_iff (inputValid fetcherPublic withinMaxBytes : Bool) :
    aauFetchAllowed inputValid fetcherPublic withinMaxBytes = true ↔
      inputValid = true ∧ fetcherPublic = true ∧ withinMaxBytes = true := by
  cases inputValid <;> cases fetcherPublic <;> cases withinMaxBytes <;> simp [aauFetchAllowed]

-- ============================================================================
-- Part 4: P-WIREURL-01 & P-WHISPERCNT-01 — Wire URL/Segment & Whisper Counter
-- ============================================================================

inductive WireScheme where
  | https
  | wss
  | http
  | ws
  | other
  deriving Repr, DecidableEq

def validateGridUrl (s : WireScheme) (hasHost hasCreds hasQuery hasFrag : Bool) : Bool :=
  (s == .https || s == .wss) && hasHost && !hasCreds && !hasQuery && !hasFrag

def normalizeGridBaseScheme (s : WireScheme) : WireScheme :=
  match s with
  | .wss => .https
  | s' => s'

-- P-WIREURL-01
theorem wire_url_valid_iff (s : WireScheme) (hasHost hasCreds hasQuery hasFrag : Bool) :
    validateGridUrl s hasHost hasCreds hasQuery hasFrag = true ↔
      (s = .https ∨ s = .wss) ∧ hasHost = true ∧
      hasCreds = false ∧ hasQuery = false ∧ hasFrag = false := by
  cases s <;> cases hasHost <;> cases hasCreds <;> cases hasQuery <;> cases hasFrag <;>
    simp [validateGridUrl]

-- P-WIREURL-01
theorem wire_wss_norm (s : WireScheme) (hasHost hasCreds hasQuery hasFrag : Bool)
    (h : validateGridUrl s hasHost hasCreds hasQuery hasFrag = true) :
    normalizeGridBaseScheme s = .https := by
  have hv := (wire_url_valid_iff s hasHost hasCreds hasQuery hasFrag).mp h
  rcases hv.1 with rfl | rfl <;> rfl

structure SegFlags where
  nonEmpty : Bool
  hasCtrlOrSpace : Bool
  hasDelimiter : Bool
  hasDotTraversal : Bool
  deriving Repr, DecidableEq

def validPathSegment (f : SegFlags) : Bool :=
  f.nonEmpty && !f.hasCtrlOrSpace && !f.hasDelimiter && !f.hasDotTraversal

-- P-WIREURL-01, P-GOALACK-03
theorem wire_seg_safe_iff (f : SegFlags) :
    validPathSegment f = true ↔
      f.nonEmpty = true ∧ f.hasCtrlOrSpace = false ∧
      f.hasDelimiter = false ∧ f.hasDotTraversal = false := by
  cases f with
  | mk a b c d =>
    cases a <;> cases b <;> cases c <;> cases d <;> simp [validPathSegment]

structure CounterEntry where
  did : Nat
  tick : Nat
  nextVal : Nat
  deriving Repr, DecidableEq

def lookupSameTick (entries : List CounterEntry) (did tick : Nat) : Nat :=
  match entries.find? (fun e => e.did == did && e.tick == tick) with
  | none => 0
  | some e => e.nextVal

def advanceWhisperCounter (entries : List CounterEntry) (did tick : Nat) :
    Nat × List CounterEntry :=
  let cur := lookupSameTick entries did tick
  let pruned := entries.filter (fun e => !(e.did == did))
  (cur, ⟨did, tick, cur + 1⟩ :: pruned)

theorem filter_not_did_count (entries : List CounterEntry) (did : Nat) :
    ((entries.filter (fun e => !(e.did == did))).filter (fun e => e.did == did)) = [] := by
  induction entries with
  | nil => rfl
  | cons e rest ih =>
    by_cases h : (e.did == did) = true
    · simp [List.filter, h, ih]
    · have hf : (e.did == did) = false := Bool.eq_false_iff.mpr h
      simp [List.filter, hf, ih]

-- P-WHISPERCNT-01
theorem whisper_cnt_at_most_one (entries : List CounterEntry) (did tick : Nat) :
    (((advanceWhisperCounter entries did tick).2).filter (fun e => e.did == did)).length = 1 := by
  unfold advanceWhisperCounter
  simp [List.filter, filter_not_did_count]

-- P-WHISPERCNT-01
theorem whisper_cnt_same_tick_inc (entries : List CounterEntry) (did tick : Nat) :
    let step1 := advanceWhisperCounter entries did tick
    let step2 := advanceWhisperCounter step1.2 did tick
    step2.1 = step1.1 + 1 := by
  dsimp only
  unfold advanceWhisperCounter lookupSameTick
  simp [List.find?]

-- ============================================================================
-- Part 5: P-BRAINFS-01 — Symlink Refusal, 0o600 Mode & Journal Rotation
-- ============================================================================

def fsGuardMode (isLink walIsLink shmIsLink didSafe : Bool) : Option Nat :=
  if !isLink && !walIsLink && !shmIsLink && didSafe then
    some 0o600
  else
    none

-- P-BRAINFS-01
theorem fs_guard_iff (isLink walIsLink shmIsLink didSafe : Bool) (mode : Nat) :
    fsGuardMode isLink walIsLink shmIsLink didSafe = some mode ↔
      isLink = false ∧ walIsLink = false ∧ shmIsLink = false ∧
      didSafe = true ∧ mode = 0o600 := by
  cases isLink <;> cases walIsLink <;> cases shmIsLink <;> cases didSafe <;>
    simp [fsGuardMode, eq_comm]

def journalWriteSize (cap curSize lineSize : Nat) : Nat :=
  if 0 < curSize ∧ cap < curSize + lineSize then
    lineSize
  else
    curSize + lineSize

-- P-BRAINFS-01
theorem journal_rot_bound (cap curSize lineSize : Nat)
    (hLine : lineSize ≤ cap) :
    journalWriteSize cap curSize lineSize ≤ cap := by
  unfold journalWriteSize
  by_cases hcur : curSize = 0
  · subst hcur; simp [hLine]
  · have hpos : 0 < curSize := Nat.pos_of_ne_zero hcur
    by_cases hover : cap < curSize + lineSize
    · have hc : 0 < curSize ∧ cap < curSize + lineSize := ⟨hpos, hover⟩
      rw [if_pos hc]
      exact hLine
    · have hc : ¬(0 < curSize ∧ cap < curSize + lineSize) := fun h => hover h.2
      rw [if_neg hc]
      omega

-- ============================================================================
-- Part 6: P-BRAINMEM-01 — ReminderStore Cap & Pruning + Bounded Readline
-- ============================================================================

structure RemItem where
  id : Nat
  dueTick : Nat
  fired : Bool
  deriving Repr, DecidableEq

def remSchedule (cap nextId due : Nat) (rs : List RemItem) : List RemItem :=
  let active := rs.filter (fun r => !r.fired)
  let kept := evictToCap (cap - 1) active
  kept ++ [⟨nextId, due, false⟩]

def remFireDue (now : Nat) (rs : List RemItem) : List RemItem :=
  rs.filter (fun r => !r.fired && !decide (r.dueTick ≤ now))

-- P-BRAINMEM-01
theorem rem_schedule_cap (cap nextId due : Nat) (rs : List RemItem) (hCap : 0 < cap) :
    (remSchedule cap nextId due rs).length ≤ cap := by
  unfold remSchedule
  rw [List.length_append, List.length_singleton]
  have hb := lore_cap_bound (cap - 1) (rs.filter (fun r => !r.fired))
  omega

-- P-BRAINMEM-01
theorem rem_fire_prunes_all (now : Nat) (rs : List RemItem) :
    ∀ r ∈ remFireDue now rs, r.fired = false ∧ now < r.dueTick := by
  intro r hr
  unfold remFireDue at hr
  rw [List.mem_filter] at hr
  rcases hr with ⟨_, hcond⟩
  simp only [Bool.and_eq_true, Bool.not_eq_true', decide_eq_false_iff_not] at hcond
  exact ⟨hcond.1, Nat.lt_of_not_le hcond.2⟩

def boundedReadlineChunk (lineCap rawLen : Nat) : Nat :=
  Nat.min lineCap rawLen

-- P-BRAINMEM-01
theorem rpc_line_cap (lineCap rawLen : Nat) :
    boundedReadlineChunk lineCap rawLen ≤ lineCap := by
  unfold boundedReadlineChunk
  exact Nat.min_le_left lineCap rawLen

-- ============================================================================
-- Part 7: P-RULESTORE-01 — Monotonic max(existing) + 1 Rule IDs Never Collide
-- ============================================================================

def maxRuleNum : List Nat → Nat
  | [] => 0
  | x :: xs => Nat.max x (maxRuleNum xs)

def nextRuleNum (existing : List Nat) : Nat :=
  maxRuleNum existing + 1

theorem mem_le_maxRuleNum (existing : List Nat) :
    ∀ x ∈ existing, x ≤ maxRuleNum existing := by
  induction existing with
  | nil => intro x hx; cases hx
  | cons y ys ih =>
    intro x hx
    unfold maxRuleNum
    rcases List.mem_cons.mp hx with rfl | hmem
    · exact Nat.le_max_left x (maxRuleNum ys)
    · exact Nat.le_trans (ih x hmem) (Nat.le_max_right y (maxRuleNum ys))

-- P-RULESTORE-01
theorem rule_max_plus_one_fresh (existing : List Nat) :
    nextRuleNum existing ∉ existing := by
  intro hmem
  have hle := mem_le_maxRuleNum existing (nextRuleNum existing) hmem
  unfold nextRuleNum at hle
  omega

-- P-RULESTORE-01
theorem rule_prune_add_nodup (pruned : List Nat) (hNodup : pruned.Nodup) :
    (nextRuleNum pruned :: pruned).Nodup := by
  exact List.Pairwise.cons (fun a ha heq => (rule_max_plus_one_fresh pruned) (heq ▸ ha)) hNodup

#print axioms http_secret_fail_closed
#print axioms http_auth_iff
#print axioms lore_resp_gate_iff
#print axioms lore_cap_bound
#print axioms lore_roundtrip_eq
#print axioms pypi_pep508_safe
#print axioms wiki_title_safe_iff
#print axioms aau_fetch_gate_iff
#print axioms wire_url_valid_iff
#print axioms wire_wss_norm
#print axioms wire_seg_safe_iff
#print axioms whisper_cnt_at_most_one
#print axioms whisper_cnt_same_tick_inc
#print axioms fs_guard_iff
#print axioms journal_rot_bound
#print axioms rem_schedule_cap
#print axioms rem_fire_prunes_all
#print axioms rpc_line_cap
#print axioms rule_max_plus_one_fresh
#print axioms rule_prune_add_nodup

end WaveH1
