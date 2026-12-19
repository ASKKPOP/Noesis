namespace GoalObligationSelect

structure Obligation where
  amount : Nat
  own : Bool
  eligible : Bool
  iou : Bool
  deriving DecidableEq

def covered (row : Obligation) (balance cap : Nat) : Bool :=
  row.amount > 0 && row.amount ≤ balance && row.amount ≤ cap

def canPay (row : Obligation) (balance cap : Nat) (standing : Bool) : Bool :=
  row.own && row.eligible && covered row balance cap && (!row.iou || standing)

def firstEligible (rows : List Obligation) (balance cap : Nat) (standing : Bool) : Option Obligation :=
  match rows with
  | [] => none
  | r :: rest => if canPay r balance cap standing then some r
                 else firstEligible rest balance cap standing

def select (valid : Bool) (rows : List Obligation) (balance cap : Nat) (standing : Bool) :
    Option Obligation :=
  if valid then firstEligible rows balance cap standing else none

theorem first_eligible (rows : List Obligation) (balance cap : Nat) (standing : Bool)
    (r : Obligation) (h : firstEligible rows balance cap standing = some r) :
    r ∈ rows ∧ canPay r balance cap standing = true := by
  induction rows with
  | nil => simp [firstEligible] at h
  | cons a rest ih =>
    simp only [firstEligible] at h
    split at h
    · rename_i yes
      injection h with eq
      subst r
      exact ⟨by simp, yes⟩
    · obtain ⟨mem, ok⟩ := ih h
      exact ⟨List.mem_cons_of_mem a mem, ok⟩

-- P-GOALDUE-01
theorem valid_owner (valid : Bool) (rows : List Obligation) (balance cap : Nat)
    (standing : Bool) (r : Obligation) (h : select valid rows balance cap standing = some r) :
    valid = true ∧ r ∈ rows ∧ r.own = true ∧ r.eligible = true := by
  cases valid
  · simp [select] at h
  · have hm := first_eligible rows balance cap standing r (by simpa [select] using h)
    have ok := hm.2
    simp [canPay] at ok
    exact ⟨rfl, hm.1, ok.1.1.1, ok.1.1.2⟩

-- P-GOALDUE-02
theorem budget_safe (rows : List Obligation) (balance cap : Nat) (standing : Bool)
    (r : Obligation) (h : select true rows balance cap standing = some r) :
    r.amount > 0 ∧ r.amount ≤ balance ∧ r.amount ≤ cap ∧ (r.iou = true → standing = true) := by
  have hm := first_eligible rows balance cap standing r (by simpa [select] using h)
  have ok := hm.2
  simp [canPay, covered] at ok
  refine ⟨ok.1.2.1.1, ok.1.2.1.2, ok.1.2.2, ?_⟩
  intro hi
  rcases ok.2 with hf | ht
  · simp [hi] at hf
  · exact ht

-- P-GOALDUE-02: on input ordered by deadline and preferred method, every
-- preceding row is ineligible. This theorem does not establish the input ordering.
theorem first_priority (rows : List Obligation) (balance cap : Nat) (standing : Bool)
    (r : Obligation) (h : firstEligible rows balance cap standing = some r) :
    ∃ before after, rows = before ++ r :: after ∧
      ∀ q ∈ before, canPay q balance cap standing = false := by
  induction rows with
  | nil => simp [firstEligible] at h
  | cons a rest ih =>
    simp only [firstEligible] at h
    split at h
    · injection h with eq
      subst r
      exact ⟨[], rest, rfl, by simp⟩
    · rename_i no
      obtain ⟨before, after, eq, noneBefore⟩ := ih h
      refine ⟨a :: before, after, by simp [eq], ?_⟩
      intro q mem
      rcases List.mem_cons.mp mem with same | prev
      · subst q
        exact Bool.eq_false_iff.mpr no
      · exact noneBefore q prev

#print axioms first_priority
#print axioms valid_owner
#print axioms budget_safe
end GoalObligationSelect
