namespace Hypnos

inductive Key where
  | task (subject : String)
  | skill (id version : Nat)
  deriving DecidableEq

structure Row where
  key : Key
  success : Bool

structure Counts where
  successes : Nat
  failures : Nat

def mixed (c : Counts) : Bool := c.successes > 0 && c.failures > 0

-- Newest first, after local ownership checks. Each stream has its own budget.
def retained (tasks reports : List Row) := tasks.take 256 ++ reports.take 256

def count (rows : List Row) (key : Key) (result : Bool) : Nat :=
  (rows.filter (fun row => decide (row.key = key) && row.success == result)).length

def summarize (rows : List Row) (key : Key) : Counts :=
  ⟨count rows key true, count rows key false⟩

def consolidate (_prior : Key → Counts) (tasks reports : List Row) : Key → Counts :=
  summarize (retained tasks reports)

-- P-HYPNOS-01
theorem replay (prior : Key → Counts) (tasks reports : List Row) :
    consolidate (consolidate prior tasks reports) tasks reports = consolidate prior tasks reports := by
  rfl

theorem staleRemoved (prior : Key → Counts) (key : Key) :
    consolidate prior [] [] key = ⟨0, 0⟩ := by
  rfl

theorem otherVersion (rows : List Row) (id v w : Nat) (outcome : Bool) (distinct : v ≠ w) :
    summarize (⟨.skill id v, outcome⟩ :: rows) (.skill id w) =
    summarize rows (.skill id w) := by
  simp [summarize, count, List.filter_cons, distinct]

theorem splitCounts (rows : List Row) (key : Key) :
    (summarize rows key).successes + (summarize rows key).failures =
    (rows.filter (fun row => decide (row.key = key))).length := by
  induction rows with
  | nil => rfl
  | cons row rows ih =>
    simp [summarize, count] at ih
    by_cases same : row.key = key <;> cases outcome : row.success <;>
      simp [summarize, count, List.filter_cons, same, outcome] <;> omega

theorem mixedIff (c : Counts) :
    mixed c = true ↔ c.successes > 0 ∧ c.failures > 0 := by
  simp [mixed]

#print axioms replay
#print axioms staleRemoved
#print axioms otherVersion
#print axioms splitCounts
#print axioms mixedIff
end Hypnos
