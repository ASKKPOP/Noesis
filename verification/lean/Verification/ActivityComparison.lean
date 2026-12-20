namespace ActivityComparison

-- P-ACTCOMPARE-01 and P-ACTCOMPARE-02: observation gate determines age.
def ageStep (age : Nat) (fresh paused blocked : Bool) : Nat :=
 if !fresh || paused then age else if blocked then 0 else age+1

theorem duplicate_keeps_age (age : Nat) (paused blocked : Bool) : ageStep age false paused blocked = age := by simp [ageStep]
theorem pause_keeps_age (age : Nat) (fresh blocked : Bool) : ageStep age fresh true blocked = age := by cases fresh <;> simp [ageStep]

-- P-ACTCOMPARE-03: an exact processed receipt cannot consume an additional slot.
def receiptSlot (slots : Nat) (seen verified : Bool) : Nat :=
 if seen || !verified then slots else slots+1

theorem replay_no_slot (slots : Nat) (verified : Bool) : receiptSlot slots true verified = slots := by simp [receiptSlot]
theorem missing_no_slot (slots : Nat) (seen : Bool) : receiptSlot slots seen false = slots := by simp [receiptSlot]
#print axioms duplicate_keeps_age
#print axioms pause_keeps_age
#print axioms replay_no_slot
#print axioms missing_no_slot
end ActivityComparison
