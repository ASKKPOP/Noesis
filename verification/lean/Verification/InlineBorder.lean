/-
  P-IMMINLINE-01 — inline border DID entry on gated pages (audit C8, 2026-12-11).
  Model of the inline border classifier in the dashboard.

  A gated page lets the person show their DID directly (posting `portal_session` to the border route) without
  having to open `/map` and the 3D orbital view first. It enters (reloading the page) if and only if
  the border answers HTTP 200 with `citizen` or a `visitor` pass expiring strictly after `now`;
  asks for Portal sign-in iff HTTP 401 `portal_session_required`; and never distinguishes `frozen`
  from `exiled` in the refusal line shown to the person.
-/
namespace InlineBorder

inductive Reason where
  | unknownDid | frozen | exiled | foreignUnconfirmed | notPermitted | lookupFailed | badProof
  deriving DecidableEq, Repr

inductive Body where
  | citizen
  | visitor (expiresAt : Nat)
  | sessionRequired
  | refused (r : Reason)
  | other
  deriving DecidableEq, Repr

inductive Msg where
  | signin
  | unknownDid | notNow | foreign | priv | lookup | proof
  | borderError
  deriving DecidableEq, Repr

inductive Outcome where
  | admitted
  | blocked (m : Msg)
  deriving DecidableEq, Repr

def reasonMsg : Reason → Msg
  | .unknownDid => .unknownDid
  | .frozen => .notNow
  | .exiled => .notNow
  | .foreignUnconfirmed => .foreign
  | .notPermitted => .priv
  | .lookupFailed => .lookup
  | .badProof => .proof

theorem reasonMsg_ne_signin (r : Reason) : reasonMsg r ≠ .signin := by
  cases r <;> decide

def decideAdmit (status : Nat) (body : Body) (now : Nat) : Outcome :=
  match body with
  | .citizen => if status = 200 then .admitted else .blocked .borderError
  | .visitor exp => if status = 200 ∧ now < exp then .admitted else .blocked .borderError
  | .sessionRequired => if status = 401 then .blocked .signin else .blocked .borderError
  | .refused r => if 400 ≤ status then .blocked (reasonMsg r) else .blocked .borderError
  | .other => .blocked .borderError

/-- P-IMMINLINE-01: the page reloads as admitted iff HTTP 200 with citizen or a live visitor pass. -/
theorem admitted_iff (status : Nat) (body : Body) (now : Nat) :
    decideAdmit status body now = .admitted ↔
      status = 200 ∧ (body = .citizen ∨ ∃ exp, body = .visitor exp ∧ now < exp) := by
  cases body with
  | citizen =>
    by_cases hs : status = 200 <;> simp [decideAdmit, hs]
  | visitor exp =>
    by_cases hs : status = 200 <;> by_cases hlt : now < exp <;> simp [decideAdmit, hs, hlt]
  | sessionRequired =>
    by_cases hs : status = 401 <;> simp [decideAdmit, hs]
  | refused r =>
    by_cases hs : 400 ≤ status <;> simp [decideAdmit, hs]
  | other =>
    simp [decideAdmit]

/-- P-IMMINLINE-01: the sign-in link is offered iff HTTP 401 `portal_session_required`. -/
theorem signin_iff (status : Nat) (body : Body) (now : Nat) :
    decideAdmit status body now = .blocked .signin ↔ status = 401 ∧ body = .sessionRequired := by
  cases body with
  | citizen =>
    by_cases hs : status = 200 <;> simp [decideAdmit, hs]
  | visitor exp =>
    by_cases hs : status = 200 <;> by_cases hlt : now < exp <;> simp [decideAdmit, hs, hlt]
  | sessionRequired =>
    by_cases hs : status = 401 <;> simp [decideAdmit, hs]
  | refused r =>
    by_cases hs : 400 ≤ status <;> simp [decideAdmit, hs, reasonMsg_ne_signin]
  | other =>
    simp [decideAdmit]

/-- P-IMMINLINE-01: frozen and exiled produce the exact same user-facing outcome (no sanction leak). -/
theorem sanction_indistinguishable (status : Nat) (now : Nat) :
    decideAdmit status (.refused .frozen) now = decideAdmit status (.refused .exiled) now := by
  simp [decideAdmit, reasonMsg]

end InlineBorder

#print axioms InlineBorder.admitted_iff
#print axioms InlineBorder.signin_iff
#print axioms InlineBorder.sanction_indistinguishable
