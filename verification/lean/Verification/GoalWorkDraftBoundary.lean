import Std

namespace GoalWorkDraftBoundary

def mayPublish (configured typed : Bool) : Bool := !configured || typed

def mayRead (suffix query body write : Bool) : Bool := !suffix && !query && !body && !write

-- P-GOALWORKDRAFT-01: no successful public write for a configured free-form model draft.
theorem configured_model_draft_private : mayPublish true false = false := by decide

theorem legacy_unchanged (typed : Bool) : mayPublish false typed = true := by rfl

-- P-GOALWORKDRAFT-02: configured model requests cannot carry arbitrary route parameters.
theorem configured_read_parameterless (suffix query body write : Bool)
    (h : mayRead suffix query body write = true) :
    suffix = false ∧ query = false ∧ body = false ∧ write = false := by
  cases suffix <;> cases query <;> cases body <;> cases write <;> simp [mayRead] at h ⊢

end GoalWorkDraftBoundary
