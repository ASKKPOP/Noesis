namespace PolisAutomaticHearing

-- P-POLISAUTO-01: opening is bound to an eligible author and the distinct verified sponsor count.
def mayOpen (author : Bool) (distinctActive required : Nat) (alreadyOpened : Bool) : Bool :=
  author && decide (2 ≤ required) && decide (required ≤ distinctActive) && !alreadyOpened

theorem opened_requires_authority (a : Bool) (n r : Nat) (opened : Bool)
    (h : mayOpen a n r opened = true) : a = true ∧ 2 ≤ r ∧ r ≤ n ∧ opened = false := by
  simp [mayOpen, Bool.and_assoc] at h
  exact h

-- P-POLISAUTO-02: close strictly after the inclusive deadline.
def canClose (deadline now : Nat) : Bool := decide (deadline < now)
def canArgue (opened deadline now : Nat) (closed : Bool) : Bool :=
  !closed && decide (opened ≤ now) && decide (now ≤ deadline)

theorem cannot_close_at_deadline (d : Nat) : canClose d d = false := by simp [canClose]
theorem closed_cannot_argue (o d n : Nat) : canArgue o d n true = false := by rfl
theorem argue_or_close_exclusive (o d n : Nat) (c : Bool)
    (h : canArgue o d n c = true) : canClose d n = false := by
  simp [canArgue, Bool.and_assoc] at h
  simp [canClose, Nat.not_lt_of_ge h.2.2]

-- P-POLISAUTO-03: scoped independent reviewed testimony and immutable receipt.
def exactArg (eligible source reviewed unique hash : Bool) : Bool := eligible && source && reviewed && unique && hash

theorem argument_requires_exact_scope (e s r u h : Bool) (ok : exactArg e s r u h = true) :
    e = true ∧ s = true ∧ r = true ∧ u = true ∧ h = true := by
  simp [exactArg, Bool.and_assoc] at ok
  exact ok

-- P-POLISAUTO-04: exact completed author-owned eligible proposal, not an enactment.
def exactProp (author eligible closed source reviewed absent : Bool) : Bool :=
  author && eligible && closed && source && reviewed && absent

theorem proposal_requires_closed_and_author (a e c s r b : Bool) (ok : exactProp a e c s r b = true) :
    a = true ∧ e = true ∧ c = true ∧ s = true ∧ r = true ∧ b = true := by
  simp [exactProp, Bool.and_assoc] at ok
  exact ok

#print axioms opened_requires_authority
#print axioms cannot_close_at_deadline
#print axioms closed_cannot_argue
#print axioms argue_or_close_exclusive
#print axioms argument_requires_exact_scope
#print axioms proposal_requires_closed_and_author
end PolisAutomaticHearing
