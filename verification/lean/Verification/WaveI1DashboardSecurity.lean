/-
  Wave-I1 Dashboard System-Host OAuth Block, Redirect Confinement,
  WsClient Single-Socket Lifecycle & Bounded Coalesced Refill — Lean 4 Proofs

  Properties verified:
    - P-SYSAUTH-03: system.<domain> blocks /api/auth/* and /portal/auth/* OAuth subroutes
                    at the edge gate (serving exact /portal/auth only), returns 403 on
                    /api/auth/[...nextauth] GET/POST without invoking NextAuth, and short-circuits
                    completeGoogleSignIn to false so operator password_hash is never wiped.
    - P-SYSAUTH-04: afterSignIn and nextFrom enforce host confinement and segment-boundary
                    safety (/system | /system/... | /system?... on system.<domain>;
                    /portal | /portal/... | /portal?... on non-system hosts; rejecting // and /portalx).
    - P-WSTRANSPORT-01: WsClient.connect() is idempotent in connecting/open/reconnecting,
                        ignores stale detached socket callbacks, and tears down socket +
                        reconnectTimer cleanly on 'bye'.
    - P-WSTRANSPORT-02: refillFromDropped validates safe integer bounds, caps backfill span
                        to MAX_REFILL_ENTRIES, stops on zero cursor progress, deduplicates IDs
                        strictly in (sinceId, latestId], delivers onEntries once to every
                        coalesced caller, and normalizes visitor snake_case tick -> id.
-/

namespace WaveI1

-- ============================================================================
-- 1. P-SYSAUTH-03: system.<domain> OAuth Block & Operator Password Preservation
-- ============================================================================

inductive SystemPathClass where
  | systemAdmin       -- /system or /system/...
  | exactPortalAuth   -- exact /portal/auth (email + password)
  | oauthSubroute     -- /portal/auth/google or any /portal/auth/...
  | nextAuthApi       -- /api/auth or /api/auth/...
  | nextInternal      -- /_next/...
  | rootStaticFile    -- /^\/[^/]+\.[A-Za-z0-9]+$/
  | otherUserPath     -- /, /portal, /apply, etc.
  deriving Repr, DecidableEq

inductive EdgeRouteDecision where
  | pass
  | redirectSystem
  deriving Repr, DecidableEq

def systemHostServesModel : SystemPathClass → Bool
  | .systemAdmin     => true
  | .exactPortalAuth => true
  | .nextInternal    => true
  | .rootStaticFile  => true
  | .oauthSubroute   => false
  | .nextAuthApi     => false
  | .otherUserPath   => false

def systemHostRouteModel (isSystem : Bool) (p : SystemPathClass) : EdgeRouteDecision :=
  if !isSystem then .pass
  else if systemHostServesModel p then .pass
  else .redirectSystem

inductive NextAuthRouteResult where
  | forbidden403OauthDisabled
  | delegatedToNextAuth
  deriving Repr, DecidableEq

def nextAuthRouteGuard (isSystem : Bool) : NextAuthRouteResult :=
  if isSystem then .forbidden403OauthDisabled else .delegatedToNextAuth

/-- Models completeGoogleSignIn + Grid side-effect: returns `(succeeded, operatorPasswordIntact)`. -/
def completeGoogleSignInModel (isSystem : Bool) (hasSessionToken gridOk : Bool) : Bool × Bool :=
  if isSystem then
    (false, true)
  else if !hasSessionToken then
    (false, true)
  else
    (gridOk, true)

/-- P-SYSAUTH-03 (Edge Gate): `system.<domain>` serves exact `/portal/auth` for email sign-in
    while redirecting `/portal/auth/*` OAuth subroutes and `/api/auth/*` to `/system`. -/
theorem sysauth_edge_blocks_oauth :
    systemHostServesModel .exactPortalAuth = true ∧
    systemHostServesModel .oauthSubroute = false ∧
    systemHostServesModel .nextAuthApi = false ∧
    systemHostRouteModel true .exactPortalAuth = .pass ∧
    systemHostRouteModel true .oauthSubroute = .redirectSystem ∧
    systemHostRouteModel true .nextAuthApi = .redirectSystem ∧
    (∀ p, systemHostRouteModel false p = .pass) := by
  refine ⟨rfl, rfl, rfl, rfl, rfl, rfl, ?_⟩
  intro p
  simp [systemHostRouteModel]

/-- P-SYSAUTH-03 (Defense-in-Depth): NextAuth `GET`/`POST` returns 403 without delegating on
    `system.<domain>`, and `completeGoogleSignIn` short-circuits to `false` keeping operator password intact. -/
theorem sysauth_nextauth_and_google_blocked (isSystem hasTok gridOk : Bool) :
    (isSystem = true → nextAuthRouteGuard isSystem = .forbidden403OauthDisabled) ∧
    (isSystem = false → nextAuthRouteGuard isSystem = .delegatedToNextAuth) ∧
    (isSystem = true → (completeGoogleSignInModel isSystem hasTok gridOk).1 = false) ∧
    (completeGoogleSignInModel isSystem hasTok gridOk).2 = true := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro hSys; subst hSys; rfl
  · intro hNot; subst hNot; rfl
  · intro hSys; subst hSys; rfl
  · unfold completeGoogleSignInModel
    cases isSystem <;> cases hasTok <;> simp

-- ============================================================================
-- 2. P-SYSAUTH-04: Host-Confined & Segment-Boundary-Safe `afterSignIn` / `nextFrom`
-- ============================================================================

def portalRootChars : List Char := ['/', 'p', 'o', 'r', 't', 'a', 'l']
def systemRootChars : List Char := ['/', 's', 'y', 's', 't', 'e', 'm']

def isSegmentBoundaryPath (root : List Char) (p : List Char) : Bool :=
  decide (p = root) || (root ++ ['/']).isPrefixOf p || (root ++ ['?']).isPrefixOf p

def afterSignInModel (next : Option (List Char)) (isSystem : Bool) : List Char :=
  match next with
  | some n =>
    if !isSystem && isSegmentBoundaryPath portalRootChars n then n
    else if isSystem && isSegmentBoundaryPath systemRootChars n then n
    else if isSystem then systemRootChars
    else portalRootChars
  | none =>
    if isSystem then systemRootChars else portalRootChars

def nextFromModel (next : Option (List Char)) : List Char :=
  match next with
  | some n =>
    if isSegmentBoundaryPath portalRootChars n then n else portalRootChars
  | none => portalRootChars

theorem prefix_head_two {α : Type} (a b : α) (rest p : List α)
    (h : (a :: b :: rest) <+: p) :
    ∃ tail, p = a :: b :: tail := by
  rcases h with ⟨t, hEq⟩
  exact ⟨rest ++ t, hEq.symm⟩

theorem portal_boundary_head (p : List Char)
    (h : isSegmentBoundaryPath portalRootChars p = true) :
    ∃ tail, p = '/' :: 'p' :: tail := by
  unfold isSegmentBoundaryPath at h
  simp [Bool.or_eq_true] at h
  rcases h with (hEq | hSlash) | hQuery
  · subst hEq; exact ⟨['o', 'r', 't', 'a', 'l'], rfl⟩
  · exact prefix_head_two '/' 'p' ['o', 'r', 't', 'a', 'l', '/'] p hSlash
  · exact prefix_head_two '/' 'p' ['o', 'r', 't', 'a', 'l', '?'] p hQuery

theorem system_boundary_head (p : List Char)
    (h : isSegmentBoundaryPath systemRootChars p = true) :
    ∃ tail, p = '/' :: 's' :: tail := by
  unfold isSegmentBoundaryPath at h
  simp [Bool.or_eq_true] at h
  rcases h with (hEq | hSlash) | hQuery
  · subst hEq; exact ⟨['y', 's', 't', 'e', 'm'], rfl⟩
  · exact prefix_head_two '/' 's' ['y', 's', 't', 'e', 'm', '/'] p hSlash
  · exact prefix_head_two '/' 's' ['y', 's', 't', 'e', 'm', '?'] p hQuery

theorem boundary_not_double_slash_portal (p : List Char)
    (h : isSegmentBoundaryPath portalRootChars p = true) :
    (['/', '/'] : List Char).isPrefixOf p = false := by
  rcases portal_boundary_head p h with ⟨tail, rfl⟩
  rfl

theorem boundary_not_double_slash_system (p : List Char)
    (h : isSegmentBoundaryPath systemRootChars p = true) :
    (['/', '/'] : List Char).isPrefixOf p = false := by
  rcases system_boundary_head p h with ⟨tail, rfl⟩
  rfl

/-- P-SYSAUTH-04 (Host confinement & boundary safety): `afterSignInModel` always lands in the
    host's own segment-boundary namespace and never produces a protocol-relative `//...` path. -/
theorem sysauth_afterSignIn_confined (next : Option (List Char)) (isSystem : Bool) :
    (isSystem = true →
      isSegmentBoundaryPath systemRootChars (afterSignInModel next isSystem) = true ∧
      isSegmentBoundaryPath portalRootChars (afterSignInModel next isSystem) = false) ∧
    (isSystem = false →
      isSegmentBoundaryPath portalRootChars (afterSignInModel next isSystem) = true ∧
      isSegmentBoundaryPath systemRootChars (afterSignInModel next isSystem) = false) ∧
    (['/', '/'] : List Char).isPrefixOf (afterSignInModel next isSystem) = false := by
  have hSysSelf : isSegmentBoundaryPath systemRootChars systemRootChars = true := by decide
  have hPortSelf : isSegmentBoundaryPath portalRootChars portalRootChars = true := by decide
  have hDisjointSys : ∀ p, isSegmentBoundaryPath systemRootChars p = true →
      isSegmentBoundaryPath portalRootChars p = false := by
    intro p hS
    by_cases hP : isSegmentBoundaryPath portalRootChars p = true
    · rcases system_boundary_head p hS with ⟨t1, hEq1⟩
      rcases portal_boundary_head p hP with ⟨t2, hEq2⟩
      rw [hEq1] at hEq2
      injection hEq2 with _ hTail
      injection hTail with hBad _
      cases hBad
    · exact Bool.eq_false_iff.mpr hP
  have hDisjointPort : ∀ p, isSegmentBoundaryPath portalRootChars p = true →
      isSegmentBoundaryPath systemRootChars p = false := by
    intro p hP
    by_cases hS : isSegmentBoundaryPath systemRootChars p = true
    · have hFalse := hDisjointSys p hS
      rw [hP] at hFalse
      cases hFalse
    · exact Bool.eq_false_iff.mpr hS
  refine ⟨?_, ?_, ?_⟩
  · intro hSys
    subst hSys
    cases next with
    | none =>
      simp [afterSignInModel, hSysSelf, hDisjointSys _ hSysSelf]
    | some n =>
      dsimp only [afterSignInModel]
      by_cases hB : isSegmentBoundaryPath systemRootChars n = true
      · simp [hB, hDisjointSys n hB]
      · simp [hB, hSysSelf, hDisjointSys _ hSysSelf]
  · intro hNot
    subst hNot
    cases next with
    | none =>
      simp [afterSignInModel, hPortSelf, hDisjointPort _ hPortSelf]
    | some n =>
      dsimp only [afterSignInModel]
      by_cases hB : isSegmentBoundaryPath portalRootChars n = true
      · simp [hB, hDisjointPort n hB]
      · simp [hB, hPortSelf, hDisjointPort _ hPortSelf]
  · cases isSystem
    · cases next with
      | none => exact boundary_not_double_slash_portal portalRootChars hPortSelf
      | some n =>
        dsimp only [afterSignInModel]
        by_cases hB : isSegmentBoundaryPath portalRootChars n = true
        · simp [hB, boundary_not_double_slash_portal n hB]
        · simp [hB, boundary_not_double_slash_portal portalRootChars hPortSelf]
    · cases next with
      | none => exact boundary_not_double_slash_system systemRootChars hSysSelf
      | some n =>
        dsimp only [afterSignInModel]
        by_cases hB : isSegmentBoundaryPath systemRootChars n = true
        · simp [hB, boundary_not_double_slash_system n hB]
        · simp [hB, boundary_not_double_slash_system systemRootChars hSysSelf]

/-- P-SYSAUTH-04 (`nextFrom` & lookalike rejection): `nextFromModel` enforces `/portal` segment
    boundaries and rejects lookalike prefixes (`/portalx...`), `/system...`, and `//...`. -/
theorem sysauth_nextFrom_boundary_safe (next : Option (List Char)) (tail : List Char) :
    isSegmentBoundaryPath portalRootChars (nextFromModel next) = true ∧
    (['/', '/'] : List Char).isPrefixOf (nextFromModel next) = false ∧
    nextFromModel (some (['/', 'p', 'o', 'r', 't', 'a', 'l', 'x'] ++ tail)) = portalRootChars ∧
    afterSignInModel (some (['/', 'p', 'o', 'r', 't', 'a', 'l', 'x'] ++ tail)) false = portalRootChars ∧
    afterSignInModel (some (['/', 's', 'y', 's', 't', 'e', 'm', 'x'] ++ tail)) true = systemRootChars ∧
    afterSignInModel (some (['/', 'p', 'o', 'r', 't', 'a', 'l'] ++ tail)) true = systemRootChars := by
  have hPortSelf : isSegmentBoundaryPath portalRootChars portalRootChars = true := by decide
  have hNoPortalX : isSegmentBoundaryPath portalRootChars ('/' :: 'p' :: 'o' :: 'r' :: 't' :: 'a' :: 'l' :: 'x' :: tail) = false := by
    simp [isSegmentBoundaryPath, portalRootChars, List.isPrefixOf]
  have hNoSysX : isSegmentBoundaryPath systemRootChars ('/' :: 's' :: 'y' :: 's' :: 't' :: 'e' :: 'm' :: 'x' :: tail) = false := by
    simp [isSegmentBoundaryPath, systemRootChars, List.isPrefixOf]
  have hPortalNotSys : isSegmentBoundaryPath systemRootChars ('/' :: 'p' :: 'o' :: 'r' :: 't' :: 'a' :: 'l' :: tail) = false := by
    simp [isSegmentBoundaryPath, systemRootChars, List.isPrefixOf]
  have hBound : isSegmentBoundaryPath portalRootChars (nextFromModel next) = true := by
    cases next with
    | none => exact hPortSelf
    | some n =>
      dsimp only [nextFromModel]
      by_cases hB : isSegmentBoundaryPath portalRootChars n = true
      · simp [hB]
      · simp [hB, hPortSelf]
  refine ⟨hBound, boundary_not_double_slash_portal _ hBound, ?_, ?_, ?_, ?_⟩
  · dsimp only [nextFromModel, List.cons_append, List.nil_append]; rw [hNoPortalX]; rfl
  · dsimp only [afterSignInModel, List.cons_append, List.nil_append]; simp [hNoPortalX]
  · dsimp only [afterSignInModel, List.cons_append, List.nil_append]; simp [hNoSysX]
  · dsimp only [afterSignInModel, List.cons_append, List.nil_append]; simp [hPortalNotSys]

-- ============================================================================
-- 3. P-WSTRANSPORT-01: WsClient Single-Socket Invariant & Clean `'bye'` Teardown
-- ============================================================================

inductive WsPhase where
  | idle
  | connecting
  | openPhase
  | reconnecting
  | halted
  | closed
  deriving Repr, DecidableEq

structure WsState where
  phase : WsPhase
  halted : Bool
  activeSock : Option Nat
  liveSocks : List Nat
  timerArmed : Bool
  nextSockId : Nat
  deriving Repr, DecidableEq

inductive WsAction where
  | connect
  | onOpen (sid : Nat)
  | onClose (sid : Nat)
  | onBye (sid : Nat)
  | timerFire
  | clientClose
  deriving Repr, DecidableEq

def wsInit : WsState := {
  phase := .idle
  halted := false
  activeSock := none
  liveSocks := []
  timerArmed := false
  nextSockId := 1
}

def wsStep (st : WsState) (act : WsAction) : WsState :=
  match act with
  | .connect =>
    match st.phase with
    | .idle =>
      if st.halted then st
      else
        let sid := st.nextSockId
        { st with
          phase := .connecting
          activeSock := some sid
          liveSocks := [sid]
          nextSockId := sid + 1 }
    | .connecting | .openPhase | .reconnecting | .halted | .closed =>
      st
  | .onOpen sid =>
    if st.activeSock == some sid && st.phase == .connecting then
      { st with phase := .openPhase }
    else
      st
  | .onClose sid =>
    if st.activeSock == some sid then
      if st.halted || st.phase == .closed then
        { st with activeSock := none, liveSocks := [] }
      else
        { st with
          phase := .reconnecting
          activeSock := none
          liveSocks := []
          timerArmed := true }
    else
      st
  | .onBye sid =>
    if st.activeSock == some sid && st.phase == .openPhase then
      { st with
        phase := .halted
        halted := true
        activeSock := none
        liveSocks := []
        timerArmed := false }
    else
      st
  | .timerFire =>
    if !st.timerArmed then
      st
    else if st.halted || st.phase == .closed then
      { st with timerArmed := false }
    else
      let sid := st.nextSockId
      { st with
        phase := .connecting
        activeSock := some sid
        liveSocks := [sid]
        timerArmed := false
        nextSockId := sid + 1 }
  | .clientClose =>
    { st with
      phase := .closed
      halted := true
      activeSock := none
      liveSocks := []
      timerArmed := false }

def wsRun (st : WsState) : List WsAction → WsState
  | [] => st
  | a :: rest => wsRun (wsStep st a) rest

def wsInv (st : WsState) : Prop :=
  st.liveSocks.length ≤ 1 ∧
  (st.activeSock = none → st.liveSocks = []) ∧
  (∀ sid, st.activeSock = some sid → st.liveSocks = [sid]) ∧
  (st.halted = true ↔ (st.phase = .halted ∨ st.phase = .closed)) ∧
  ((st.halted = true ∨ st.phase = .halted ∨ st.phase = .closed) →
    (st.liveSocks = [] ∧ st.activeSock = none ∧ st.timerArmed = false)) ∧
  (st.timerArmed = true →
    (st.phase = .reconnecting ∧ st.activeSock = none ∧ st.halted = false))

/-- P-WSTRANSPORT-01 (Idempotency, stale-socket ignore, and `'bye'` teardown):
    `connect()` is a strict no-op when `connecting | openPhase | reconnecting`, callbacks from stale
    detached sockets are ignored, and `'bye'` detaches the socket, clears `timerArmed`, and halts. -/
theorem ws_idempotent_stale_and_bye (st : WsState) (sid : Nat) :
    ((st.phase = .connecting ∨ st.phase = .openPhase ∨ st.phase = .reconnecting) →
      wsStep st .connect = st) ∧
    (st.activeSock ≠ some sid →
      wsStep st (.onOpen sid) = st ∧
      wsStep st (.onClose sid) = st ∧
      wsStep st (.onBye sid) = st) ∧
    (st.activeSock = some sid → st.phase = .openPhase →
      (wsStep st (.onBye sid)).phase = .halted ∧
      (wsStep st (.onBye sid)).halted = true ∧
      (wsStep st (.onBye sid)).liveSocks = [] ∧
      (wsStep st (.onBye sid)).activeSock = none ∧
      (wsStep st (.onBye sid)).timerArmed = false) := by
  refine ⟨?_, ?_, ?_⟩
  · intro hPh
    rcases hPh with h1 | h2 | h3
    · simp [wsStep, h1]
    · simp [wsStep, h2]
    · simp [wsStep, h3]
  · intro hNe
    have hBeq : (st.activeSock == some sid) = false := beq_false_of_ne hNe
    simp [wsStep, hBeq]
  · intro hAct hOpen
    have hBeqAct : (st.activeSock == some sid) = true := beq_iff_eq.mpr hAct
    have hBeqPh : (st.phase == .openPhase) = true := beq_iff_eq.mpr hOpen
    simp [wsStep, hBeqAct, hBeqPh]

theorem ws_step_preserves_inv (st : WsState) (act : WsAction) (hInv : wsInv st) :
    wsInv (wsStep st act) := by
  have hInvCopy := hInv
  rcases hInv with ⟨hLen, hNone, hSome, hHaltIff, hTerm, hTimer⟩
  cases act with
  | connect =>
    dsimp only [wsStep]
    cases hPh : st.phase with
    | idle =>
      by_cases hH : st.halted = true
      · simp [hH]; exact hInvCopy
      · have hHf : st.halted = false := Bool.eq_false_iff.mpr hH
        have hTf : st.timerArmed = false := by
          by_cases hTa : st.timerArmed = true
          · have ⟨hReconn, _, _⟩ := hTimer hTa
            rw [hPh] at hReconn
            cases hReconn
          · exact Bool.eq_false_iff.mpr hTa
        simp [hHf, wsInv, hTf]
    | connecting | openPhase | reconnecting | halted | closed =>
      exact hInvCopy
  | onOpen sid =>
    dsimp only [wsStep]
    by_cases hCond : (st.activeSock == some sid && st.phase == .connecting) = true
    · rw [if_pos hCond]
      simp [Bool.and_eq_true] at hCond
      rcases hCond with ⟨hAct, hConn⟩
      have hHf : st.halted = false := by
        by_cases hH : st.halted = true
        · have hOr := hHaltIff.mp hH
          rw [hConn] at hOr
          rcases hOr with h1 | h2
          · cases h1
          · cases h2
        · exact Bool.eq_false_iff.mpr hH
      have hTf : st.timerArmed = false := by
        by_cases hTa : st.timerArmed = true
        · have ⟨hRec, _, _⟩ := hTimer hTa
          rw [hConn] at hRec; cases hRec
        · exact Bool.eq_false_iff.mpr hTa
      refine ⟨hLen, hNone, hSome, ?_, ?_, ?_⟩
      · simp [hHf]
      · intro hBad; simp [hHf] at hBad
      · simp [hTf]
    · rw [if_neg hCond]
      exact hInvCopy
  | onClose sid =>
    dsimp only [wsStep]
    by_cases hAct : (st.activeSock == some sid) = true
    · rw [if_pos hAct]
      by_cases hHC : (st.halted || st.phase == .closed) = true
      · rw [if_pos hHC]
        have hHTrue : st.halted = true := by
          simp [Bool.or_eq_true] at hHC
          rcases hHC with h1 | h2
          · exact h1
          · exact hHaltIff.mpr (Or.inr h2)
        have ⟨_, _, hTf⟩ := hTerm (Or.inl hHTrue)
        refine ⟨by simp, by simp, by simp, hHaltIff, ?_, ?_⟩
        · intro _; exact ⟨rfl, rfl, hTf⟩
        · simp [hTf]
      · rw [if_neg hHC]
        have hHf : st.halted = false := by
          by_cases hH : st.halted = true
          · simp [hH] at hHC
          · exact Bool.eq_false_iff.mpr hH
        refine ⟨by simp, by simp, by simp, ?_, ?_, ?_⟩
        · simp [hHf]
        · intro hBad; simp [hHf] at hBad
        · intro _; exact ⟨rfl, rfl, hHf⟩
    · rw [if_neg hAct]
      exact hInvCopy
  | onBye sid =>
    dsimp only [wsStep]
    by_cases hCond : (st.activeSock == some sid && st.phase == .openPhase) = true
    · rw [if_pos hCond]
      simp [wsInv]
    · rw [if_neg hCond]
      exact hInvCopy
  | timerFire =>
    dsimp only [wsStep]
    by_cases hNotArm : (!st.timerArmed) = true
    · rw [if_pos hNotArm]
      exact hInvCopy
    · rw [if_neg hNotArm]
      by_cases hHC : (st.halted || st.phase == .closed) = true
      · rw [if_pos hHC]
        have hHTrue : st.halted = true := by
          simp [Bool.or_eq_true] at hHC
          rcases hHC with h1 | h2
          · exact h1
          · exact hHaltIff.mpr (Or.inr h2)
        have ⟨hEmpty, hNoAct, _⟩ := hTerm (Or.inl hHTrue)
        refine ⟨hLen, hNone, hSome, hHaltIff, ?_, by simp⟩
        intro _; exact ⟨hEmpty, hNoAct, rfl⟩
      · rw [if_neg hHC]
        have hHf : st.halted = false := by
          by_cases hH : st.halted = true
          · simp [hH] at hHC
          · exact Bool.eq_false_iff.mpr hH
        simp [wsInv, hHf]
  | clientClose =>
    dsimp only [wsStep]
    simp [wsInv]

/-- P-WSTRANSPORT-01 (Reachable trajectory invariant): After any arbitrary sequence of `WsAction`s
    from `wsInit`, `liveSocks.length ≤ 1` and `halted / closed` guarantees zero live sockets and no armed timer. -/
theorem ws_run_preserves_single_socket_and_clean_halt (acts : List WsAction) :
    let final := wsRun wsInit acts
    final.liveSocks.length ≤ 1 ∧
    ((final.halted = true ∨ final.phase = .halted ∨ final.phase = .closed) →
      (final.liveSocks = [] ∧ final.activeSock = none ∧ final.timerArmed = false)) := by
  have hInit : wsInv wsInit := by
    simp [wsInv, wsInit]
  have hAll : ∀ st seq, wsInv st → wsInv (wsRun st seq) := by
    intro st seq
    induction seq generalizing st with
    | nil => intro h; exact h
    | cons a rest ih =>
      intro h
      exact ih (wsStep st a) (ws_step_preserves_inv st a h)
  have hFinal := hAll wsInit acts hInit
  rcases hFinal with ⟨hLen, _, _, _, hTerm, _⟩
  exact ⟨hLen, hTerm⟩

-- ============================================================================
-- 4. P-WSTRANSPORT-02: Bounded Window, Dedup, Coalesced Callbacks & Visitor Tick ID
-- ============================================================================

def refillStartId (maxWin sinceId latestId : Nat) : Nat :=
  max sinceId (latestId - maxWin)

/-- P-WSTRANSPORT-02 (Window cap): `refillStartId` keeps `sinceId ≤ startId` and caps
    `latestId - startId ≤ maxWin` (`MAX_REFILL_ENTRIES = 1_000`). -/
theorem refill_window_capped (maxWin sinceId latestId : Nat) :
    sinceId ≤ refillStartId maxWin sinceId latestId ∧
    latestId - refillStartId maxWin sinceId latestId ≤ maxWin := by
  unfold refillStartId
  omega

def filterPageIds (startId latestId : Nat) :
    List Nat → List Nat → Nat → List Nat × Nat
  | [], acc, cur => (acc, cur)
  | x :: xs, acc, cur =>
    if decide (startId < x ∧ x ≤ latestId) && !acc.contains x then
      let nextCur := if cur < x then x else cur
      filterPageIds startId latestId xs (acc ++ [x]) nextCur
    else
      filterPageIds startId latestId xs acc cur

theorem nodup_snoc {α : Type} (xs : List α) (a : α) (hNd : xs.Nodup) (hNotMem : a ∉ xs) :
    (xs ++ [a]).Nodup := by
  induction xs with
  | nil => simp
  | cons y ys ih =>
    simp at hNotMem
    rcases hNd with _ | ⟨hyNotMem, hYsNd⟩
    rw [List.cons_append]
    refine List.Pairwise.cons ?_ (ih hYsNd hNotMem.2)
    intro z hz
    simp at hz
    rcases hz with hzYs | rfl
    · exact hyNotMem z hzYs
    · exact fun hEq => hNotMem.1 hEq.symm

theorem filterPageIds_props (startId latestId : Nat) (xs acc : List Nat) (cur : Nat)
    (hRange : ∀ y ∈ acc, startId < y ∧ y ≤ latestId)
    (hNd : acc.Nodup)
    (hCurLe : cur ≤ latestId) :
    let res := filterPageIds startId latestId xs acc cur
    (∀ y ∈ res.1, startId < y ∧ y ≤ latestId) ∧
    res.1.Nodup ∧
    cur ≤ res.2 ∧
    res.2 ≤ latestId := by
  induction xs generalizing acc cur with
  | nil =>
    simp [filterPageIds]
    exact ⟨hRange, hNd, hCurLe⟩
  | cons x rest ih =>
    unfold filterPageIds
    by_cases hKeep : (decide (startId < x ∧ x ≤ latestId) && !acc.contains x) = true
    · rw [if_pos hKeep]
      simp [Bool.and_eq_true] at hKeep
      rcases hKeep with ⟨⟨hGt, hLe⟩, hNotIn⟩
      have hNotMem : x ∉ acc := by
        simpa [List.elem_eq_mem] using hNotIn
      have hRange' : ∀ y ∈ acc ++ [x], startId < y ∧ y ≤ latestId := by
        intro y hy
        simp at hy
        rcases hy with hyAcc | rfl
        · exact hRange y hyAcc
        · exact ⟨hGt, hLe⟩
      have hNd' : (acc ++ [x]).Nodup := nodup_snoc acc x hNd hNotMem
      let nextCur := if cur < x then x else cur
      have hNextLe : nextCur ≤ latestId := by
        dsimp only [nextCur]
        by_cases hLt : cur < x <;> simp [hLt] <;> omega
      have hCurLeNext : cur ≤ nextCur := by
        dsimp only [nextCur]
        by_cases hLt : cur < x <;> simp [hLt] <;> omega
      have ⟨hR2, hN2, hC1, hC2⟩ := ih (acc ++ [x]) nextCur hRange' hNd' hNextLe
      exact ⟨hR2, hN2, Nat.le_trans hCurLeNext hC1, hC2⟩
    · rw [if_neg hKeep]
      exact ih acc cur hRange hNd hCurLe

def refillLoop : Nat → Nat → Nat → Nat → Nat → List Nat → List (List Nat) → Nat × List Nat
  | 0, _, _, _, fetches, acc, _ => (fetches, acc)
  | fuel + 1, startId, latestId, cursor, fetches, acc, pages =>
    if decide (latestId ≤ cursor) then
      (fetches, acc)
    else
      match pages with
      | [] => (fetches + 1, acc)
      | page :: rest =>
        if page.isEmpty then
          (fetches + 1, acc)
        else
          let (acc', nextCur) := filterPageIds startId latestId page acc cursor
          if decide (nextCur ≤ cursor) then
            (fetches + 1, acc')
          else
            refillLoop fuel startId latestId nextCur (fetches + 1) acc' rest

def refillFromDroppedModel (maxWin : Nat) (sinceValid latestValid : Bool)
    (sinceId latestId : Nat) (pages : List (List Nat)) : Nat × List Nat :=
  if !sinceValid || !latestValid || decide (latestId ≤ sinceId) then
    (0, [])
  else
    let startId := refillStartId maxWin sinceId latestId
    refillLoop (latestId - startId) startId latestId startId 0 [] pages

theorem refillLoop_props (fuel startId latestId cursor fetches : Nat)
    (acc : List Nat) (pages : List (List Nat))
    (hRange : ∀ y ∈ acc, startId < y ∧ y ≤ latestId)
    (hNd : acc.Nodup)
    (hCurLe : cursor ≤ latestId)
    (hFuel : latestId - cursor ≤ fuel) :
    let out := refillLoop fuel startId latestId cursor fetches acc pages
    out.1 ≤ fetches + (latestId - cursor) ∧
    (∀ y ∈ out.2, startId < y ∧ y ≤ latestId) ∧
    out.2.Nodup := by
  induction fuel generalizing cursor fetches acc pages with
  | zero =>
    simp [refillLoop]
    exact ⟨hRange, hNd⟩
  | succ f ih =>
    unfold refillLoop
    by_cases hDone : decide (latestId ≤ cursor) = true
    · rw [if_pos hDone]
      exact ⟨by omega, hRange, hNd⟩
    · rw [if_neg hDone]
      simp only [decide_eq_true_eq] at hDone
      cases pages with
      | nil =>
        dsimp only
        exact ⟨by omega, hRange, hNd⟩
      | cons page rest =>
        dsimp only
        by_cases hEmp : page.isEmpty = true
        · rw [if_pos hEmp]
          exact ⟨by omega, hRange, hNd⟩
        · rw [if_neg hEmp]
          have ⟨hR', hNd', _, hNextLe⟩ :=
            filterPageIds_props startId latestId page acc cursor hRange hNd hCurLe
          by_cases hZeroProg : decide ((filterPageIds startId latestId page acc cursor).2 ≤ cursor) = true
          · rw [if_pos hZeroProg]
            exact ⟨by omega, hR', hNd'⟩
          · rw [if_neg hZeroProg]
            simp only [decide_eq_true_eq] at hZeroProg
            have hFuel' : latestId - (filterPageIds startId latestId page acc cursor).2 ≤ f := by
              omega
            have ⟨hFOut, hROut, hNdOut⟩ :=
              ih (filterPageIds startId latestId page acc cursor).2 (fetches + 1)
                (filterPageIds startId latestId page acc cursor).1 rest hR' hNd' hNextLe hFuel'
            refine ⟨?_, hROut, hNdOut⟩
            omega

/-- P-WSTRANSPORT-02 (Validation, bounded fetches, strict range & deduplication):
    Invalid or non-positive gaps make 0 fetches and return `[]`; valid gaps make at most
    `maxWin` fetches, never duplicate an entry ID, and return only IDs strictly in `(sinceId, latestId]`. -/
theorem refill_bounded_nodup_and_valid (maxWin : Nat) (sinceValid latestValid : Bool)
    (sinceId latestId : Nat) (pages : List (List Nat)) :
    let out := refillFromDroppedModel maxWin sinceValid latestValid sinceId latestId pages
    ((sinceValid = false ∨ latestValid = false ∨ latestId ≤ sinceId) → out = (0, [])) ∧
    out.1 ≤ maxWin ∧
    (∀ y ∈ out.2, sinceId < y ∧ y ≤ latestId) ∧
    out.2.Nodup := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro hInvalid
    unfold refillFromDroppedModel
    have hGuard : (!sinceValid || !latestValid || decide (latestId ≤ sinceId)) = true := by
      rcases hInvalid with h1 | h2 | h3
      · simp [h1]
      · simp [h2]
      · simp [h3]
    rw [if_pos hGuard]
  · unfold refillFromDroppedModel
    by_cases hGuard : (!sinceValid || !latestValid || decide (latestId ≤ sinceId)) = true
    · rw [if_pos hGuard]; simp
    · rw [if_neg hGuard]
      dsimp only
      have hLt : sinceId < latestId := by
        cases sinceValid <;> cases latestValid <;> simp at hGuard <;> omega
      have ⟨_, hSpanLe⟩ := refill_window_capped maxWin sinceId latestId
      have hStartLe : refillStartId maxWin sinceId latestId ≤ latestId := by
        unfold refillStartId; omega
      have ⟨hF, _, _⟩ :=
        refillLoop_props (latestId - refillStartId maxWin sinceId latestId)
          (refillStartId maxWin sinceId latestId) latestId
          (refillStartId maxWin sinceId latestId) 0 [] pages
          (by simp) (by simp) hStartLe (Nat.le_refl _)
      omega
  · intro y hy
    unfold refillFromDroppedModel at hy
    by_cases hGuard : (!sinceValid || !latestValid || decide (latestId ≤ sinceId)) = true
    · rw [if_pos hGuard] at hy; simp at hy
    · rw [if_neg hGuard] at hy
      dsimp only at hy
      have hLt : sinceId < latestId := by
        cases sinceValid <;> cases latestValid <;> simp at hGuard <;> omega
      have ⟨hSinceLe, _⟩ := refill_window_capped maxWin sinceId latestId
      have hStartLe : refillStartId maxWin sinceId latestId ≤ latestId := by
        unfold refillStartId; omega
      have ⟨_, hR, _⟩ :=
        refillLoop_props (latestId - refillStartId maxWin sinceId latestId)
          (refillStartId maxWin sinceId latestId) latestId
          (refillStartId maxWin sinceId latestId) 0 [] pages
          (by simp) (by simp) hStartLe (Nat.le_refl _)
      have ⟨hGtStart, hLeLat⟩ := hR y hy
      exact ⟨by omega, hLeLat⟩
  · unfold refillFromDroppedModel
    by_cases hGuard : (!sinceValid || !latestValid || decide (latestId ≤ sinceId)) = true
    · rw [if_pos hGuard]; simp
    · rw [if_neg hGuard]
      dsimp only
      have hLt : sinceId < latestId := by
        cases sinceValid <;> cases latestValid <;> simp at hGuard <;> omega
      have hStartLe : refillStartId maxWin sinceId latestId ≤ latestId := by
        unfold refillStartId; omega
      have ⟨_, _, hNd⟩ :=
        refillLoop_props (latestId - refillStartId maxWin sinceId latestId)
          (refillStartId maxWin sinceId latestId) latestId
          (refillStartId maxWin sinceId latestId) 0 [] pages
          (by simp) (by simp) hStartLe (Nat.le_refl _)
      exact hNd

structure CoalescedOutcome where
  networkFetches : Nat
  deliveredCallbacks : List (Nat × List Nat)
  deriving Repr, DecidableEq

def runCoalescedRefill (maxWin : Nat) (sinceValid latestValid : Bool)
    (sinceId latestId : Nat) (pages : List (List Nat)) (callers : List Nat) : CoalescedOutcome :=
  if callers.isEmpty then
    { networkFetches := 0, deliveredCallbacks := [] }
  else
    let (fetches, entries) := refillFromDroppedModel maxWin sinceValid latestValid sinceId latestId pages
    { networkFetches := fetches
      deliveredCallbacks := callers.map (fun cid => (cid, entries)) }

/-- P-WSTRANSPORT-02 (Coalesced callback delivery): Moving `onEntries` outside the shared
    `inFlight` promise delivers the exact refilled entries once to EVERY coalesced caller. -/
theorem refill_coalesced_every_caller_notified (maxWin : Nat) (sinceValid latestValid : Bool)
    (sinceId latestId : Nat) (pages : List (List Nat)) (callers : List Nat)
    (hNonEmpty : callers ≠ []) :
    let res := runCoalescedRefill maxWin sinceValid latestValid sinceId latestId pages callers
    let shared := refillFromDroppedModel maxWin sinceValid latestValid sinceId latestId pages
    res.networkFetches = shared.1 ∧
    res.deliveredCallbacks.length = callers.length ∧
    (∀ cid ∈ callers, (cid, shared.2) ∈ res.deliveredCallbacks) := by
  have hNotEmp : callers.isEmpty = false := by
    cases callers with
    | nil => contradiction
    | cons _ _ => rfl
  unfold runCoalescedRefill
  simp [hNotEmp]

def normalizeAuditEntryId (explicitId : Option Nat) (hasSnakeEventType : Bool) (tick : Option Nat) :
    Option Nat :=
  match explicitId with
  | some id => some id
  | none => if hasSnakeEventType then tick else none

def bumpLastSeenModel (lastSeen : Nat) (normalizedId : Option Nat) : Nat :=
  match normalizedId with
  | some id => if lastSeen < id then id else lastSeen
  | none => lastSeen

/-- P-WSTRANSPORT-02 (Visitor projection ID normalization): `normalizeAuditEntry` preserves explicit
    numeric `id`, populates `id := rec.tick` on snake_case visitor projections (`'event_type' in rec`),
    and monotonically advances `WsClient.lastSeenId`. -/
theorem normalize_visitor_tick_advances_lastSeen (idVal tickVal lastSeen : Nat) (hasSnake : Bool) :
    normalizeAuditEntryId (some idVal) hasSnake (some tickVal) = some idVal ∧
    normalizeAuditEntryId none true (some tickVal) = some tickVal ∧
    normalizeAuditEntryId none false (some tickVal) = none ∧
    lastSeen ≤ bumpLastSeenModel lastSeen (normalizeAuditEntryId none true (some tickVal)) ∧
    tickVal ≤ bumpLastSeenModel lastSeen (normalizeAuditEntryId none true (some tickVal)) := by
  refine ⟨rfl, rfl, rfl, ?_, ?_⟩
  · unfold bumpLastSeenModel normalizeAuditEntryId
    by_cases hLt : lastSeen < tickVal <;> simp [hLt] <;> omega
  · unfold bumpLastSeenModel normalizeAuditEntryId
    by_cases hLt : lastSeen < tickVal <;> simp [hLt] <;> omega

#print axioms sysauth_edge_blocks_oauth
#print axioms sysauth_nextauth_and_google_blocked
#print axioms sysauth_afterSignIn_confined
#print axioms sysauth_nextFrom_boundary_safe
#print axioms ws_idempotent_stale_and_bye
#print axioms ws_run_preserves_single_socket_and_clean_halt
#print axioms refill_window_capped
#print axioms refill_bounded_nodup_and_valid
#print axioms refill_coalesced_every_caller_notified
#print axioms normalize_visitor_tick_advances_lastSeen

end WaveI1
