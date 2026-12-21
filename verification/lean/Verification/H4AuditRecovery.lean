namespace H4AuditRecovery
-- P-H4AUDIT-01: recovery cannot re-append a durable or in-memory correlation, or a legacy unknown.
@[simp] def append (reserved correlated memory persisted clean : Bool) :=
    reserved && correlated && !memory && !persisted && clean
theorem onlyAbsent (r c m p h : Bool) (ok : append r c m p h = true) :
    r = true ∧ c = true ∧ m = false ∧ p = false ∧ h = true := by
  cases r <;> cases c <;> cases m <;> cases p <;> cases h <;> simp_all [append]
@[simp] def link (correlation exact persisted : Bool) := correlation && exact && persisted
theorem linkedExact (c e p : Bool) (ok : link c e p = true) : c = true ∧ e = true ∧ p = true := by
  cases c <;> cases e <;> cases p <;> simp_all [link]
-- P-H4AUDIT-02: later durable persistence requires no outstanding barrier and a durable H4 event.
@[simp] def persistLater (barrier persisted : Bool) := !barrier && persisted
theorem noOvertake (b p : Bool) (ok : persistLater b p = true) : b = false ∧ p = true := by
  cases b <;> cases p <;> simp_all [persistLater]
-- P-H4AUDIT-03: claim needs current protected proof independently of receipt recovery.
@[simp] def claim (proof eligible issuer : Bool) := proof && eligible && issuer
theorem currentProof (p e i : Bool) (ok : claim p e i = true) : p = true := by
  cases p <;> cases e <;> cases i <;> simp_all [claim]
#print axioms onlyAbsent
#print axioms linkedExact
#print axioms noOvertake
#print axioms currentProof
end H4AuditRecovery
