import Std

namespace GoalBondEvidence

def eligible (age outcomes exchanges peers : Nat) (complete standing : Bool) : Prop :=
  1051200 ≤ age ∧ 12 ≤ outcomes ∧ 12 ≤ exchanges ∧ 3 ≤ peers ∧ complete = true ∧ standing = true

-- P-GOALBONDEVID-01: all approved thresholds and complete standing are necessary.
theorem eligible_all_thresholds (age outcomes exchanges peers : Nat) (complete standing : Bool)
    (h : eligible age outcomes exchanges peers complete standing) :
    1051200 ≤ age ∧ 12 ≤ outcomes ∧ 12 ≤ exchanges ∧ 3 ≤ peers ∧ complete = true ∧ standing = true := h

theorem one_tick_early (outcomes exchanges peers : Nat) (complete standing : Bool) :
    ¬ eligible 1051199 outcomes exchanges peers complete standing := by
  simp [eligible]

def pairs (sent received : Nat) : Nat := min sent received

-- P-GOALBONDEVID-02: each reciprocal pair uses one distinct receipt per direction.
theorem pair_uses_both (sent received : Nat) : pairs sent received ≤ sent ∧ pairs sent received ≤ received := by
  exact ⟨Nat.min_le_left _ _, Nat.min_le_right _ _⟩

def addReceipt (receipts : List Nat) (id : Nat) : List Nat :=
  if receipts.contains id then receipts else id :: receipts

theorem replay_no_new_receipt (receipts : List Nat) (id : Nat) (h : receipts.contains id = true) :
    addReceipt receipts id = receipts := by
  simp only [addReceipt, h, ite_true]

end GoalBondEvidence
