namespace H4TelosApplication
-- P-H4TELOS-01: preverified issuer, current scoped target, current exact revision and accepted replacement.
def accepted (issuer target revision payload : Bool) : Bool := issuer && target && revision && payload

theorem exactCurrentScope (i t r p : Bool) (h : accepted i t r p = true) :
    i = true ∧ t = true ∧ r = true ∧ p = true := by
  simpa [accepted, Bool.and_assoc] using h

-- P-H4TELOS-02: stable receipt binds the same authorized issuer, revision and content.
def reconcile (issuer revision payload stored : Bool) : Bool := issuer && revision && payload && stored

theorem receiptExact (i r p s : Bool) (h : reconcile i r p s = true) :
    i = true ∧ r = true ∧ p = true ∧ s = true := by
  simpa [reconcile, Bool.and_assoc] using h

def applied (old current : Bool) : Bool := old || current
theorem replayIdempotent (o c : Bool) : applied (applied o c) c = applied o c := by
  cases o <;> cases c <;> decide
end H4TelosApplication
