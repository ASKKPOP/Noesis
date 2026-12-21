namespace PublicationScheduler
-- P-PYGOALPUBSCHED-01 / P-RSGOALPUBSCHED-01
-- One durable cursor over two outstanding keys, with only the currently joined scope eligible.
def next (cursor : Bool) (one two : Bool) : Option Bool :=
  if one && two then some (!cursor) else if one then some false else if two then some true else none
theorem rotate (cursor : Bool) : next cursor true true = some (!cursor) := by rfl
theorem foreignOneDenied (cursor : Bool) : next cursor false true = some true := by rfl
theorem foreignTwoDenied (cursor : Bool) : next cursor true false = some false := by rfl
def publication (ready current inScope closure claimed approved : Bool) : Bool := ready && current && inScope && !closure && !claimed && approved
theorem inactive (c s w k a : Bool) : publication false c s w k a = false := by simp [publication]
theorem closureDominates (r c s k a : Bool) : publication r c s true k a = false := by simp [publication]
theorem neverResend (r c s w a : Bool) : publication r c s w true a = false := by simp [publication]
def reconcile (exact revoked posted : Bool) : Bool × Bool := (exact && revoked, exact && posted)
theorem revokedReceipt (e : Bool) : reconcile e true true = (e,e) := by simp [reconcile]
end PublicationScheduler
