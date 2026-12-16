namespace ActivityWindow

def bucket (age : Int) (count width : Nat) : Option Nat :=
  if 0 ≤ age ∧ age < ↑(count * width) then
    some (count - 1 - age.toNat / width)
  else none

-- P-ACTIVITY-01. Units may be seconds or finer integral ticks.
theorem rolling_bucket (age : Int) (count width i : Nat) (hw : 0 < width) :
    bucket age count width = some i ↔
      0 ≤ age ∧ age < ↑(count * width) ∧ i + 1 + age.toNat / width = count := by
  unfold bucket
  split
  · rename_i h
    have hlt : age.toNat / width < count := (Nat.div_lt_iff_lt_mul hw).mpr (by omega)
    simp only [Option.some.injEq]
    omega
  · simp_all

inductive Status where
  | stopped | stopping | tool | replying | background | idle
  deriving DecidableEq

def live (running reply stop tool background : Bool) : Status :=
  if !running then .stopped
  else if reply then
    if stop then .stopping else if tool then .tool else .replying
  else if background then .background else .idle

-- P-ACTIVITY-02. No history or chart state enters the live decision.
theorem live_priority (running reply stop tool background : Bool) :
    live running reply stop tool background =
      (if !running then Status.stopped
       else if reply && stop then .stopping
       else if reply && tool then .tool
       else if reply then .replying
       else if background then .background else .idle) := by
  cases running <;> cases reply <;> cases stop <;> cases tool <;> cases background <;> decide

#print axioms rolling_bucket
#print axioms live_priority

end ActivityWindow
