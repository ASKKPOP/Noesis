/-
  P-ENDOW-CONC-01 & P-SANCTION-GRID-01 — Endowment concurrency cap serialization
  and multi-grid humanSanctionStore isolation.

  - P-ENDOW-CONC-01 (`grid/src/economy/endowment-store.ts`):
    `EndowmentStore.endow` acquires an exclusive lock on the canonical
    `nous_accounts (grid_name, civic_did)` primary key row BEFORE summing
    `account_endowments`, serializing concurrent bursts even when 0 prior
    endowment rows exist under InnoDB READ COMMITTED. Every serialized execution
    preserves `ledgerSum k ≤ acctCap` and `balance k = ledgerSum k`, and any
    over-cap request rolls back leaving ledger and balance unchanged.

  - P-SANCTION-GRID-01 (`grid/src/api/operator/human-sanction-store.ts`, `grid/src/main.ts`):
    `createHumanSanctionStore(pool, gridName)` scopes every query and update by
    `grid_name = ? AND did = ?`, so banning or freezing a human DID on Grid A
    never affects their flags on any distinct Grid B.
-/

namespace EndowmentConcurrencyGuards

-- ============================================================================
-- Part 1: P-ENDOW-CONC-01 — Serialized Endowment Lifetime Cap & Conservation
-- ============================================================================

abbrev AccountKey := String × String

structure EndowmentState where
  ledger  : List (AccountKey × Nat)
  balance : AccountKey → Nat

def emptyEndowmentState : EndowmentState :=
  { ledger := [], balance := fun _ => 0 }

def ledgerSum : List (AccountKey × Nat) → AccountKey → Nat
  | [], _ => 0
  | (k, amt) :: rest, target =>
      (if k == target then amt else 0) + ledgerSum rest target

theorem ledgerSum_cons_eq (k : AccountKey) (amt : Nat) (rest : List (AccountKey × Nat)) :
    ledgerSum ((k, amt) :: rest) k = amt + ledgerSum rest k := by
  simp [ledgerSum]

theorem ledgerSum_cons_ne (k target : AccountKey) (amt : Nat) (rest : List (AccountKey × Nat))
    (hne : k ≠ target) :
    ledgerSum ((k, amt) :: rest) target = ledgerSum rest target := by
  have hbeq : (k == target) = false := beq_false_of_ne hne
  simp [ledgerSum, hbeq]

def endowStep (callCap acctCap : Nat) (s : EndowmentState) (k : AccountKey) (amt : Nat) :
    EndowmentState :=
  if 0 < amt ∧ amt ≤ callCap ∧ ledgerSum s.ledger k + amt ≤ acctCap then
    { ledger  := (k, amt) :: s.ledger
    , balance := fun k' => if k' = k then s.balance k' + amt else s.balance k' }
  else
    s

def runSerialized (callCap acctCap : Nat) (s : EndowmentState)
    (reqs : List (AccountKey × Nat)) : EndowmentState :=
  reqs.foldl (fun st req => endowStep callCap acctCap st req.1 req.2) s

theorem endowStep_preserves_cap (callCap acctCap : Nat) (s : EndowmentState)
    (k : AccountKey) (amt : Nat)
    (hcap : ∀ k', ledgerSum s.ledger k' ≤ acctCap) :
    ∀ k', ledgerSum (endowStep callCap acctCap s k amt).ledger k' ≤ acctCap := by
  intro k'
  unfold endowStep
  split
  · rename_i hcond
    by_cases hkk : k = k'
    · subst hkk
      rw [ledgerSum_cons_eq]
      omega
    · rw [ledgerSum_cons_ne k k' amt s.ledger hkk]
      exact hcap k'
  · exact hcap k'

theorem endowStep_preserves_conservation (callCap acctCap : Nat) (s : EndowmentState)
    (k : AccountKey) (amt : Nat)
    (hcons : ∀ k', s.balance k' = ledgerSum s.ledger k') :
    ∀ k', (endowStep callCap acctCap s k amt).balance k' =
          ledgerSum (endowStep callCap acctCap s k amt).ledger k' := by
  intro k'
  unfold endowStep
  split
  · by_cases hkk : k' = k
    · subst hkk
      simp only [↓reduceIte]
      rw [ledgerSum_cons_eq, hcons k']
      omega
    · have hne : k ≠ k' := Ne.symm hkk
      simp only [hkk, ↓reduceIte]
      rw [ledgerSum_cons_ne k k' amt s.ledger hne]
      exact hcons k'
  · exact hcons k'

theorem endowStep_rejects_over_cap_unchanged (callCap acctCap : Nat) (s : EndowmentState)
    (k : AccountKey) (amt : Nat)
    (hover : ledgerSum s.ledger k + amt > acctCap) :
    endowStep callCap acctCap s k amt = s := by
  unfold endowStep
  have hnot : ¬ (0 < amt ∧ amt ≤ callCap ∧ ledgerSum s.ledger k + amt ≤ acctCap) := by
    omega
  simp [hnot]

theorem runSerialized_preserves_cap_from (callCap acctCap : Nat)
    (reqs : List (AccountKey × Nat)) (s : EndowmentState)
    (hcap : ∀ k', ledgerSum s.ledger k' ≤ acctCap) :
    ∀ k', ledgerSum (runSerialized callCap acctCap s reqs).ledger k' ≤ acctCap := by
  induction reqs generalizing s with
  | nil => exact hcap
  | cons req rest ih =>
    simp only [runSerialized, List.foldl_cons]
    exact ih (endowStep callCap acctCap s req.1 req.2)
      (endowStep_preserves_cap callCap acctCap s req.1 req.2 hcap)

theorem runSerialized_preserves_cap_from_empty (callCap acctCap : Nat)
    (reqs : List (AccountKey × Nat)) :
    ∀ k', ledgerSum (runSerialized callCap acctCap emptyEndowmentState reqs).ledger k' ≤ acctCap := by
  apply runSerialized_preserves_cap_from
  intro k'
  simp [emptyEndowmentState, ledgerSum]

theorem runSerialized_preserves_conservation_from (callCap acctCap : Nat)
    (reqs : List (AccountKey × Nat)) (s : EndowmentState)
    (hcons : ∀ k', s.balance k' = ledgerSum s.ledger k') :
    ∀ k', (runSerialized callCap acctCap s reqs).balance k' =
          ledgerSum (runSerialized callCap acctCap s reqs).ledger k' := by
  induction reqs generalizing s with
  | nil => exact hcons
  | cons req rest ih =>
    simp only [runSerialized, List.foldl_cons]
    exact ih (endowStep callCap acctCap s req.1 req.2)
      (endowStep_preserves_conservation callCap acctCap s req.1 req.2 hcons)

theorem runSerialized_preserves_conservation_from_empty (callCap acctCap : Nat)
    (reqs : List (AccountKey × Nat)) :
    ∀ k', (runSerialized callCap acctCap emptyEndowmentState reqs).balance k' =
          ledgerSum (runSerialized callCap acctCap emptyEndowmentState reqs).ledger k' := by
  apply runSerialized_preserves_conservation_from
  intro k'
  simp [emptyEndowmentState, ledgerSum]

-- ============================================================================
-- Part 2: P-SANCTION-GRID-01 — Multi-Grid humanSanctionStore Isolation
-- ============================================================================

structure SanctionFlags where
  frozen : Bool
  banned : Bool
  deriving DecidableEq, Repr

abbrev HumanKey := String × String
abbrev SanctionTable := HumanKey → Option SanctionFlags

def getFlagsOnGrid (t : SanctionTable) (g d : String) : Option SanctionFlags :=
  t (g, d)

def setBannedOnGrid (t : SanctionTable) (g d : String) : SanctionTable :=
  fun k =>
    if k = (g, d) then
      match t k with
      | some f => some { f with banned := true }
      | none   => none
    else
      t k

def setFrozenOnGrid (t : SanctionTable) (g d : String) : SanctionTable :=
  fun k =>
    if k = (g, d) then
      match t k with
      | some f => some { f with frozen := true }
      | none   => none
    else
      t k

theorem setBanned_other_grid_unchanged (t : SanctionTable) (g1 g2 d : String)
    (hne : g1 ≠ g2) :
    getFlagsOnGrid (setBannedOnGrid t g1 d) g2 d = getFlagsOnGrid t g2 d := by
  have hk : (g2, d) ≠ (g1, d) := by
    intro h
    exact hne (Prod.mk.inj h).1.symm
  simp [getFlagsOnGrid, setBannedOnGrid, hk]

theorem setFrozen_other_grid_unchanged (t : SanctionTable) (g1 g2 d : String)
    (hne : g1 ≠ g2) :
    getFlagsOnGrid (setFrozenOnGrid t g1 d) g2 d = getFlagsOnGrid t g2 d := by
  have hk : (g2, d) ≠ (g1, d) := by
    intro h
    exact hne (Prod.mk.inj h).1.symm
  simp [getFlagsOnGrid, setFrozenOnGrid, hk]

theorem setBanned_target_grid_sets_banned (t : SanctionTable) (g d : String) (f : SanctionFlags)
    (hreg : getFlagsOnGrid t g d = some f) :
    getFlagsOnGrid (setBannedOnGrid t g d) g d = some { f with banned := true } := by
  simp [getFlagsOnGrid, setBannedOnGrid] at hreg ⊢
  rw [hreg]

theorem setFrozen_target_grid_sets_frozen (t : SanctionTable) (g d : String) (f : SanctionFlags)
    (hreg : getFlagsOnGrid t g d = some f) :
    getFlagsOnGrid (setFrozenOnGrid t g d) g d = some { f with frozen := true } := by
  simp [getFlagsOnGrid, setFrozenOnGrid] at hreg ⊢
  rw [hreg]

#print axioms endowStep_preserves_cap
#print axioms endowStep_preserves_conservation
#print axioms endowStep_rejects_over_cap_unchanged
#print axioms runSerialized_preserves_cap_from_empty
#print axioms runSerialized_preserves_conservation_from_empty
#print axioms setBanned_other_grid_unchanged
#print axioms setFrozen_other_grid_unchanged
#print axioms setBanned_target_grid_sets_banned
#print axioms setFrozen_target_grid_sets_frozen

end EndowmentConcurrencyGuards
