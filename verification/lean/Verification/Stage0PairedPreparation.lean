namespace Stage0PairedPreparation
-- P-PAIRPREP-01: actual reviewed protected scope, CI, and same-run measured bytes.
def prepare (guarded current ci provenance complete : Bool) : Bool :=
  guarded && current && ci && provenance && complete

theorem exactProtectedPreparation (p c i a e : Bool) (h : prepare p c i a e = true) :
    p = true ∧ c = true ∧ i = true ∧ a = true ∧ e = true := by
  simpa [prepare, Bool.and_assoc] using h

-- P-PAIRPREP-02: a preparation result conveys no signing authorization.
def signReady (_prepared : Bool) : Bool := false
theorem preparationNeverSigns (b : Bool) : signReady b = false := by
  rfl
end Stage0PairedPreparation
