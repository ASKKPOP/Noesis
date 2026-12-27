namespace PhysicsFeedback

-- Ledger in descending commit order. Scope includes the environment and task.
structure Receipt where
  id : Nat
  scope : Nat
  autonomous : Bool
  failed : Bool
  tick : Nat
  spec : Nat
  deriving DecidableEq

def relevant (scope : Nat) (r : Receipt) : Bool :=
  r.autonomous && r.failed && r.scope == scope

def latest (scope : Nat) (rows : List Receipt) : Option Receipt :=
  rows.find? (relevant scope)

-- The caller supplies only authenticated Grid records. Missing and mismatched
-- responses cannot authorize an older design as a fallback.
def feedback (scope : Nat) (rows : List Receipt) (grid : Option Receipt) : Option Receipt :=
  if latest scope rows = grid then grid else none

-- P-PHYSLEARN-01
theorem exact (scope : Nat) (rows : List Receipt) (grid : Option Receipt) (r : Receipt)
    (used : feedback scope rows grid = some r) :
    grid = some r ∧ latest scope rows = some r ∧ r ∈ rows ∧
      r.autonomous = true ∧ r.failed = true ∧ r.scope = scope := by
  unfold feedback at used
  split at used
  · rename_i same
    have found := same.trans used
    have valid := List.find?_some (show rows.find? (relevant scope) = some r from found)
    simp [relevant] at valid
    exact ⟨used, found, List.mem_of_find?_eq_some found, valid.1.1, valid.1.2, valid.2⟩
  · contradiction

theorem ignore (scope : Nat) (newer rows : List Receipt) (grid : Option Receipt)
    (excluded : ∀ r ∈ newer, relevant scope r = false) :
    feedback scope (newer ++ rows) grid = feedback scope rows grid := by
  induction newer with
  | nil => rfl
  | cons r rest ih =>
    have h := excluded r (by simp)
    have tail := ih (fun x hx => excluded x (by simp [hx]))
    simpa [feedback, latest, List.find?_cons, h] using tail

theorem newest (scope : Nat) (r : Receipt) (rows : List Receipt)
    (matching : relevant scope r = true) :
    feedback scope (r :: rows) (some r) = some r := by
  simp [feedback, latest, List.find?_cons, matching]

theorem reject (scope : Nat) (r : Receipt) (rows : List Receipt) (grid : Option Receipt)
    (matching : relevant scope r = true) (missingOrStale : grid ≠ some r) :
    feedback scope (r :: rows) grid = none := by
  simp [feedback, latest, List.find?_cons, matching, Ne.symm missingOrStale]

#print axioms exact
#print axioms ignore
#print axioms newest
#print axioms reject
end PhysicsFeedback
