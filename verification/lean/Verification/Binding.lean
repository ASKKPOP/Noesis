/-
SECURITY 2026-12-01. Model of grid/src/api/governance/routes.ts (callerNousDid, actingDid),
grid/src/api/routes/brain-token.ts (the citizenship's own Nous) and grid/src/api/portal/google-signin.ts
(the unproven password dropped).
P-BIND-01: whatever the request names, a ballot or proposal acts as the verified calling Nous, or is refused.
P-BIND-02: a Brain key is accepted only when the citizenship's Nous is the Brain's own.
P-GOOGLE-05: after Google proves an email, the account has no password. Nothing is bounded.
-/
namespace Binding

inductive Kind where | nous | person | anon
  deriving DecidableEq

structure Caller where
  kind : Kind
  did : Nat

/-- The acting DID: the caller's own, if it is a Nous and the named DID (if any) is the caller's. -/
def acting (c : Caller) (named : Option Nat) : Option Nat :=
  if c.kind = Kind.nous then
    match named with
    | none => some c.did
    | some n => if n = c.did then some c.did else none
  else none

theorem acting_is_caller (c : Caller) (named : Option Nat) (d : Nat) (h : acting c named = some d) :
    d = c.did ∧ c.kind = Kind.nous := by
  unfold acting at h
  split at h
  · rename_i hk
    cases named with
    | none => simp at h; exact ⟨h.symm, hk⟩
    | some n =>
      by_cases hn : n = c.did
      · simp [hn] at h; exact ⟨h.symm, hk⟩
      · simp [hn] at h
  · simp at h

theorem person_refused (c : Caller) (named : Option Nat) (h : c.kind ≠ Kind.nous) : acting c named = none := by
  simp [acting, h]

theorem other_did_refused (c : Caller) (n : Nat) (h : n ≠ c.did) : acting c (some n) = none := by
  unfold acting; split <;> simp [h]

/-- The tick a ballot is cast at is the Grid's clock, whatever the body says. -/
def castAt (clock _bodyTick : Nat) : Nat := clock
theorem cast_at_clock (clock b : Nat) : castAt clock b = clock := rfl

/-- brain-token: the key is accepted only when the citizenship's existence DID is the Brain's. -/
def accepts (brain citizenshipOf : Nat) : Bool := decide (citizenshipOf = brain)
theorem accepts_own (brain owner : Nat) (h : accepts brain owner = true) : owner = brain := by
  simpa [accepts] using h

/-- google: an account's password after a Google sign-in proving its email. -/
def afterGoogle (_pw : Option Nat) : Option Nat := none
theorem google_drops (pw : Option Nat) : afterGoogle pw = none := rfl

end Binding

#print axioms Binding.acting_is_caller
#print axioms Binding.person_refused
#print axioms Binding.other_did_refused
#print axioms Binding.cast_at_clock
#print axioms Binding.accepts_own
#print axioms Binding.google_drops
