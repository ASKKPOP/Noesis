/-
Portal sessions as opaque ids (D-PQC-04, 2026-12-06): P-SESSION-01, P-SESSION-02, P-SESSION-03.

  grid/src/api/portal/session-store.ts  `createSession`, `readSession`, `revokeSession`

The table maps a token (by its SHA-256, modelled as the token itself: collision resistance is
assumed) to a row with the claims and the end time. `read` is `readSession` without its I/O: a
malformed token is refused before the lookup, and a row is live only while `now < exp`. The
interleavings over time are the TLA+ spec verification/tla/PortalSession.tla; the property tests
run the real code.
-/

namespace PortalSession

variable {Tok C : Type} [DecidableEq Tok]

structure Row (C : Type) where
  claims : C
  exp : Nat

abbrev Store (Tok C : Type) := Tok → Option (Row C)

/-- `readSession`: `wf` is the token shape check (`ps1_` + 43 base64url characters). -/
def read (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (now : Nat) : Option C :=
  if wf t then
    match s t with
    | some r => if now < r.exp then some r.claims else none
    | none => none
  else none

/-- `createSession`: a row for a fresh token. -/
def create (s : Store Tok C) (t : Tok) (c : C) (exp : Nat) : Store Tok C :=
  fun u => if u = t then some ⟨c, exp⟩ else s u

/-- `revokeSession`. -/
def revoke (s : Store Tok C) (t : Tok) : Store Tok C :=
  fun u => if u = t then none else s u

omit [DecidableEq Tok] in
/-- P-SESSION-01: an accepted token is well formed, has a row, and has not ended. -/
theorem read_sound (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (now : Nat) (c : C)
    (h : read wf s t now = some c) :
    wf t = true ∧ ∃ r, s t = some r ∧ now < r.exp ∧ r.claims = c := by
  unfold read at h
  by_cases hw : wf t = true
  · simp only [hw, if_true] at h
    refine ⟨hw, ?_⟩
    cases hs : s t with
    | none => simp [hs] at h
    | some r =>
      simp only [hs] at h
      by_cases hn : now < r.exp
      · simp only [hn, if_true, Option.some.injEq] at h
        exact ⟨r, rfl, hn, h⟩
      · simp [hn] at h
  · simp [hw] at h

omit [DecidableEq Tok] in
/-- P-SESSION-01: a token with no row is refused (one this Grid never made, or one removed). -/
theorem unknown_refused (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (now : Nat)
    (h : s t = none) : read wf s t now = none := by
  unfold read; split <;> simp [h]

omit [DecidableEq Tok] in
/-- P-SESSION-01: a session is refused from its end time on. -/
theorem expired_refused (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (r : Row C) (now : Nat)
    (h : s t = some r) (he : r.exp ≤ now) : read wf s t now = none := by
  unfold read
  split
  · simp [h, Nat.not_lt.mpr he]
  · rfl

omit [DecidableEq Tok] in
/-- P-SESSION-01: a malformed token is refused whatever the table holds. -/
theorem malformed_refused (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (now : Nat)
    (h : wf t = false) : read wf s t now = none := by
  simp [read, h]

/-- P-SESSION-02: a new session reads back exactly its claims until it ends. -/
theorem create_read (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (c : C) (exp now : Nat)
    (hw : wf t = true) (hn : now < exp) : read wf (create s t c exp) t now = some c := by
  simp [read, create, hw, hn]

/-- P-SESSION-02: making a session changes no other session's reading. -/
theorem create_other (wf : Tok → Bool) (s : Store Tok C) (t u : Tok) (c : C) (exp now : Nat)
    (hu : u ≠ t) : read wf (create s t c exp) u now = read wf s u now := by
  simp [read, create, hu]

/-- P-SESSION-03: a signed-out session is refused at once. -/
theorem revoke_ends (wf : Tok → Bool) (s : Store Tok C) (t : Tok) (now : Nat) :
    read wf (revoke s t) t now = none :=
  unknown_refused wf _ t now (by simp [revoke])

/-- P-SESSION-03: signing out one session leaves every other exactly as it was. -/
theorem revoke_other (wf : Tok → Bool) (s : Store Tok C) (t u : Tok) (now : Nat)
    (hu : u ≠ t) : read wf (revoke s t) u now = read wf s u now := by
  simp [read, revoke, hu]

/-- The old behaviour, sign-out clearing only the browser's cookie, keeps the session readable:
    `revoke_ends` fails for it (why P-SESSION-03 needed the store). -/
theorem cookie_only_signout_keeps_session (wf : Tok → Bool) (t : Tok) (c : C) (exp now : Nat)
    (hw : wf t = true) (hn : now < exp) :
    read wf (create (fun _ => none) t c exp) t now ≠ none := by
  simp [read, create, hw, hn]

end PortalSession
