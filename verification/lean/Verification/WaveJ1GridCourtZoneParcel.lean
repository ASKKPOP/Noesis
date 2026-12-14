/-
  Wave-J1 Grid — court, zone and parcel bounds — Lean 4 proofs.

  Models of the four fixes, with the code's names and branch order:
    - P-COURT-12: CourtStore.decide lifts an overturned freeze inside its transaction, only when
      no other freeze of the Nous stands (FREEZE_SQL.standing); a failed decide changes nothing.
    - P-PARCELBOUND-01: nextInterior refuses a 33rd area or a 65th object in an area, and the
      interior route persists before it changes memory.
    - P-PARCELBOUND-02: the structure name is 1..120 characters and the entry list at most 256
      DIDs; a failed write is undone (revertBuild / restoreEntryPolicy).
    - P-ZONE-06: removeZone deletes only unowned, unbuilt lots (ZONE_SQL.retireLots) after the
      locked recheck; dropZone keeps held lots; persistPurchase charges only for a lot it took.
-/

namespace WaveJ1

-- ============================================================================
-- 1. P-COURT-12 — an overturned freeze is lifted only when no other freeze stands
-- ============================================================================

/-- One Nous in one Grid: one flag per freeze sanction (true = it stands), and the
    civic_did_registry.frozen column. -/
structure Court where
  standing : List Bool
  frozen : Bool
  deriving Repr, DecidableEq

/-- The invariant: the Nous is frozen exactly while one of its freezes stands. -/
def Court.Inv (c : Court) : Prop := c.frozen = c.standing.any id

/-- The police route executes a freeze: markFrozen, then recordSanction. -/
def executeFreeze (c : Court) : Court :=
  { standing := c.standing ++ [true], frozen := true }

/-- CourtStore.decide, appeal overturned on freeze `i`: the appeal is overturned and, in the
    same transaction, `FREEZE_SQL.standing` decides whether `FREEZE_SQL.lift` runs. -/
def overturn (i : Nat) (c : Court) : Court :=
  let st := c.standing.set i false
  { standing := st, frozen := if st.any id then c.frozen else false }

/-- The old code: decide committed, then `markUnfrozen` ran with no standing check. -/
def overturnOld (i : Nat) (c : Court) : Court :=
  { standing := c.standing.set i false, frozen := false }

/-- A decide that throws rolls back: nothing changes and the case stays voting. -/
def decideTx (fail : Bool) (i : Nat) (c : Court) : Court :=
  if fail then c else overturn i c

theorem any_set_false {l : List Bool} {i : Nat} (h : (l.set i false).any id = true) :
    l.any id = true := by
  induction l generalizing i with
  | nil => simp at h
  | cons x xs ih =>
    cases i with
    | zero =>
      simp only [List.set_cons_zero, List.any_cons] at h
      simp only [List.any_cons]
      simp at h
      simp [h]
    | succ k =>
      simp only [List.set_cons_succ, List.any_cons, Bool.or_eq_true] at h
      simp only [List.any_cons, Bool.or_eq_true]
      rcases h with h | h
      · exact Or.inl h
      · exact Or.inr (ih h)

/-- P-COURT-12: executing a freeze keeps the invariant. -/
theorem court_exec_inv (c : Court) : (executeFreeze c).Inv := by
  simp [executeFreeze, Court.Inv]

/-- P-COURT-12: overturning any freeze keeps the invariant (frozen iff a freeze stands). -/
theorem court_overturn_inv (c : Court) (i : Nat) (h : c.Inv) : (overturn i c).Inv := by
  unfold overturn Court.Inv
  simp only
  by_cases hs : (c.standing.set i false).any id = true
  · rw [if_pos hs, hs]
    unfold Court.Inv at h
    rw [h]
    exact any_set_false hs
  · rw [if_neg hs]
    cases hb : (c.standing.set i false).any id
    · rfl
    · exact absurd hb hs

/-- P-COURT-12: a decide that fails changes nothing; one that commits keeps the invariant. -/
theorem court_tx_inv (fail : Bool) (c : Court) (i : Nat) (h : c.Inv) : (decideTx fail i c).Inv := by
  cases fail
  · exact court_overturn_inv c i h
  · simpa [decideTx] using h

/-- P-COURT-12: the old post-commit unfreeze breaks the invariant (a second freeze stands). -/
theorem court_old_breaks : ∃ c i, c.Inv ∧ ¬ (overturnOld i c).Inv :=
  ⟨{ standing := [true, true], frozen := true }, 0, by simp [Court.Inv], by simp [overturnOld, Court.Inv]⟩

-- ============================================================================
-- 2. P-PARCELBOUND-01 — the interior is bounded, and memory follows the database
-- ============================================================================

def maxAreas : Nat := 32
def maxObjects : Nat := 64

/-- An interior: the object count of each area, in order. -/
abbrev Interior := List Nat

def Bounded (it : Interior) : Prop := it.length ≤ maxAreas ∧ ∀ n ∈ it, n ≤ maxObjects

/-- nextInterior for one object: `none` = a new area, `some i` = the existing area `i`.
    Returns none for `interior_full` (same branch order as the code: a new area first checks
    the area count, then the object count of the area). -/
def nextInterior (it : Interior) : Option Nat → Option Interior
  | none => if it.length < maxAreas then some (it ++ [1]) else none
  | some i =>
    if h : i < it.length then
      if it[i] < maxObjects then some (it.set i (it[i] + 1)) else none
    else none

theorem mem_set_le {l : List Nat} {i v b : Nat} (hl : ∀ n ∈ l, n ≤ b) (hv : v ≤ b) :
    ∀ n ∈ l.set i v, n ≤ b := by
  intro n hn
  rcases List.mem_or_eq_of_mem_set hn with h | h
  · exact hl n h
  · exact h ▸ hv

/-- P-PARCELBOUND-01: every accepted extension keeps the interior within 32 areas × 64 objects. -/
theorem interior_bounded (it it' : Interior) (a : Option Nat) (hb : Bounded it)
    (h : nextInterior it a = some it') : Bounded it' := by
  obtain ⟨hlen, hobj⟩ := hb
  cases a with
  | none =>
    simp only [nextInterior] at h
    split at h
    · rename_i hlt
      cases h
      refine ⟨by simp; omega, ?_⟩
      intro n hn
      simp at hn
      rcases hn with hn | hn
      · exact hobj n hn
      · subst hn; decide
    · cases h
  | some i =>
    simp only [nextInterior] at h
    split at h
    · rename_i hi
      split at h
      · rename_i hlt
        cases h
        exact ⟨by simp; exact hlen, mem_set_le hobj (by omega)⟩
      · cases h
    · cases h

/-- P-PARCELBOUND-01: a full interior refuses a new area. -/
theorem interior_full_area (it : Interior) (h : it.length = maxAreas) :
    nextInterior it none = none := by
  simp [nextInterior, h]

/-- The interior route: previewInterior → persistInterior → applyInterior. A failed write
    (or interior_full) leaves both memory and the database as they were. -/
def extendTx (fail : Bool) (mem db : Interior) (a : Option Nat) : Interior × Interior :=
  match nextInterior mem a with
  | none => (mem, db)
  | some next => if fail then (mem, db) else (next, next)

/-- P-PARCELBOUND-01: memory equals the database after any extension, failed or not. -/
theorem interior_mem_eq_db (fail : Bool) (it : Interior) (a : Option Nat) :
    (extendTx fail it it a).1 = (extendTx fail it it a).2 := by
  unfold extendTx
  split
  · rfl
  · split <;> rfl

-- ============================================================================
-- 3. P-PARCELBOUND-02 — bounded name and entry list; a failed write is undone
-- ============================================================================

def nameMax : Nat := 120
def allowMax : Nat := 256

/-- normalizeStructureName, on lengths: the trimmed name must be 1..120 characters with no
    control character. -/
def nameOk (trimmedLen : Nat) (hasControl : Bool) : Bool :=
  trimmedLen ≠ 0 && trimmedLen ≤ nameMax && !hasControl

/-- P-PARCELBOUND-02: an accepted name always fits structure_name VARCHAR(255). -/
theorem name_fits (len : Nat) (c : Bool) (h : nameOk len c = true) : 1 ≤ len ∧ len < 255 := by
  simp [nameOk, nameMax] at h
  omega

/-- Memory and database view of one parcel: is it built, how long is its entry list. -/
structure Land where
  memBuilt : Bool
  dbBuilt : Bool
  memAllow : Nat
  dbAllow : Nat
  deriving Repr, DecidableEq

def Land.Inv (l : Land) : Prop := l.memBuilt = l.dbBuilt ∧ l.memAllow = l.dbAllow ∧ l.memAllow ≤ allowMax

/-- POST build: build() in memory, persistBuild, and revertBuild when the write fails. -/
def buildTx (nameAccepted fail : Bool) (l : Land) : Land :=
  if !nameAccepted || l.memBuilt then l
  else
    let built := { l with memBuilt := true }
    if fail then { built with memBuilt := false } else { built with dbBuilt := true }

/-- POST entry-policy with `n` DIDs: more than 256 is a 400; a failed persistEntryPolicy is
    followed by restoreEntryPolicy. -/
def policyTx (n : Nat) (fail : Bool) (l : Land) : Land :=
  if n > allowMax || !l.memBuilt then l
  else if fail then l else { l with memAllow := n, dbAllow := n }

/-- POST invite: admitToAllowlist adds one DID unless the list is full (409 allowlist_full). -/
def inviteTx (l : Land) : Land :=
  if l.memAllow ≥ allowMax || !l.memBuilt then l
  else { l with memAllow := l.memAllow + 1, dbAllow := l.dbAllow + 1 }

/-- P-PARCELBOUND-02: a build, failed or not, leaves memory as the database has it. -/
theorem build_inv (ok fail : Bool) (l : Land) (h : l.Inv) : (buildTx ok fail l).Inv := by
  obtain ⟨h1, h2, h3⟩ := h
  unfold buildTx
  cases ok <;> cases fail <;> cases hm : l.memBuilt <;> simp_all [Land.Inv]

/-- P-PARCELBOUND-02: any entry-policy change or invitation keeps the list bounded and in step. -/
theorem allow_inv (n : Nat) (fail : Bool) (l : Land) (h : l.Inv) :
    (policyTx n fail l).Inv ∧ (inviteTx l).Inv := by
  obtain ⟨h1, h2, h3⟩ := h
  constructor
  · unfold policyTx
    split
    · exact ⟨h1, h2, h3⟩
    · rename_i hn
      split
      · exact ⟨h1, h2, h3⟩
      · simp [Bool.or_eq_true, decide_eq_true_eq] at hn
        exact ⟨h1, rfl, by dsimp only; omega⟩
  · unfold inviteTx
    split
    · exact ⟨h1, h2, h3⟩
    · rename_i hn
      simp [Bool.or_eq_true, decide_eq_true_eq] at hn
      exact ⟨h1, by simp [h2], by dsimp only; omega⟩

-- ============================================================================
-- 4. P-ZONE-06 — removeZone never deletes land a Nous holds
-- ============================================================================

structure Lot where
  id : Nat
  owned : Bool
  built : Bool
  deriving Repr, DecidableEq

/-- A lot that ZONE_SQL.retireLots may delete: unowned and unbuilt. -/
def free (l : Lot) : Bool := !l.owned && !l.built

/-- ZoneRegistry.removeZone on the locked rows: `zone_occupied` (none) if any lot is held,
    else the rows left after `DELETE ... AND owner_civic_did IS NULL AND structure_type IS NULL`. -/
def removeZone (lots : List Lot) : Option (List Lot) :=
  if lots.any (fun l => !free l) then none else some (lots.filter (fun l => !free l))

/-- The delete statement alone (the predicate is the last line of defence). -/
def retireLots (lots : List Lot) : List Lot := lots.filter (fun l => !free l)

/-- ParcelRegistry.dropZone: memory keeps every lot that is owned or built. -/
def dropZone (mem : List Lot) : List Lot := mem.filter (fun l => !free l)

/-- P-ZONE-06: the delete never removes an owned or built lot, whatever the recheck saw. -/
theorem retire_keeps_held (lots : List Lot) (l : Lot) (hl : l ∈ lots) (h : l.owned = true ∨ l.built = true) :
    l ∈ retireLots lots := by
  unfold retireLots
  rw [List.mem_filter]
  refine ⟨hl, ?_⟩
  rcases h with h | h <;> simp [free, h]

/-- P-ZONE-06: dropZone keeps every lot a Nous holds in memory. -/
theorem drop_keeps_held (mem : List Lot) (l : Lot) (hl : l ∈ mem) (h : l.owned = true ∨ l.built = true) :
    l ∈ dropZone mem :=
  retire_keeps_held mem l hl h

/-- P-ZONE-06: a removal that succeeds found no held lot; one that finds a held lot refuses. -/
theorem remove_refuses_held (lots : List Lot) (l : Lot) (hl : l ∈ lots) (h : l.owned = true) :
    removeZone lots = none := by
  unfold removeZone
  have : lots.any (fun l => !free l) = true := List.any_eq_true.mpr ⟨l, hl, by simp [free, h]⟩
  simp [this]

/-- The purchase transaction's last step: persistPurchase must update exactly one unowned
    row, or the whole purchase (debit included) rolls back. Returns (lot, charged). -/
def purchaseCommit (row : Option Lot) : Option Lot × Bool :=
  match row with
  | some l => if l.owned then (some l, false) else (some { l with owned := true }, true)
  | none => (none, false)

/-- P-ZONE-06: a buyer is charged exactly when it now owns a lot that still exists. -/
theorem purchase_charged_iff (row : Option Lot) :
    (purchaseCommit row).2 = true ↔ ∃ l, row = some l ∧ l.owned = false := by
  cases row with
  | none => simp [purchaseCommit]
  | some l => cases ho : l.owned <;> simp [purchaseCommit, ho]

/-- The old removeZone: an unlocked COUNT taken earlier (`staleHeld`), then
    `DELETE FROM civic_parcels WHERE grid_name = ? AND zone_id = ?` with no predicate. -/
def removeZoneOld (staleHeld : Nat) (_lots : List Lot) : Option (List Lot) :=
  if staleHeld > 0 then none else some []

/-- P-ZONE-06: with the old code, a lot bought after the count is deleted with the zone. -/
theorem old_delete_loses : ∃ lots : List Lot, ∃ l ∈ lots, l.owned = true ∧
    ∃ r, removeZoneOld 0 lots = some r ∧ l ∉ r :=
  ⟨[{ id := 0, owned := true, built := false }], { id := 0, owned := true, built := false },
    by simp, rfl, [], rfl, by simp⟩

end WaveJ1

#print axioms WaveJ1.court_exec_inv
#print axioms WaveJ1.court_overturn_inv
#print axioms WaveJ1.court_tx_inv
#print axioms WaveJ1.court_old_breaks
#print axioms WaveJ1.interior_bounded
#print axioms WaveJ1.interior_full_area
#print axioms WaveJ1.interior_mem_eq_db
#print axioms WaveJ1.name_fits
#print axioms WaveJ1.build_inv
#print axioms WaveJ1.allow_inv
#print axioms WaveJ1.retire_keeps_held
#print axioms WaveJ1.drop_keeps_held
#print axioms WaveJ1.remove_refuses_held
#print axioms WaveJ1.purchase_charged_iff
#print axioms WaveJ1.old_delete_loses
