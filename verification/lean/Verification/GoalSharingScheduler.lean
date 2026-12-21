namespace GoalSharingScheduler

-- P-GOALSHARERUN-01: current release and local consent must both authorize a fresh send.
def sharingSend (active scope consent reserved unsent : Bool) : Bool :=
  active && scope && consent && reserved && unsent

theorem fresh_share_requires_current (a s c r u : Bool) (h : sharingSend a s c r u = true) :
    a = true ∧ s = true ∧ c = true ∧ r = true ∧ u = true := by
  simp [sharingSend, Bool.and_assoc] at h
  exact h

def revokeExact (active scope confirmed stale exact : Bool) : Bool :=
  active && scope && confirmed && stale && exact

theorem revoke_requires_confirmed_stale (a s c t e : Bool) (h : revokeExact a s c t e = true) :
    a = true ∧ s = true ∧ c = true ∧ t = true ∧ e = true := by
  simp [revokeExact, Bool.and_assoc] at h
  exact h

-- P-GOALCOMMRUN-01: eligible receipt reconciliation can continue after the rule is revoked.
def reconcile (active scope exact pending : Bool) : Bool := active && scope && exact && pending

theorem receipt_requires_exact_current_scope (a s e p : Bool) (h : reconcile a s e p = true) :
    a = true ∧ s = true ∧ e = true ∧ p = true := by
  simp [reconcile, Bool.and_assoc] at h
  exact h

def requestJoin (active scope rule quote oneUse : Bool) : Bool := active && scope && rule && quote && oneUse

theorem join_requires_one_use_current_rule (a s r q u : Bool) (h : requestJoin a s r q u = true) :
    a = true ∧ s = true ∧ r = true ∧ q = true ∧ u = true := by
  simp [requestJoin, Bool.and_assoc] at h
  exact h

#print axioms fresh_share_requires_current
#print axioms revoke_requires_confirmed_stale
#print axioms receipt_requires_exact_current_scope
#print axioms join_requires_one_use_current_rule
end GoalSharingScheduler
