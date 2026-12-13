/-
OrbitalObjectStore one-time contract consumption and fail-closed skill gate.
P-ORBITAL-01, P-ORBITAL-02.

  grid/src/economy/orbital-object-store.ts
  grid/src/db/schema.ts (migration v113: orbital_object_upgrades)
-/

namespace OrbitalUpgradeGuards

abbrev ContractId := Nat
abbrev ObjectId := Nat

structure StoreState where
  settled : List ContractId
  createdBy : List (ContractId × ObjectId)
  upgradedBy : List (ContractId × ObjectId)
  levels : ObjectId → Nat

def isSettled (s : StoreState) (c : ContractId) : Bool :=
  s.settled.contains c

def isUsedForCreate (s : StoreState) (c : ContractId) : Bool :=
  s.createdBy.any (fun p => p.1 == c)

def isUsedForUpgrade (s : StoreState) (c : ContractId) : Bool :=
  s.upgradedBy.any (fun p => p.1 == c)

def isConsumed (s : StoreState) (c : ContractId) : Bool :=
  isUsedForCreate s c || isUsedForUpgrade s c

def upgradeCountFor (s : StoreState) (o : ObjectId) : Nat :=
  (s.upgradedBy.filter (fun p => p.2 == o)).length

def createFromContract
    (s : StoreState) (c : ContractId) (o : ObjectId) (physicsOk : Bool) :
    Option StoreState :=
  if isSettled s c && (s.levels o == 0) && !isUsedForCreate s c && !isUsedForUpgrade s c && physicsOk then
    some { s with
      createdBy := (c, o) :: s.createdBy
      levels := fun x => if x == o then 1 else s.levels x }
  else
    none

def upgradeFromContract
    (s : StoreState) (c : ContractId) (o : ObjectId)
    (hasAudit : Bool) (holdsSkill : Bool) (physicsOk : Bool) :
    Option StoreState :=
  if isSettled s c && (s.levels o > 0) && hasAudit && holdsSkill && physicsOk &&
      !isUsedForCreate s c && !isUsedForUpgrade s c then
    some { s with
      upgradedBy := (c, o) :: s.upgradedBy
      levels := fun x => if x == o then s.levels o + 1 else s.levels x }
  else
    none

/-- Well-formedness invariant: every active object's level equals 1 plus the number
    of distinct contracts consumed to upgrade it, and no contract appears twice
    across `createdBy` and `upgradedBy`. -/
def LevelInvariant (s : StoreState) : Prop :=
  ∀ o : ObjectId,
    (s.levels o = 0 ∧ upgradeCountFor s o = 0) ∨
    (s.levels o = 1 + upgradeCountFor s o)

def DistinctContracts (s : StoreState) : Prop :=
  (s.createdBy.map Prod.fst).Nodup ∧
  (s.upgradedBy.map Prod.fst).Nodup ∧
  ∀ c, c ∈ s.createdBy.map Prod.fst → c ∉ s.upgradedBy.map Prod.fst

/-- P-ORBITAL-01: `createFromContract` always rejects a contract already consumed by create or upgrade. -/
theorem create_rejects_consumed (s : StoreState) (c : ContractId) (o : ObjectId) (physicsOk : Bool)
    (hUsed : isConsumed s c = true) :
    createFromContract s c o physicsOk = none := by
  unfold isConsumed at hUsed
  unfold createFromContract
  cases hC : isUsedForCreate s c <;> cases hU : isUsedForUpgrade s c <;> simp_all

/-- P-ORBITAL-01: `upgradeFromContract` always rejects a contract already consumed by create or upgrade. -/
theorem upgrade_rejects_consumed (s : StoreState) (c : ContractId) (o : ObjectId)
    (hasAudit holdsSkill physicsOk : Bool)
    (hUsed : isConsumed s c = true) :
    upgradeFromContract s c o hasAudit holdsSkill physicsOk = none := by
  unfold isConsumed at hUsed
  unfold upgradeFromContract
  cases hC : isUsedForCreate s c <;> cases hU : isUsedForUpgrade s c <;> simp_all

/-- P-ORBITAL-01: a contract used to create an orbital object cannot be reused to upgrade any object. -/
theorem create_then_upgrade_rejected (s s' : StoreState) (c : ContractId) (o o' : ObjectId)
    (physicsOk hasAudit holdsSkill physicsOk' : Bool)
    (hCreate : createFromContract s c o physicsOk = some s') :
    upgradeFromContract s' c o' hasAudit holdsSkill physicsOk' = none := by
  unfold createFromContract at hCreate
  split at hCreate
  · cases hCreate
    apply upgrade_rejects_consumed
    simp [isConsumed, isUsedForCreate]
  · contradiction

/-- P-ORBITAL-01: a contract used to upgrade an orbital object cannot be replayed for another upgrade. -/
theorem upgrade_then_upgrade_rejected (s s' : StoreState) (c : ContractId) (o o' : ObjectId)
    (hasAudit holdsSkill physicsOk hasAudit' holdsSkill' physicsOk' : Bool)
    (hUp : upgradeFromContract s c o hasAudit holdsSkill physicsOk = some s') :
    upgradeFromContract s' c o' hasAudit' holdsSkill' physicsOk' = none := by
  unfold upgradeFromContract at hUp
  split at hUp
  · cases hUp
    apply upgrade_rejects_consumed
    simp [isConsumed, isUsedForUpgrade]
  · contradiction

/-- P-ORBITAL-01: a contract used to upgrade an orbital object cannot be reused to create an object. -/
theorem upgrade_then_create_rejected (s s' : StoreState) (c : ContractId) (o o' : ObjectId)
    (hasAudit holdsSkill physicsOk physicsOk' : Bool)
    (hUp : upgradeFromContract s c o hasAudit holdsSkill physicsOk = some s') :
    createFromContract s' c o' physicsOk' = none := by
  unfold upgradeFromContract at hUp
  split at hUp
  · cases hUp
    apply create_rejects_consumed
    simp [isConsumed, isUsedForUpgrade]
  · contradiction

/-- P-ORBITAL-01: `upgradeFromContract` preserves `LevelInvariant` (level increases by +1 only with a fresh upgrade entry). -/
theorem upgrade_preserves_level_invariant (s s' : StoreState) (c : ContractId) (o : ObjectId)
    (hasAudit holdsSkill physicsOk : Bool)
    (hInv : LevelInvariant s)
    (hUp : upgradeFromContract s c o hasAudit holdsSkill physicsOk = some s') :
    LevelInvariant s' := by
  unfold upgradeFromContract at hUp
  split at hUp
  · rename_i hCond
    cases hUp
    intro x
    have hPos : s.levels o > 0 := by
      simp only [Bool.and_eq_true, decide_eq_true_eq] at hCond
      exact hCond.1.1.1.1.1.2
    by_cases hEq : x = o
    · subst hEq
      right
      rcases hInv x with ⟨hZero, _⟩ | hLv
      · omega
      · simp [upgradeCountFor, hLv]
        omega
    · have hNeq : (x == o) = false := beq_false_of_ne hEq
      have hNeq' : (o == x) = false := beq_false_of_ne (Ne.symm hEq)
      have hCntEq : (List.filter (fun p : ContractId × ObjectId => p.2 == x) ((c, o) :: s.upgradedBy)).length = upgradeCountFor s x := by
        simp [upgradeCountFor, hNeq']
      rcases hInv x with ⟨hZero, hCnt⟩ | hLv
      · left
        refine ⟨by simp [hNeq, hZero], ?_⟩
        dsimp [upgradeCountFor]
        rw [hCntEq, hCnt]
      · right
        dsimp [upgradeCountFor]
        rw [hCntEq]
        simp [hNeq, hLv]
  · contradiction

/-- P-ORBITAL-01: `createFromContract` preserves `LevelInvariant`. -/
theorem create_preserves_level_invariant (s s' : StoreState) (c : ContractId) (o : ObjectId)
    (physicsOk : Bool)
    (hInv : LevelInvariant s)
    (hCreate : createFromContract s c o physicsOk = some s') :
    LevelInvariant s' := by
  unfold createFromContract at hCreate
  split at hCreate
  · rename_i hCond
    cases hCreate
    intro x
    have hZeroO : s.levels o = 0 := by
      simp only [Bool.and_eq_true, beq_iff_eq] at hCond
      exact hCond.1.1.1.2
    by_cases hEq : x = o
    · subst hEq
      right
      rcases hInv x with ⟨_, hCnt⟩ | hLv
      · have hU : upgradeCountFor { s with createdBy := (c, x) :: s.createdBy, levels := fun x_1 => if x_1 == x then 1 else s.levels x_1 } x = upgradeCountFor s x := rfl
        rw [hU, hCnt]
        simp
      · omega
    · have hNeq : (x == o) = false := beq_false_of_ne hEq
      rcases hInv x with ⟨hZero, hCnt⟩ | hLv
      · left
        exact ⟨by simp [hNeq, hZero], hCnt⟩
      · right
        change (if x == o then 1 else s.levels x) = 1 + upgradeCountFor s x
        simp [hNeq, hLv]
  · contradiction

/-- P-ORBITAL-02: `upgradeFromContract` fails closed when the audit chain is unavailable. -/
theorem upgrade_fails_closed_without_audit (s : StoreState) (c : ContractId) (o : ObjectId)
    (holdsSkill physicsOk : Bool) :
    upgradeFromContract s c o false holdsSkill physicsOk = none := by
  simp [upgradeFromContract]

/-- P-ORBITAL-02: `upgradeFromContract` fails closed when the contract winner lacks the required skill. -/
theorem upgrade_fails_closed_without_skill (s : StoreState) (c : ContractId) (o : ObjectId)
    (hasAudit physicsOk : Bool) :
    upgradeFromContract s c o hasAudit false physicsOk = none := by
  simp [upgradeFromContract]

/-- P-ORBITAL-02: any successful upgrade implies both audit availability and held skill. -/
theorem upgrade_succeeds_implies_audit_and_skill (s s' : StoreState) (c : ContractId) (o : ObjectId)
    (hasAudit holdsSkill physicsOk : Bool)
    (hUp : upgradeFromContract s c o hasAudit holdsSkill physicsOk = some s') :
    hasAudit = true ∧ holdsSkill = true := by
  unfold upgradeFromContract at hUp
  split at hUp
  · rename_i hCond
    simp only [Bool.and_eq_true] at hCond
    exact ⟨hCond.1.1.1.1.2, hCond.1.1.1.2⟩
  · contradiction

#print axioms create_rejects_consumed
#print axioms upgrade_rejects_consumed
#print axioms create_then_upgrade_rejected
#print axioms upgrade_then_upgrade_rejected
#print axioms upgrade_then_create_rejected
#print axioms upgrade_preserves_level_invariant
#print axioms create_preserves_level_invariant
#print axioms upgrade_fails_closed_without_audit
#print axioms upgrade_fails_closed_without_skill
#print axioms upgrade_succeeds_implies_audit_and_skill

end OrbitalUpgradeGuards
