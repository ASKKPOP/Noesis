import Std

namespace GoalBondLifetime

def policeLifetime (execution lastBoot lifetime : Nat) : Option Nat :=
  if 1 ≤ execution ∧ execution ≤ lastBoot ∧ lastBoot ≤ lifetime then
    some (lifetime - lastBoot + execution) else none

-- P-GOALBONDCLK-01: a reboot offset does not affect elapsed time within the evidenced boot.
theorem map_boot (offset execution lastBoot : Nat) (h : 1 ≤ execution ∧ execution ≤ lastBoot) :
    policeLifetime execution lastBoot (offset + lastBoot) = some (offset + execution) := by
  have hle : lastBoot ≤ offset + lastBoot := by omega
  simp [policeLifetime,h.1,h.2,hle]

theorem elapsed_boot (offset execution lastBoot : Nat) (h : execution ≤ lastBoot) :
    offset + lastBoot - (offset + execution) = lastBoot - execution := by omega

theorem reject_zero (lastBoot lifetime : Nat) : policeLifetime 0 lastBoot lifetime = none := by
  simp [policeLifetime]

def requiredDutyRound (boot : Nat) : Prop := 0 < boot ∧ boot % 60 = 0

-- P-GOALBONDCLK-02: no assessment is inferred before the boot-cadenced driver fires.
theorem no_early_assessment (boot : Nat) (h : boot < 60) : ¬ requiredDutyRound boot := by
  unfold requiredDutyRound
  rw [Nat.mod_eq_of_lt h]
  omega

def assessmentRequired (boot : Nat) (recorded : Bool) : Prop := requiredDutyRound boot ∨ recorded = true

theorem recorded_assessment_required (boot : Nat) : assessmentRequired boot true := by
  exact Or.inr rfl

def freshCommit (request evidence commit : Nat) : Prop := request = evidence ∧ request = commit

-- P-GOALBONDCLK-03: any change of lifetime prevents an unchanged-snapshot commit.
theorem fresh_commit_requires_snapshot (request evidence commit : Nat) (h : freshCommit request evidence commit) :
    request = evidence ∧ request = commit := h

theorem advanced_commit_refused (request commit : Nat) (h : request < commit) : ¬ freshCommit request request commit := by
  unfold freshCommit
  omega

end GoalBondLifetime
