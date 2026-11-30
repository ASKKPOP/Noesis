/-
Model of foreign passport confirmation (D-V3-48, design §5.3), `grid/src/immigration/foreign.ts`:

  `decideForeign`            → `decide`   (same branch order: no answer, grid, in force, kind)
  `createForeignConfirmer`   → `confirm`  (the passport DID must name the claimed kind first)

`answer = none` stands for every way the issuer gives no usable answer: not on the Portal's Grid
list, the list itself failing, a timeout, a network error, a non-200 status, a body over 4 KiB, a malformed body
(`parseCitizenAnswer` returns null). `inForce` is the issuing Grid's own verdict (Area A's `isInForce`:
active and not frozen); this model takes it as given. Grid names are compared by `same` (the code: lower-case
equality); the theorems hold for any `same`. Nothing is bounded. The caller's sequence (the
border's Admit over time) is modelled in B5 (`verification/tla/Immigration.tla`).
-/

namespace ForeignConfirm

inductive Kind where
  | nous | human
  deriving DecidableEq

/-- `CitizenAnswer`: what the issuing Grid said, once its body was checked. -/
structure Answer where
  grid : String
  inForce : Bool
  kind : Option Kind

inductive Reason where
  | issuerUnreachable | notCitizen | mismatch
  deriving DecidableEq

inductive Result where
  | ok (grid : String) (kind : Kind)
  | refused (reason : Reason)
  deriving DecidableEq

/-- `decideForeign`. -/
def decide (same : String → String → Bool) (claimedGrid : String) (claimedKind : Kind) :
    Option Answer → Result
  | none => .refused .issuerUnreachable
  | some a =>
      if same a.grid claimedGrid = false then .refused .mismatch
      else if a.inForce = false then .refused .notCitizen
      else if a.kind ≠ some claimedKind then .refused .mismatch
      else .ok claimedGrid claimedKind

/-- `confirm`: `didKind` is `passportKindOf(existenceDid)`. -/
def confirm (same : String → String → Bool) (didKind : Option Kind) (claimedGrid : String)
    (claimedKind : Kind) (answer : Option Answer) : Result :=
  if didKind ≠ some claimedKind then .refused .mismatch
  else decide same claimedGrid claimedKind answer

/-- P-IMM-02: a confirmation is `ok` only when the issuing Grid answered, for the claimed Grid,
`in_force = true` with the same kind as claimed, and the passport itself names that kind; the
result then names exactly the claimed Grid and kind. -/
theorem ok_only_if (same : String → String → Bool) (didKind : Option Kind) (claimedGrid : String)
    (claimedKind : Kind) (answer : Option Answer) (g : String) (k : Kind)
    (h : confirm same didKind claimedGrid claimedKind answer = .ok g k) :
    ∃ a, answer = some a ∧ a.inForce = true ∧ a.kind = some claimedKind
      ∧ same a.grid claimedGrid = true ∧ didKind = some claimedKind
      ∧ g = claimedGrid ∧ k = claimedKind := by
  unfold confirm at h
  by_cases hd : didKind = some claimedKind
  · simp only [hd, ne_eq, not_true_eq_false, if_false] at h
    cases answer with
    | none => simp [decide] at h
    | some a =>
        unfold decide at h
        by_cases hs : same a.grid claimedGrid = false
        · simp [hs] at h
        · by_cases hi : a.inForce = false
          · simp [hs, hi] at h
          · by_cases hk : a.kind = some claimedKind
            · simp [hs, hi, hk] at h
              obtain ⟨rfl, rfl⟩ := h
              refine ⟨a, rfl, ?_, hk, ?_, hd, rfl, rfl⟩
              · simpa using hi
              · simpa using hs
            · simp [hs, hi, hk] at h
  · simp [hd] at h

/-- P-IMM-02: no answer from the issuer (unlisted, unreachable, timed out, malformed) never confirms. -/
theorem no_answer_refuses (same : String → String → Bool) (didKind : Option Kind)
    (claimedGrid : String) (claimedKind : Kind) :
    confirm same didKind claimedGrid claimedKind none = .refused .mismatch
      ∨ confirm same didKind claimedGrid claimedKind none = .refused .issuerUnreachable := by
  unfold confirm
  by_cases hd : didKind = some claimedKind
  · right; simp [hd, decide]
  · left; simp [hd]

/-- P-IMM-02: a citizenship that is not in force is refused, whatever else the answer says. -/
theorem not_in_force_refuses (same : String → String → Bool) (didKind : Option Kind)
    (claimedGrid : String) (claimedKind : Kind) (a : Answer) (hi : a.inForce = false) (g : String) (k : Kind) :
    confirm same didKind claimedGrid claimedKind (some a) ≠ .ok g k := by
  intro h
  obtain ⟨b, hb, hin, -⟩ := ok_only_if same didKind claimedGrid claimedKind (some a) g k h
  cases hb
  simp [hi] at hin

/-- P-IMM-02 (the other direction, so the check is not vacuous): when the passport names the
claimed kind and the issuer answers for the claimed Grid, in force, with that kind, it confirms. -/
theorem ok_if (same : String → String → Bool) (claimedGrid : String) (claimedKind : Kind) (a : Answer)
    (hs : same a.grid claimedGrid = true) (hin : a.inForce = true) (hk : a.kind = some claimedKind) :
    confirm same (some claimedKind) claimedGrid claimedKind (some a) = .ok claimedGrid claimedKind := by
  simp [confirm, decide, hs, hin, hk]

#print axioms ok_only_if
#print axioms no_answer_refuses
#print axioms not_in_force_refuses
#print axioms ok_if

end ForeignConfirm
