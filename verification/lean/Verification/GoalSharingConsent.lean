namespace GoalSharingConsent

-- P-GOALSHARERUNTIME-01
def consentAllowed (ready scope goal projection : Bool) (now expiry : Nat) : Bool :=
 ready && scope && goal && projection && decide (now < expiry)

theorem inactive_denied (s g p : Bool) (n e : Nat) : consentAllowed false s g p n e = false := by simp [consentAllowed]
theorem foreign_denied (a g p : Bool) (n e : Nat) : consentAllowed a false g p n e = false := by simp [consentAllowed]
theorem stale_goal_denied (a s p : Bool) (n e : Nat) : consentAllowed a s false p n e = false := by simp [consentAllowed]
theorem expired_denied (a s g p : Bool) (n e : Nat) (h : e ≤ n) : consentAllowed a s g p n e = false := by
 have no : ¬ n < e := Nat.not_lt.mpr h
 simp [consentAllowed,no]

-- P-GOALSHARERUNTIME-02
def briefAllowed (owner current approved pending : Bool) : Bool := owner && current && approved && pending
theorem wrong_owner_denied (c a p : Bool) : briefAllowed false c a p = false := by simp [briefAllowed]
theorem unapproved_plan_denied (o c p : Bool) : briefAllowed o c false p = false := by simp [briefAllowed]
def revokeAllowed (confirmed stale sameGrant scope : Bool) : Bool := confirmed && stale && sameGrant && scope
theorem different_grant_preserved (c s g : Bool) : revokeAllowed c s false g = false := by simp [revokeAllowed]

-- P-GOALSHARERUNTIME-03
def dispatchCount (n : Nat) (pending confirmed allowed : Bool) : Nat := if pending || confirmed || !allowed then n else n+1
theorem uncertain_no_resend (n : Nat) (c a : Bool) : dispatchCount n true c a = n := by simp [dispatchCount]
theorem confirmed_no_resend (n : Nat) (p a : Bool) : dispatchCount n p true a = n := by simp [dispatchCount]

#print axioms inactive_denied
#print axioms foreign_denied
#print axioms stale_goal_denied
#print axioms expired_denied
#print axioms wrong_owner_denied
#print axioms unapproved_plan_denied
#print axioms different_grant_preserved
#print axioms uncertain_no_resend
#print axioms confirmed_no_resend
end GoalSharingConsent
