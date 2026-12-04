/-
A donation to a Type B treasury is the donor's own wei (2026-12-04, D-MONEY-01: no internal mint).
P-DONATE-01, -02, -03.

  grid/src/typeb/donation.ts   `planDonation`

Same branch order as the code: refuse when the donor holds less than the amount; otherwise the
donor pays the amount, the treasury receives it, and a dormant treasury that now reaches the
revival threshold becomes active. Wei is a natural number (no account is negative). The amount
is positive (the code throws on anything else). Nothing is bounded.
-/

namespace Donation

inductive Status where
  | active
  | lowPower
  | dormant
  deriving DecidableEq

structure Plan where
  donorAfter : Nat
  treasuryAfter : Nat
  status : Status
  revived : Bool

def revives (st : Status) (treasuryAfter threshold : Nat) : Bool :=
  st == .dormant && decide (threshold ≤ treasuryAfter)

/-- `planDonation`: `none` is `{ ok: false, reason: 'insufficient_balance' }`. -/
def plan (donor treasury : Nat) (st : Status) (amount threshold : Nat) : Option Plan :=
  if donor < amount then none
  else
    let t := treasury + amount
    let r := revives st t threshold
    some { donorAfter := donor - amount, treasuryAfter := t,
           status := if r then .active else st, revived := r }

/-- P-DONATE-01: an accepted donation creates and destroys no wei: donor + treasury is unchanged. -/
theorem conserves (donor treasury amount threshold : Nat) (st : Status) (p : Plan)
    (h : plan donor treasury st amount threshold = some p) :
    p.donorAfter + p.treasuryAfter = donor + treasury := by
  unfold plan at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    simp only
    omega

/-- P-DONATE-02: the donation is refused exactly when the donor holds less than the amount. -/
theorem refused_iff (donor treasury amount threshold : Nat) (st : Status) :
    plan donor treasury st amount threshold = none ↔ donor < amount := by
  unfold plan
  split <;> simp_all

/-- P-DONATE-02: an accepted donation never takes more than the donor holds. -/
theorem covered (donor treasury amount threshold : Nat) (st : Status) (p : Plan)
    (h : plan donor treasury st amount threshold = some p) :
    amount ≤ donor ∧ p.donorAfter + amount = donor := by
  unfold plan at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    simp only
    omega

/-- P-DONATE-03: the treasury receives exactly the amount. -/
theorem exact (donor treasury amount threshold : Nat) (st : Status) (p : Plan)
    (h : plan donor treasury st amount threshold = some p) :
    p.treasuryAfter = treasury + amount := by
  unfold plan at h
  split at h
  · cases h
  · cases h; rfl

/-- P-DONATE-03: revived exactly when the treasury was dormant and now reaches the threshold;
then it is active, and otherwise its status is unchanged. -/
theorem revival (donor treasury amount threshold : Nat) (st : Status) (p : Plan)
    (h : plan donor treasury st amount threshold = some p) :
    (p.revived = true ↔ st = .dormant ∧ threshold ≤ treasury + amount) ∧
    p.status = (if p.revived then .active else st) := by
  unfold plan at h
  split at h
  · cases h
  · cases h
    refine ⟨?_, rfl⟩
    simp [revives]

end Donation

#print axioms Donation.conserves
#print axioms Donation.refused_iff
#print axioms Donation.covered
#print axioms Donation.exact
#print axioms Donation.revival
