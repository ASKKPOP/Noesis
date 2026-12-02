/-
Model of "Sign in with Google" in the Nous Mac app (apps/nous-mac/Sources/NousMac/GoogleSignIn.swift)
and of the Grid's list of accepted client IDs (grid/src/api/portal/google-signin.ts). Nothing is bounded.

P-MACGOOGLE-01: the PKCE verifier is 32 random bytes in base64url: 43 characters, all unreserved.
P-MACGOOGLE-02: `judgeCallback` gives a code exactly when the scheme is ours, the state is this
                attempt's (exactly once), there is no error and exactly one non-empty code.
P-MACGOOGLE-03: `judgeTokenAnswer` takes a token exactly when every check holds (200, readable,
                Google's issuer, our client, the nonce when one was sent, unexpired, verified email).
P-MACGOOGLE-04: `judgeGridAnswer` opens a session exactly for 200/201 with a person's DID and the cookie.
P-MACGOOGLE-05: `GoogleFlow` over ANY list of steps: a session or a token is only ever the attempt in
                progress's, after its own code, and a step for another attempt changes nothing.
P-GOOGLE-01:   the Grid accepts a token's audience only when it is one of its non-empty client IDs.
-/
namespace MacGoogle

/-! ## P-MACGOOGLE-01 -/

/-- Unpadded base64 length of `n` bytes. -/
def b64len (n : Nat) : Nat := (4 * n + 2) / 3

def base64urlAlphabet : List Char :=
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toList

def unreserved : List Char :=
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~".toList

theorem verifier_length : b64len 32 = 43 ∧ 43 ≤ b64len 32 ∧ b64len 32 ≤ 128 := by decide

theorem verifier_alphabet : ∀ c ∈ base64urlAlphabet, c ∈ unreserved := by decide

/-- Standard base64 would not do: `+` and `/` are not unreserved (so the app must use base64url). -/
theorem plain_base64_not_unreserved : '+' ∉ unreserved ∧ '/' ∉ unreserved := by decide

/-! ## P-MACGOOGLE-02 — same branch order as `judgeCallback` -/

inductive Callback where
  | code | cancelled | denied | wrongState | malformed
  deriving DecidableEq

structure Redirect where
  present    : Bool   -- the sheet ended on a URL (false = closed)
  schemeOk   : Bool   -- our redirect scheme
  stateCount : Nat
  stateEq    : Bool   -- that state equals this attempt's
  hasError   : Bool
  codeCount  : Nat
  codeEmpty  : Bool

def judgeCallback (r : Redirect) : Callback :=
  if !r.present then .cancelled
  else if !r.schemeOk then .malformed
  else if !(r.stateCount == 1 && r.stateEq) then .wrongState
  else if r.hasError then .denied
  else if !(r.codeCount == 1 && !r.codeEmpty) then .malformed
  else .code

theorem code_iff (r : Redirect) :
    judgeCallback r = .code ↔
      (r.present = true ∧ r.schemeOk = true ∧ r.stateCount = 1 ∧ r.stateEq = true ∧
       r.hasError = false ∧ r.codeCount = 1 ∧ r.codeEmpty = false) := by
  cases hp : r.present <;> cases hs : r.schemeOk <;> cases he : r.stateEq <;> cases hr : r.hasError <;>
    cases hc : r.codeEmpty <;> by_cases h1 : r.stateCount = 1 <;> by_cases h2 : r.codeCount = 1 <;>
    simp [judgeCallback, hp, hs, he, hr, hc, h1, h2]

theorem wrong_state_never_code (r : Redirect) (h : r.stateEq = false) : judgeCallback r ≠ .code := by
  intro hc; have := (code_iff r).1 hc; simp [h] at this

/-! ## P-MACGOOGLE-03 -/

structure TokenChecks where
  status200 : Bool
  readable  : Bool
  issuerOk  : Bool
  audOk     : Bool
  nonceSent : Bool
  nonceEq   : Bool
  unexpired : Bool
  verified  : Bool

def judgeToken (t : TokenChecks) : Bool :=
  t.status200 && t.readable && t.issuerOk && t.audOk && (!t.nonceSent || t.nonceEq) && t.unexpired && t.verified

theorem token_ok_iff (t : TokenChecks) :
    judgeToken t = true ↔
      (t.status200 = true ∧ t.readable = true ∧ t.issuerOk = true ∧ t.audOk = true ∧
       (t.nonceSent = true → t.nonceEq = true) ∧ t.unexpired = true ∧ t.verified = true) := by
  cases t with
  | mk a b c d e f g h => cases a <;> cases b <;> cases c <;> cases d <;> cases e <;> cases f <;> cases g <;> cases h <;> simp [judgeToken]

theorem sign_in_needs_our_nonce (t : TokenChecks) (hs : t.nonceSent = true) (h : judgeToken t = true) : t.nonceEq = true :=
  ((token_ok_iff t).1 h).2.2.2.2.1 hs

/-! ## P-MACGOOGLE-04 -/

def judgeGrid (status : Nat) (humanDid cookie : Bool) : Bool :=
  (status == 200 || status == 201) && humanDid && cookie

theorem grid_ok_iff (status : Nat) (humanDid cookie : Bool) :
    judgeGrid status humanDid cookie = true ↔ ((status = 200 ∨ status = 201) ∧ humanDid = true ∧ cookie = true) := by
  cases humanDid <;> cases cookie <;> simp [judgeGrid]

/-! ## P-MACGOOGLE-05 — `GoogleFlow`, attempts as numbers -/

inductive Phase where
  | idle | waiting | exchanging | posting | signedIn | failed
  deriving DecidableEq

structure Flow where
  phase  : Phase
  cur    : Nat          -- 0 = no attempt
  exch   : Nat → Nat    -- times each attempt's code was taken
  tokFor : Nat          -- the attempt whose nonce the taken token carries
  via    : Nat

inductive Step where
  | start (a : Nat)                      -- a fresh attempt number
  | callback (a st : Nat)                -- redirect for attempt a carrying attempt st's state
  | close (a : Nat)
  | token (a n : Nat) (ok : Bool)        -- token for attempt a carrying attempt n's nonce
  | grid (a : Nat) (ok : Bool)
  | signOut

def step (f : Flow) : Step → Flow
  | .start a => if a = 0 ∨ f.exch a ≠ 0 then f else { f with phase := .waiting, cur := a, tokFor := 0, via := 0 }
  | .callback a st =>
      if f.phase = .waiting ∧ a = f.cur then
        if st = a then { f with phase := .exchanging, exch := fun x => if x = a then f.exch x + 1 else f.exch x }
        else { f with phase := .failed }
      else f
  | .close a => if f.phase = .waiting ∧ a = f.cur then { f with phase := .failed } else f
  | .token a n ok =>
      if f.phase = .exchanging ∧ a = f.cur then
        if ok ∧ n = a then { f with phase := .posting, tokFor := n } else { f with phase := .failed }
      else f
  | .grid a ok =>
      if f.phase = .posting ∧ a = f.cur then
        if ok then { f with phase := .signedIn, via := a } else { f with phase := .failed }
      else f
  | .signOut => { f with phase := .idle, cur := 0, tokFor := 0, via := 0 }

/-- The invariant TLC checks in verification/tla/MacGoogle.tla, here for every list of steps. -/
def Inv (f : Flow) : Prop :=
  (f.phase = .signedIn → f.cur ≠ 0 ∧ f.via = f.cur ∧ f.tokFor = f.cur ∧ f.exch f.cur = 1) ∧
  ((f.phase = .posting ∨ f.phase = .signedIn) → f.cur ≠ 0 ∧ f.tokFor = f.cur ∧ f.exch f.cur = 1) ∧
  ((f.phase = .exchanging) → f.cur ≠ 0 ∧ f.exch f.cur = 1) ∧
  ((f.phase = .waiting) → f.cur ≠ 0 ∧ f.exch f.cur = 0) ∧
  (f.phase = .idle → f.cur = 0 ∧ f.tokFor = 0 ∧ f.via = 0) ∧
  (∀ a, f.exch a ≤ 1)

def init : Flow := ⟨.idle, 0, fun _ => 0, 0, 0⟩

theorem inv_init : Inv init := by
  simp [Inv, init]

theorem inv_step (f : Flow) (s : Step) (h : Inv f) : Inv (step f s) := by
  obtain ⟨h1, h2, h3, h4, h5, h6⟩ := h
  cases s with
  | start a =>
    simp only [step]; split
    · exact ⟨h1, h2, h3, h4, h5, h6⟩
    · rename_i hc; simp only [not_or] at hc
      have he : f.exch a = 0 := Decidable.of_not_not hc.2
      refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp [hc.1, he]
  | callback a st =>
    simp only [step]; split
    · rename_i hw; obtain ⟨hwp, rfl⟩ := hw
      have hc := h4 hwp
      split
      · refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩ <;> simp [hc.1, hc.2]
        intro x; by_cases hx : x = f.cur
        · simp [hx, hc.2]
        · simp [hx, h6 x]
      · refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp
    · exact ⟨h1, h2, h3, h4, h5, h6⟩
  | close a =>
    simp only [step]; split
    · refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp
    · exact ⟨h1, h2, h3, h4, h5, h6⟩
  | token a n ok =>
    simp only [step]; split
    · rename_i hw; obtain ⟨hwp, rfl⟩ := hw
      have hc := h3 hwp
      split
      · rename_i hok; obtain ⟨-, rfl⟩ := hok
        refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp [hc.1, hc.2]
      · refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp
    · exact ⟨h1, h2, h3, h4, h5, h6⟩
  | grid a ok =>
    simp only [step]; split
    · rename_i hw; obtain ⟨hwp, rfl⟩ := hw
      have hc := h2 (Or.inl hwp)
      split
      · refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp [hc.1, hc.2.1, hc.2.2]
      · refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp
    · exact ⟨h1, h2, h3, h4, h5, h6⟩
  | signOut =>
    refine ⟨?_, ?_, ?_, ?_, ?_, h6⟩ <;> simp [step]

def run (f : Flow) : List Step → Flow
  | [] => f
  | s :: ss => run (step f s) ss

theorem inv_run (f : Flow) (ss : List Step) (h : Inv f) : Inv (run f ss) := by
  induction ss generalizing f with
  | nil => exact h
  | cons s ss ih => exact ih _ (inv_step f s h)

/-- Headline: after any steps at all, a session belongs to the attempt in progress, which took its own
    code exactly once and a token carrying its own nonce. -/
theorem session_from_current (ss : List Step) (h : (run init ss).phase = .signedIn) :
    let f := run init ss; f.cur ≠ 0 ∧ f.via = f.cur ∧ f.tokFor = f.cur ∧ f.exch f.cur = 1 :=
  (inv_run init ss inv_init).1 h

/-- A redirect for any attempt other than the one in progress changes nothing. -/
theorem stale_callback_noop (f : Flow) (a st : Nat) (h : a ≠ f.cur) : step f (.callback a st) = f := by
  simp [step, h]

theorem stale_token_noop (f : Flow) (a n : Nat) (ok : Bool) (h : a ≠ f.cur) : step f (.token a n ok) = f := by
  simp [step, h]

/-! ## P-GOOGLE-01 — the Grid's accepted audiences (website's ID and the app's native IDs) -/

def ours (ids : List String) (aud : String) : Bool := aud != "" && ids.contains aud

theorem no_ids_refuse (aud : String) : ours [] aud = false := by simp [ours]

theorem only_blank_ids_refuse (ids : List String) (h : ∀ i ∈ ids, i = "") (aud : String) : ours ids aud = false := by
  unfold ours
  by_cases ha : aud = ""
  · simp [ha]
  · simp [ha]; intro hm; exact ha (h aud hm)

theorem listed_accepted (ids : List String) (aud : String) (hm : aud ∈ ids) (hne : aud ≠ "") : ours ids aud = true := by
  simp [ours, hne]; exact hm

end MacGoogle

#print axioms MacGoogle.code_iff
#print axioms MacGoogle.token_ok_iff
#print axioms MacGoogle.grid_ok_iff
#print axioms MacGoogle.session_from_current
#print axioms MacGoogle.stale_callback_noop
#print axioms MacGoogle.only_blank_ids_refuse
#print axioms MacGoogle.verifier_alphabet
