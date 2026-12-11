namespace Verification.MacMyNous

structure Filing where
  session : Nat
  nous : String
  deriving DecidableEq

def file (current : Nat) (request : Filing) (claim : Option Filing) (cancelled : Bool) :
    Option Filing :=
  if !cancelled && current == request.session && claim == some request then some request else none

-- P-MACMYNOUS-01
theorem filing_requires_same_claim (current : Nat) (request result : Filing)
    (claim : Option Filing) (cancelled : Bool) (h : file current request claim cancelled = some result) :
    claim = some result ∧ result.session = current ∧ cancelled = false := by
  simp only [file, Bool.and_eq_true, Bool.not_eq_true', beq_iff_eq] at h
  split at h <;> simp_all

def publish (current startedBy answerOwner : Nat) : Option Nat :=
  if current == startedBy && answerOwner == current then some answerOwner else none

-- P-MACMYNOUS-02
theorem published_rows_belong_to_current_session (current startedBy answerOwner visible : Nat)
    (h : publish current startedBy answerOwner = some visible) :
    visible = current ∧ startedBy = current := by
  simp only [publish, Bool.and_eq_true, beq_iff_eq] at h
  split at h <;> simp_all

inductive Path where
  | myNous | register | spawn | other

def route (path : Path) : Option String :=
  match path with
  | .myNous | .register | .spawn => some "/portal/download#my-nous"
  | .other => none

-- P-MACMYNOUS-03
theorem legacy_routes_handoff (path : Path) (h : path ≠ .other) :
    route path = some "/portal/download#my-nous" := by
  cases path <;> simp_all [route]

#print axioms filing_requires_same_claim
#print axioms published_rows_belong_to_current_session
#print axioms legacy_routes_handoff

end Verification.MacMyNous
