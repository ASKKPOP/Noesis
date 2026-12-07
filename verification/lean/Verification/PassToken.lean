/-
Visitor passes as opaque ids (D-PQC-05, 2026-12-06): P-PASS-01, P-PASS-02, P-PASS-03.

  grid/src/immigration/pass.ts  `verifyPass`, `revokePass`

A token is a pass id and a secret; the row for the id keeps the hash of the token, modelled as the
secret itself (SHA-256 collision and preimage resistance are assumed). `verify` is `verifyPass`
without its I/O, the token shape check and the Grid check folded into `wf`. Interleavings over
time are the TLA+ spec verification/tla/PassToken.tla; the property tests run the real code.
-/

namespace PassToken

variable {Pid Sec Did : Type} [DecidableEq Pid] [DecidableEq Sec]

structure Row (Sec Did : Type) where
  hash : Option Sec      -- none: issued before D-PQC-05
  did : Did
  exp : Nat
  revoked : Bool

abbrev Store (Pid Sec Did : Type) := Pid → Option (Row Sec Did)

/-- `verifyPass`: the DID of a live row whose hash is the token's. -/
def verify (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat) : Option Did :=
  match s p with
  | some r => if r.hash = some x ∧ r.revoked = false ∧ now < r.exp then some r.did else none
  | none => none

/-- `revokePass`. -/
def revoke (s : Store Pid Sec Did) (p : Pid) : Store Pid Sec Did :=
  fun q => if q = p then (s q).map (fun r => { r with revoked := true }) else s q

omit [DecidableEq Pid] in
/-- P-PASS-01/02: an accepted token is the one stored for that id, its row is live, and the DID
    returned is the row's. -/
theorem verify_sound (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat) (d : Did)
    (h : verify s p x now = some d) :
    ∃ r, s p = some r ∧ r.hash = some x ∧ r.revoked = false ∧ now < r.exp ∧ r.did = d := by
  unfold verify at h
  cases hs : s p with
  | none => simp [hs] at h
  | some r =>
    simp only [hs] at h
    by_cases hc : r.hash = some x ∧ r.revoked = false ∧ now < r.exp
    · simp only [hc, and_self, if_true, Option.some.injEq] at h
      exact ⟨r, rfl, hc.1, hc.2.1, hc.2.2, h⟩
    · simp [hc] at h

omit [DecidableEq Pid] in
/-- P-PASS-01: any other secret for the same id is refused (a guessed, tampered or spliced token). -/
theorem other_secret_refused (s : Store Pid Sec Did) (p : Pid) (x y : Sec) (now : Nat) (r : Row Sec Did)
    (hs : s p = some r) (hr : r.hash = some x) (hxy : y ≠ x) : verify s p y now = none := by
  simp [verify, hs, hr, Ne.symm hxy]

omit [DecidableEq Pid] in
/-- P-PASS-01: a pass issued before D-PQC-05 (no hash) opens for no token. -/
theorem legacy_refused (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat) (r : Row Sec Did)
    (hs : s p = some r) (hr : r.hash = none) : verify s p x now = none := by
  simp [verify, hs, hr]

omit [DecidableEq Pid] in
/-- P-PASS-01: an id with no row is refused. -/
theorem unknown_refused (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat)
    (hs : s p = none) : verify s p x now = none := by
  simp [verify, hs]

omit [DecidableEq Pid] in
/-- P-PASS-01: an expired pass is refused. -/
theorem expired_refused (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat) (r : Row Sec Did)
    (hs : s p = some r) (he : r.exp ≤ now) : verify s p x now = none := by
  simp [verify, hs, Nat.not_lt.mpr he]

/-- P-PASS-03: a revoked pass is refused at once. -/
theorem revoke_ends (s : Store Pid Sec Did) (p : Pid) (x : Sec) (now : Nat) :
    verify (revoke s p) p x now = none := by
  unfold verify revoke
  cases hs : s p <;> simp [hs]

/-- P-PASS-03: revoking one pass leaves every other pass exactly as it was. -/
theorem revoke_other (s : Store Pid Sec Did) (p q : Pid) (x : Sec) (now : Nat) (hq : q ≠ p) :
    verify (revoke s p) q x now = verify s q x now := by
  simp [verify, revoke, hq]

end PassToken
