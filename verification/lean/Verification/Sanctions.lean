/-
Model of grid/src/api/portal/check-frozen.ts (2026-12-01): the person is the verified session's,
and an action route is refused when that person is frozen or banned (banned first).
P-SANCTION-01. Nothing is bounded.
-/
namespace Sanctions

inductive Verdict where | pass | banned | frozen
  deriving DecidableEq

def check (isAction : Bool) (person : Option Nat) (flags : Nat → Option (Bool × Bool)) : Verdict :=
  if !isAction then .pass else
  match person with
  | none => .pass
  | some p =>
    match flags p with
    | none => .pass
    | some (fr, bn) => if bn then .banned else if fr then .frozen else .pass

theorem sanctioned_stopped (p : Nat) (flags : Nat → Option (Bool × Bool)) (fr bn : Bool)
    (h : flags p = some (fr, bn)) (hs : fr = true ∨ bn = true) : check true (some p) flags ≠ .pass := by
  unfold check; simp only [Bool.not_true, if_false, h]
  rcases hs with h1 | h1 <;> cases bn <;> cases fr <;> simp_all

theorem reads_pass (person : Option Nat) (flags : Nat → Option (Bool × Bool)) : check false person flags = .pass := by
  simp [check]

theorem banned_first (p : Nat) (flags : Nat → Option (Bool × Bool)) (fr : Bool) (h : flags p = some (fr, true)) :
    check true (some p) flags = .banned := by
  simp [check, h]

end Sanctions

#print axioms Sanctions.sanctioned_stopped
#print axioms Sanctions.reads_pass
#print axioms Sanctions.banned_first
