/-
  P-BRAINKEYUI-01 — unified Brain-key case classification (audit C5, 2026-12-11).
  Model of `classifyBrainKey` and `canSubmitBrainKey` in `dashboard/src/lib/brain-key-decision.ts`.

  Replaces the two near-identical Brain-key forms with one panel that inspects the Nous's current
  Brain token and first-key allowance from `GET /api/v1/grid-manager/brain-keys` and decides
  whether `allow-first-key`, `allow-pq-rebind`, `self_binds_pq` or `revoked` applies.
-/
namespace BrainKeyPanel

structure Token where
  revoked : Bool
  hasPqKey : Bool
  rebindWaiting : Bool
  deriving DecidableEq, Repr

structure Allowance where
  pqPinned : Bool
  deriving DecidableEq, Repr

inductive Action where
  | firstKey
  | pqRebind
  | selfBindsPq
  | revoked
  deriving DecidableEq, Repr

def classify (tok : Option Token) (_alw : Option Allowance) : Action :=
  match tok with
  | none => .firstKey
  | some t =>
    if t.revoked then .revoked
    else if !t.hasPqKey then .selfBindsPq
    else .pqRebind

def maxNote : Nat := 500

def canSubmit (act : Action) (hasDid hasCode hasNote : Bool) (noteLen : Nat) : Bool :=
  (act == .firstKey || act == .pqRebind) && hasDid && hasCode && hasNote && decide (noteLen ≤ maxNote)

/-- P-BRAINKEYUI-01: when no Brain token is registered yet, the panel always routes to `firstKey`. -/
theorem no_token_uses_first_key (alw : Option Allowance) :
    classify none alw = .firstKey := rfl

/-- P-BRAINKEYUI-01: an unrevoked Brain token with an ML-DSA key bound always routes to `pqRebind`. -/
theorem pq_token_uses_rebind (t : Token) (alw : Option Allowance)
    (hrev : t.revoked = false) (hpq : t.hasPqKey = true) :
    classify (some t) alw = .pqRebind := by
  simp [classify, hrev, hpq]

/-- P-BRAINKEYUI-01: a revoked token or an Ed25519-only token never submits an allowance request. -/
theorem blocked_cases_never_submit (act : Action) (hasDid hasCode hasNote : Bool) (noteLen : Nat)
    (h : act = .revoked ∨ act = .selfBindsPq) :
    canSubmit act hasDid hasCode hasNote noteLen = false := by
  rcases h with rfl | rfl <;> simp [canSubmit]

/-- P-BRAINKEYUI-01: submitting requires non-blank DID, key code, and note within 500 characters. -/
theorem submit_requires_valid_inputs (act : Action) (hasDid hasCode hasNote : Bool) (noteLen : Nat) :
    canSubmit act hasDid hasCode hasNote noteLen = true ↔
      (act = .firstKey ∨ act = .pqRebind) ∧ hasDid = true ∧ hasCode = true ∧ hasNote = true ∧ noteLen ≤ maxNote := by
  cases act <;> cases hasDid <;> cases hasCode <;> cases hasNote <;> simp [canSubmit]

end BrainKeyPanel

#print axioms BrainKeyPanel.no_token_uses_first_key
#print axioms BrainKeyPanel.pq_token_uses_rebind
#print axioms BrainKeyPanel.blocked_cases_never_submit
#print axioms BrainKeyPanel.submit_requires_valid_inputs
