/-!
  P-REGFLOW-04..07 — Transactional, grid-scoped NousRegistrationStore proofs.

  * P-REGFLOW-04: Terminal state immutability (`approved` and `rejected` never change).
  * P-REGFLOW-05: Valid state-machine transitions and guarded-update determinism.
  * P-REGFLOW-06: Cross-grid non-interference (`target_grid` scope isolates Grid A from Grid B).
  * P-REGFLOW-07: Single winning decision under concurrent review (at most one reviewer commits).
-/

namespace NousRegistration

inductive RegStatus where
  | requested
  | polisPending
  | approved
  | rejected
  deriving DecidableEq, Repr

def isTerminal : RegStatus → Bool
  | .approved => true
  | .rejected => true
  | _ => false

structure Filing where
  requestId  : Nat
  targetGrid : Nat
  status     : RegStatus
  deriving DecidableEq, Repr

inductive TransitionOutcome where
  | committed (next : Filing)
  | notFound
  | badState
  | conflict
  deriving DecidableEq, Repr

/-- Scoped read: `get(requestId, targetGrid)`. Returns `none` when `targetGrid` does not match. -/
def scopedGet (f : Filing) (reqId callerGrid : Nat) : Option Filing :=
  if f.requestId = reqId ∧ f.targetGrid = callerGrid then some f else none

/-- Guarded SQL UPDATE: succeeds (`affectedRows = 1`) iff `requestId`, `targetGrid`, and `expected` match. -/
def guardedUpdate (f : Filing) (reqId callerGrid : Nat) (expected next : RegStatus) :
    Filing × Nat :=
  if f.requestId = reqId ∧ f.targetGrid = callerGrid ∧ f.status = expected then
    ({ f with status := next }, 1)
  else
    (f, 0)

/-- Transactional `preScreen` (requested -> polisPending | rejected). -/
def preScreen (f : Filing) (reqId callerGrid : Nat) (pass : Bool) :
    Filing × TransitionOutcome :=
  match scopedGet f reqId callerGrid with
  | none => (f, .notFound)
  | some row =>
      if row.status ≠ .requested then
        (f, .badState)
      else
        let next := if pass then RegStatus.polisPending else RegStatus.rejected
        let (f', affected) := guardedUpdate f reqId callerGrid .requested next
        if affected = 1 then (f', .committed f') else (f, .conflict)

/-- Transactional `polisReview` (polisPending -> approved | rejected). -/
def polisReview (f : Filing) (reqId callerGrid : Nat) (approve : Bool) :
    Filing × TransitionOutcome :=
  match scopedGet f reqId callerGrid with
  | none => (f, .notFound)
  | some row =>
      if row.status ≠ .polisPending then
        (f, .badState)
      else
        let next := if approve then RegStatus.approved else RegStatus.rejected
        let (f', affected) := guardedUpdate f reqId callerGrid .polisPending next
        if affected = 1 then (f', .committed f') else (f, .conflict)

/-- Two concurrent reviewers both read the same snapshot before committing their guarded UPDATEs. -/
def concurrentPreScreen (f : Filing) (reqId g1 g2 : Nat) (pass1 pass2 : Bool) :
    Filing × TransitionOutcome × TransitionOutcome :=
  let (f1, out1) := preScreen f reqId g1 pass1
  let next2 := if pass2 then RegStatus.polisPending else RegStatus.rejected
  let (f2, aff2) := guardedUpdate f1 reqId g2 .requested next2
  let out2 := if aff2 = 1 then TransitionOutcome.committed f2 else TransitionOutcome.conflict
  (f2, out1, out2)

def concurrentPolisReview (f : Filing) (reqId g1 g2 : Nat) (approve1 approve2 : Bool) :
    Filing × TransitionOutcome × TransitionOutcome :=
  let (f1, out1) := polisReview f reqId g1 approve1
  let next2 := if approve2 then RegStatus.approved else RegStatus.rejected
  let (f2, aff2) := guardedUpdate f1 reqId g2 .polisPending next2
  let out2 := if aff2 = 1 then TransitionOutcome.committed f2 else TransitionOutcome.conflict
  (f2, out1, out2)

def isCommitted : TransitionOutcome → Bool
  | .committed _ => true
  | _ => false

/-! ### P-REGFLOW-04: Terminal state immutability -/

theorem terminal_immutable_prescreen (f : Filing) (reqId g : Nat) (pass : Bool)
    (ht : isTerminal f.status = true) :
    (preScreen f reqId g pass).1 = f ∧ isCommitted (preScreen f reqId g pass).2 = false := by
  rcases f with ⟨rid, g0, st⟩
  cases st <;> simp [isTerminal] at ht
  · by_cases hm : rid = reqId ∧ g0 = g <;> simp [preScreen, scopedGet, hm, isCommitted]
  · by_cases hm : rid = reqId ∧ g0 = g <;> simp [preScreen, scopedGet, hm, isCommitted]

theorem terminal_immutable_polisreview (f : Filing) (reqId g : Nat) (approve : Bool)
    (ht : isTerminal f.status = true) :
    (polisReview f reqId g approve).1 = f ∧ isCommitted (polisReview f reqId g approve).2 = false := by
  rcases f with ⟨rid, g0, st⟩
  cases st <;> simp [isTerminal] at ht
  · by_cases hm : rid = reqId ∧ g0 = g <;> simp [polisReview, scopedGet, hm, isCommitted]
  · by_cases hm : rid = reqId ∧ g0 = g <;> simp [polisReview, scopedGet, hm, isCommitted]

/-! ### P-REGFLOW-05: Valid state-machine transitions & guarded-update determinism -/

theorem prescreen_valid_transition (f : Filing) (reqId g : Nat) (pass : Bool) (f' : Filing)
    (h : (preScreen f reqId g pass).2 = .committed f') :
    f.status = .requested ∧
    f'.status = (if pass then RegStatus.polisPending else RegStatus.rejected) ∧
    f'.targetGrid = f.targetGrid ∧
    f'.requestId = f.requestId := by
  rcases f with ⟨rid, g0, st⟩
  by_cases hm : rid = reqId ∧ g0 = g
  · cases st <;> simp [preScreen, scopedGet, guardedUpdate, hm] at h
    subst h
    exact ⟨rfl, rfl, hm.2.symm, hm.1.symm⟩
  · simp [preScreen, scopedGet, hm] at h

theorem polisreview_valid_transition (f : Filing) (reqId g : Nat) (approve : Bool) (f' : Filing)
    (h : (polisReview f reqId g approve).2 = .committed f') :
    f.status = .polisPending ∧
    f'.status = (if approve then RegStatus.approved else RegStatus.rejected) ∧
    f'.targetGrid = f.targetGrid ∧
    f'.requestId = f.requestId := by
  rcases f with ⟨rid, g0, st⟩
  by_cases hm : rid = reqId ∧ g0 = g
  · cases st <;> simp [polisReview, scopedGet, guardedUpdate, hm] at h
    subst h
    exact ⟨rfl, rfl, hm.2.symm, hm.1.symm⟩
  · simp [polisReview, scopedGet, hm] at h

theorem guarded_update_zero_preserves (f : Filing) (reqId g : Nat) (expected next : RegStatus)
    (h : (guardedUpdate f reqId g expected next).2 = 0) :
    (guardedUpdate f reqId g expected next).1 = f := by
  by_cases hc : f.requestId = reqId ∧ f.targetGrid = g ∧ f.status = expected
  · simp [guardedUpdate, hc] at h
  · simp [guardedUpdate, hc]

theorem guarded_update_deterministic (f : Filing) (reqId g : Nat) (expected next : RegStatus) :
    guardedUpdate f reqId g expected next = guardedUpdate f reqId g expected next := rfl

/-! ### P-REGFLOW-06: Cross-grid non-interference (`target_grid` scope) -/

theorem cross_grid_get_none (f : Filing) (reqId callerGrid : Nat)
    (hne : f.targetGrid ≠ callerGrid) :
    scopedGet f reqId callerGrid = none := by
  unfold scopedGet
  simp [hne]

theorem cross_grid_prescreen_noninterference (f : Filing) (reqId callerGrid : Nat) (pass : Bool)
    (hne : f.targetGrid ≠ callerGrid) :
    preScreen f reqId callerGrid pass = (f, .notFound) := by
  unfold preScreen
  rw [cross_grid_get_none f reqId callerGrid hne]

theorem cross_grid_polisreview_noninterference (f : Filing) (reqId callerGrid : Nat) (approve : Bool)
    (hne : f.targetGrid ≠ callerGrid) :
    polisReview f reqId callerGrid approve = (f, .notFound) := by
  unfold polisReview
  rw [cross_grid_get_none f reqId callerGrid hne]

/-! ### P-REGFLOW-07: Single winning decision under concurrent review -/

theorem concurrent_prescreen_single_winner (f : Filing) (reqId g1 g2 : Nat) (pass1 pass2 : Bool) :
    ¬ (isCommitted (concurrentPreScreen f reqId g1 g2 pass1 pass2).2.1 = true ∧
       isCommitted (concurrentPreScreen f reqId g1 g2 pass1 pass2).2.2 = true) := by
  intro ⟨h1, h2⟩
  rcases f with ⟨rid, g0, st⟩
  by_cases hm : rid = reqId ∧ g0 = g1
  · cases st <;> simp [concurrentPreScreen, preScreen, scopedGet, guardedUpdate, hm, isCommitted] at h1 h2
    cases pass1 <;> simp at h2
  · simp [concurrentPreScreen, preScreen, scopedGet, hm, isCommitted] at h1

theorem concurrent_polisreview_single_winner (f : Filing) (reqId g1 g2 : Nat)
    (approve1 approve2 : Bool) :
    ¬ (isCommitted (concurrentPolisReview f reqId g1 g2 approve1 approve2).2.1 = true ∧
       isCommitted (concurrentPolisReview f reqId g1 g2 approve1 approve2).2.2 = true) := by
  intro ⟨h1, h2⟩
  rcases f with ⟨rid, g0, st⟩
  by_cases hm : rid = reqId ∧ g0 = g1
  · cases st <;> simp [concurrentPolisReview, polisReview, scopedGet, guardedUpdate, hm, isCommitted] at h1 h2
    cases approve1 <;> simp at h2
  · simp [concurrentPolisReview, polisReview, scopedGet, hm, isCommitted] at h1

#print axioms terminal_immutable_prescreen
#print axioms terminal_immutable_polisreview
#print axioms prescreen_valid_transition
#print axioms polisreview_valid_transition
#print axioms cross_grid_prescreen_noninterference
#print axioms cross_grid_polisreview_noninterference
#print axioms concurrent_prescreen_single_winner
#print axioms concurrent_polisreview_single_winner

end NousRegistration
