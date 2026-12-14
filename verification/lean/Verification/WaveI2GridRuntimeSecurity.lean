/-
  Wave-I2 Grid Runtime, Dialogue, Library & Group Security — Lean 4 Proofs.

  Properties verified:
    - P-RUNNER-WHISPER-01: NousRunner whisper_send enforces object envelope, sender ownership (from_did = nousDid),
                           and size bounds, pins from_did & tick, and breaks (never returns) so batch siblings run.
    - P-DIALOGUE-BOUND-01: DialogueAggregator filters whisperObs strictly to the active sliding window
                           [ceiling - W + 1, ceiling] and bounds caches via FIFO eviction.
    - P-LIB-PAY-01:        POST /api/v1/library/curators/pay requires legislative disbursement auth and emits
                           zero orphaned irs.disbursement_authorized events on 402/403 while conserving total wei.
    - P-LIB-BOUND-01:      LibraryStore / routes enforce pre-hash title/body bounds (exact stored-to-hashed equality),
                           forbid phantom (404) & self-citations (409), and forbid missing/self-linked curations.
    - P-GROUPMEM-01:       NousRunner self-leave accepts voluntary reason only, and GroupStore enforces grid-scoped
                           active group ownership, suppresses duplicate active-member join audits, and requires active
                           membership on leave (preserving activeCount + leaveAudits = joinAudits).
-/

namespace WaveI2

-- ============================================================================
-- 1. NousRunner whisper_send Ownership, Bounds & Batch Continuation (P-RUNNER-WHISPER-01)
-- ============================================================================

def validateWhisperEnvelope (runnerDid : Nat) (isObj : Bool) (fromDid ctLen nonceLen ephLen : Nat) : Bool :=
  isObj &&
  decide (fromDid = runnerDid) &&
  decide (1 ≤ ctLen) &&
  decide (ctLen ≤ 65536) &&
  decide (nonceLen ≤ 256) &&
  decide (ephLen ≤ 256)

/-- P-RUNNER-WHISPER-01: whisper_send passes envelope pre-validation iff it is a non-null object owned by runnerDid within size bounds. -/
theorem whisp_gate_iff (runnerDid : Nat) (isObj : Bool) (fromDid ctLen nonceLen ephLen : Nat) :
    (validateWhisperEnvelope runnerDid isObj fromDid ctLen nonceLen ephLen = true) ↔
      (isObj = true ∧ fromDid = runnerDid ∧ 1 ≤ ctLen ∧ ctLen ≤ 65536 ∧ nonceLen ≤ 256 ∧ ephLen ≤ 256) := by
  unfold validateWhisperEnvelope
  cases isObj <;> simp [Bool.and_eq_true, and_assoc]

structure RoutedWhisper where
  fromDid : Nat
  tick : Nat
  deriving Repr, DecidableEq

inductive BatchAct where
  | whisperSend (isObj : Bool) (fromDid envTick ctLen nonceLen ephLen : Nat) (routerOk : Bool)
  | otherValid
  deriving Repr, DecidableEq

def isOtherValid : BatchAct → Bool
  | .otherValid => true
  | .whisperSend .. => false

def execActionBatch (runnerDid tick : Nat) : List BatchAct → List RoutedWhisper × Nat
  | [] => ([], 0)
  | act :: rest =>
    let (tailW, tailOther) := execActionBatch runnerDid tick rest
    match act with
    | .otherValid => (tailW, tailOther + 1)
    | .whisperSend isObj fromDid _ ctLen nonceLen ephLen routerOk =>
      if validateWhisperEnvelope runnerDid isObj fromDid ctLen nonceLen ephLen && routerOk then
        ({ fromDid := runnerDid, tick := tick } :: tailW, tailOther)
      else
        -- `break` (never `return`): rejected or rate-limited/tombstoned whisper never aborts `rest`
        (tailW, tailOther)

/-- P-RUNNER-WHISPER-01: Every routed whisper has from_did pinned to runnerDid and tick pinned to the runner's world tick. -/
theorem whisp_pin_owner (runnerDid tick : Nat) (acts : List BatchAct) :
    ∀ w ∈ (execActionBatch runnerDid tick acts).1, w.fromDid = runnerDid ∧ w.tick = tick := by
  induction acts with
  | nil =>
    intro w hw
    simp [execActionBatch] at hw
  | cons a rest ih =>
    intro w hw
    cases a with
    | otherValid =>
      simp [execActionBatch] at hw
      exact ih w hw
    | whisperSend isObj fromDid envTick ctLen nonceLen ephLen routerOk =>
      simp only [execActionBatch] at hw
      split at hw
      · simp only [List.mem_cons] at hw
        cases hw with
        | inl hEq => subst hEq; exact ⟨rfl, rfl⟩
        | inr hMem => exact ih w hMem
      · exact ih w hw

/-- P-RUNNER-WHISPER-01: Malformed, spoofed, oversized, or dropped whispers never abort subsequent valid actions in the batch. -/
theorem whisp_batch_cont (runnerDid tick : Nat) (acts : List BatchAct) :
    (execActionBatch runnerDid tick acts).2 = (acts.filter isOtherValid).length := by
  induction acts with
  | nil => rfl
  | cons a rest ih =>
    cases a with
    | otherValid =>
      simp [execActionBatch, isOtherValid, ih]
    | whisperSend isObj fromDid envTick ctLen nonceLen ephLen routerOk =>
      simp only [execActionBatch, isOtherValid, List.filter]
      split <;> exact ih

-- ============================================================================
-- 2. DialogueAggregator Sliding-Window Whisper Filter & Cache Caps (P-DIALOGUE-BOUND-01)
-- ============================================================================

def inSlidingWindow (ceiling windowTicks t : Nat) : Bool :=
  decide (ceiling + 1 ≤ t + windowTicks) && decide (t ≤ ceiling)

def filterActiveWhispers (ceiling windowTicks : Nat) (obs : List Nat) : List Nat :=
  obs.filter (inSlidingWindow ceiling windowTicks)

/-- P-DIALOGUE-BOUND-01: Every whisper tick retained in drainPending lies strictly within [ceiling - windowTicks + 1, ceiling]. -/
theorem dlg_no_ancient (ceiling w : Nat) (obs : List Nat) :
    ∀ t ∈ filterActiveWhispers ceiling w obs, ceiling + 1 ≤ t + w ∧ t ≤ ceiling := by
  intro t ht
  simp [filterActiveWhispers, inSlidingWindow] at ht
  exact ht.2

/-- P-DIALOGUE-BOUND-01: Any ancient whisper strictly older than the active sliding window is excluded from minExchanges counting. -/
theorem dlg_ancient_drop (ceiling w t : Nat) (obs : List Nat) (hOld : t + w < ceiling + 1) :
    t ∉ filterActiveWhispers ceiling w obs := by
  intro hMem
  have hIn := (dlg_no_ancient ceiling w obs t hMem).1
  omega

def capFifo (cap : Nat) (xs : List α) : List α :=
  xs.drop (xs.length - cap)

/-- P-DIALOGUE-BOUND-01: FIFO eviction caps whisperBuffers, buffers, delivered maps, and per-DID delivered sets at cap. -/
theorem dlg_fifo_cap (cap : Nat) (xs : List α) :
    (capFifo cap xs).length ≤ cap := by
  unfold capFifo
  rw [List.length_drop]
  omega

-- ============================================================================
-- 3. Library Curators Pay Legislative Auth & Zero-Orphan Audit Parity (P-LIB-PAY-01)
-- ============================================================================

inductive DisburseAuth where
  | missing
  | courtOnly
  | legislation (refHash : Nat)
  deriving Repr, DecidableEq

structure PayOutcome where
  status : Nat
  treasury : Nat
  paid : Nat
  authEvents : Nat
  execEvents : Nat
  legRefHash : Option Nat
  deriving Repr, DecidableEq

def txCuratorsPay (auth : DisburseAuth) (treasury rate numCurators : Nat) : PayOutcome :=
  match auth with
  | .missing => { status := 403, treasury := treasury, paid := 0, authEvents := 0, execEvents := 0, legRefHash := none }
  | .courtOnly => { status := 403, treasury := treasury, paid := 0, authEvents := 0, execEvents := 0, legRefHash := none }
  | .legislation refHash =>
    if decide (rate = 0) || decide (numCurators = 0) then
      { status := 400, treasury := treasury, paid := 0, authEvents := 0, execEvents := 0, legRefHash := none }
    else if decide (treasury < rate * numCurators) then
      { status := 402, treasury := treasury, paid := 0, authEvents := 0, execEvents := 0, legRefHash := none }
    else
      { status := 200
        treasury := treasury - rate * numCurators
        paid := numCurators
        authEvents := numCurators
        execEvents := numCurators
        legRefHash := some refHash }

/-- P-LIB-PAY-01: Missing or court-conviction-only sessions are rejected with 403, moving 0 wei and emitting 0 audit events. -/
theorem pay_leg_auth_only (auth : DisburseAuth) (treasury rate n : Nat)
    (hNoLeg : ∀ r, auth ≠ .legislation r) :
    let out := txCuratorsPay auth treasury rate n
    out.status = 403 ∧ out.paid = 0 ∧ out.authEvents = 0 ∧ out.execEvents = 0 ∧ out.treasury = treasury := by
  cases auth with
  | missing => simp [txCuratorsPay]
  | courtOnly => simp [txCuratorsPay]
  | legislation r => exact absurd rfl (hNoLeg r)

/-- P-LIB-PAY-01: Across all outcomes (200, 400, 402, 403), authorized == executed == paid (zero orphaned authorized events on 402) and wei is conserved. -/
theorem pay_audit_parity (auth : DisburseAuth) (treasury rate n : Nat) :
    let out := txCuratorsPay auth treasury rate n
    out.authEvents = out.execEvents ∧
    out.execEvents = out.paid ∧
    out.treasury + out.paid * rate = treasury ∧
    (out.status = 200 → ∃ r, auth = .legislation r ∧ out.legRefHash = some r) := by
  cases auth with
  | missing => simp [txCuratorsPay]
  | courtOnly => simp [txCuratorsPay]
  | legislation r =>
    unfold txCuratorsPay
    by_cases hZero : rate = 0 ∨ n = 0
    · cases hZero with
      | inl hr => simp [hr]
      | inr hn => simp [hn]
    · have hr : ¬(rate = 0) := fun h => hZero (Or.inl h)
      have hn : ¬(n = 0) := fun h => hZero (Or.inr h)
      by_cases hShort : treasury < rate * n
      · simp [hr, hn, hShort]
      · simp [hr, hn, hShort, Nat.mul_comm n rate]
        omega

-- ============================================================================
-- 4. Library Contribute, Cite & Curate Bounds and Integrity (P-LIB-BOUND-01)
-- ============================================================================

def validateContribute (titleTrimLen titleLen bodyTrimLen bodyLen : Nat) : Option (Nat × Nat) :=
  if decide (1 ≤ titleTrimLen) && decide (titleLen ≤ 255) &&
     decide (1 ≤ bodyTrimLen) && decide (bodyLen ≤ 65536) then
    some (titleLen, bodyLen)
  else
    none

/-- P-LIB-BOUND-01: Contribute accepts iff title in 1..255 and body in 1..65536 before hashing, so stored title length equals hashed title length. -/
theorem lib_contrib_exact (tTrim tLen bTrim bLen : Nat) :
    (validateContribute tTrim tLen bTrim bLen = some (tLen, bLen) ↔
      (1 ≤ tTrim ∧ tLen ≤ 255 ∧ 1 ≤ bTrim ∧ bLen ≤ 65536)) ∧
    (∀ st sb, validateContribute tTrim tLen bTrim bLen = some (st, sb) → st = tLen ∧ sb = bLen ∧ st ≤ 255 ∧ sb ≤ 65536) := by
  unfold validateContribute
  constructor
  · by_cases h : 1 ≤ tTrim ∧ tLen ≤ 255 ∧ 1 ≤ bTrim ∧ bLen ≤ 65536
    · rcases h with ⟨h1, h2, h3, h4⟩
      simp [h1, h2, h3, h4]
    · simp [Bool.and_eq_true, and_assoc, h]
  · intro st sb hEq
    split at hEq
    · rename_i hCond
      simp [Bool.and_eq_true, and_assoc] at hCond
      cases hEq
      exact ⟨rfl, rfl, hCond.2.1, hCond.2.2.2⟩
    · cases hEq

inductive CiteVerdict where
  | ok
  | err404NotFound
  | err409SelfCite
  deriving Repr, DecidableEq

def txCite (entryOwner : Option Nat) (citer citations citeAudits : Nat) : (Nat × Nat) × CiteVerdict :=
  match entryOwner with
  | none => ((citations, citeAudits), .err404NotFound)
  | some owner =>
    if decide (owner = citer) then
      ((citations, citeAudits), .err409SelfCite)
    else
      ((citations + 1, citeAudits + 1), .ok)

/-- P-LIB-BOUND-01: Cite succeeds iff entry exists and owner != citer; missing entries (404) and self-citations (409) emit zero lore.cited events. -/
theorem lib_cite_guards (entryOwner : Option Nat) (citer cits auds : Nat) :
    let ((cits', auds'), v) := txCite entryOwner citer cits auds
    (v = .ok ↔ ∃ owner, entryOwner = some owner ∧ owner ≠ citer) ∧
    (v ≠ .ok → cits' = cits ∧ auds' = auds) ∧
    (cits' + auds = cits + auds') := by
  cases entryOwner with
  | none => simp [txCite]
  | some owner =>
    unfold txCite
    by_cases hSelf : owner = citer
    · simp [hSelf]
    · simp [hSelf]
      omega

def txCurateLink (entryExists relatedExists : Bool) (entryId relatedId curateAudits : Nat) : Nat × Bool :=
  if entryExists && relatedExists && decide (entryId ≠ relatedId) then
    (curateAudits + 1, true)
  else
    (curateAudits, false)

/-- P-LIB-BOUND-01: Link curation emits library.entry_curated iff both entries exist on the Grid and relatedEntryId != entryId. -/
theorem lib_curate_guards (eOk rOk : Bool) (eId rId auds : Nat) :
    let (auds', ok) := txCurateLink eOk rOk eId rId auds
    (ok = true ↔ (eOk = true ∧ rOk = true ∧ eId ≠ rId)) ∧
    (ok = false → auds' = auds) := by
  unfold txCurateLink
  cases eOk <;> cases rOk <;> by_cases hNe : eId = rId <;> simp [hNe]

-- ============================================================================
-- 5. GroupStore Grid-Scoped Active Guards & Voluntary Self-Leave (P-GROUPMEM-01)
-- ============================================================================

inductive MemberSt where
  | none
  | active
  | departed
  deriving Repr, DecidableEq

structure GroupState where
  member : Nat → MemberSt
  activeCount : Nat
  joinAudits : Nat
  leaveAudits : Nat

def setMember (f : Nat → MemberSt) (did : Nat) (s : MemberSt) : Nat → MemberSt :=
  fun d => if d = did then s else f d

def txGroupJoin (storeGrid groupGrid : Nat) (groupActive : Bool) (st : GroupState) (did : Nat) : GroupState × Bool :=
  if decide (storeGrid ≠ groupGrid) || !groupActive then
    (st, false)
  else
    match st.member did with
    | .active =>
      -- Already active: idempotent no-op, ZERO duplicate group.member_joined
      (st, true)
    | .none | .departed =>
      ({ member := setMember st.member did .active
         activeCount := st.activeCount + 1
         joinAudits := st.joinAudits + 1
         leaveAudits := st.leaveAudits }, true)

def txRunnerSelfLeave (storeGrid groupGrid : Nat) (groupActive reasonVoluntary : Bool)
    (st : GroupState) (did : Nat) : GroupState × Bool :=
  if !reasonVoluntary || decide (storeGrid ≠ groupGrid) || !groupActive then
    (st, false)
  else
    match st.member did with
    | .active =>
      ({ member := setMember st.member did .departed
         activeCount := st.activeCount - 1
         joinAudits := st.joinAudits
         leaveAudits := st.leaveAudits + 1 }, true)
    | .none | .departed =>
      (st, false)

/-- P-GROUPMEM-01: Self-dispatched leave_group with non-voluntary reason (e.g. 'removed') is always rejected with zero leave audits. -/
theorem grp_self_leave_vol (sGrid gGrid : Nat) (gAct : Bool) (st : GroupState) (did : Nat) :
    let (st', ok) := txRunnerSelfLeave sGrid gGrid gAct false st did
    ok = false ∧ st'.leaveAudits = st.leaveAudits ∧ st'.activeCount = st.activeCount := by
  simp [txRunnerSelfLeave]

/-- P-GROUPMEM-01: Repeated joinGroup on an already-active member emits zero duplicate group.member_joined audit events. -/
theorem grp_rejoin_idem (sGrid gGrid : Nat) (gAct : Bool) (st : GroupState) (did : Nat)
    (hAct : st.member did = .active) :
    let (st', _) := txGroupJoin sGrid gGrid gAct st did
    st'.joinAudits = st.joinAudits ∧ st'.activeCount = st.activeCount := by
  unfold txGroupJoin
  by_cases hGrid : sGrid ≠ gGrid
  · simp [hGrid]
  · cases gAct <;> simp [hGrid, hAct]

/-- P-GROUPMEM-01: Leaving when non-active or cross-grid fails with zero group.member_left audit events. -/
theorem grp_nonact_leave (sGrid gGrid : Nat) (gAct vol : Bool) (st : GroupState) (did : Nat)
    (hInvalid : st.member did ≠ .active ∨ sGrid ≠ gGrid ∨ gAct = false) :
    let (st', ok) := txRunnerSelfLeave sGrid gGrid gAct vol st did
    ok = false ∧ st'.leaveAudits = st.leaveAudits := by
  unfold txRunnerSelfLeave
  cases vol with
  | false => simp
  | true =>
    by_cases hG : sGrid ≠ gGrid
    · simp [hG]
    · cases gAct with
      | false => simp [hG]
      | true =>
        rcases hInvalid with hMem | hNe | hFalse
        · cases hSt : st.member did with
          | none => simp [hG, hSt]
          | departed => simp [hG, hSt]
          | active => exact absurd hSt hMem
        · exact absurd hNe hG
        · cases hFalse

/-- P-GROUPMEM-01: Both txGroupJoin and txRunnerSelfLeave preserve activeCount + leaveAudits = joinAudits across every step. -/
theorem grp_audit_parity (sGrid gGrid : Nat) (gAct vol : Bool) (st : GroupState) (did : Nat)
    (hInv : st.activeCount + st.leaveAudits = st.joinAudits)
    (hPos : st.member did = .active → 1 ≤ st.activeCount) :
    (txGroupJoin sGrid gGrid gAct st did).1.activeCount + (txGroupJoin sGrid gGrid gAct st did).1.leaveAudits =
      (txGroupJoin sGrid gGrid gAct st did).1.joinAudits ∧
    (txRunnerSelfLeave sGrid gGrid gAct vol st did).1.activeCount + (txRunnerSelfLeave sGrid gGrid gAct vol st did).1.leaveAudits =
      (txRunnerSelfLeave sGrid gGrid gAct vol st did).1.joinAudits := by
  constructor
  · unfold txGroupJoin
    by_cases hG : sGrid ≠ gGrid
    · simp [hG, hInv]
    · cases gAct with
      | false => simp [hG, hInv]
      | true =>
        cases hSt : st.member did <;> simp [hG, hSt] <;> omega
  · unfold txRunnerSelfLeave
    cases vol with
    | false => simp [hInv]
    | true =>
      by_cases hG : sGrid ≠ gGrid
      · simp [hG, hInv]
      · cases gAct with
        | false => simp [hG, hInv]
        | true =>
          cases hSt : st.member did with
          | none => simp [hG, hSt, hInv]
          | departed => simp [hG, hSt, hInv]
          | active =>
            have h1 : 1 ≤ st.activeCount := hPos hSt
            simp [hG, hSt]
            omega

end WaveI2

#print axioms WaveI2.whisp_gate_iff
#print axioms WaveI2.whisp_pin_owner
#print axioms WaveI2.whisp_batch_cont
#print axioms WaveI2.dlg_no_ancient
#print axioms WaveI2.dlg_ancient_drop
#print axioms WaveI2.dlg_fifo_cap
#print axioms WaveI2.pay_leg_auth_only
#print axioms WaveI2.pay_audit_parity
#print axioms WaveI2.lib_contrib_exact
#print axioms WaveI2.lib_cite_guards
#print axioms WaveI2.lib_curate_guards
#print axioms WaveI2.grp_self_leave_vol
#print axioms WaveI2.grp_rejoin_idem
#print axioms WaveI2.grp_nonact_leave
#print axioms WaveI2.grp_audit_parity
