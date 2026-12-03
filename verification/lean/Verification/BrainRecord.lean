/-
The Nous keeps running when the app quits (2026-12-03, D-APP-12). P-BGRUN-01.

  apps/nous-mac/Sources/NousMac/BrainRecord.swift  `decide`

The property tests run the real Swift on generated cases and check the identity test on a real process.
-/

namespace BrainRecord

structure Seen where
  alive : Bool
  same : Bool
  answers : Bool

inductive Decision | adopt | start | replace (pid : Nat) | portTaken
  deriving DecidableEq

/-- `decide`: (record pid, record port), what was seen, the settings' port, whether the port answers. -/
def decide (record : Option (Nat × Nat)) (seen : Option Seen) (port : Nat) (portAnswers : Bool) : Decision :=
  match record, seen with
  | some (pid, rport), some s =>
    if s.alive && s.same then (if rport == port && s.answers then .adopt else .replace pid)
    else (if portAnswers then .portTaken else .start)
  | _, _ => if portAnswers then .portTaken else .start

/-- P-BGRUN-01: the app adopts only a Brain that is alive, the same process, on the port, and answers it. -/
theorem bgrun_01_adopt (r : Option (Nat × Nat)) (s : Option Seen) (port : Nat) (pa : Bool) (h : decide r s port pa = .adopt) :
    ∃ pid sv, r = some (pid, port) ∧ s = some sv ∧ sv.alive = true ∧ sv.same = true ∧ sv.answers = true := by
  unfold decide at h
  split at h
  · rename_i pid rport sv
    split at h
    · rename_i hs
      split at h
      · rename_i hp
        simp at hs hp
        exact ⟨pid, sv, by rw [hp.1], rfl, hs.1, hs.2, hp.2⟩
      · cases h
    · split at h <;> cases h
  · split at h <;> cases h

/-- P-BGRUN-01: the app stops only the recorded process, and only when it is alive and the same process. -/
theorem bgrun_01_replace (r : Option (Nat × Nat)) (s : Option Seen) (port : Nat) (pa : Bool) (pid : Nat)
    (h : decide r s port pa = .replace pid) : ∃ rport sv, r = some (pid, rport) ∧ s = some sv ∧ sv.alive = true ∧ sv.same = true := by
  unfold decide at h
  split at h
  · rename_i p rport sv
    split at h
    · rename_i hs
      split at h
      · cases h
      · injection h with h; subst h; simp at hs; exact ⟨rport, sv, rfl, rfl, hs.1, hs.2⟩
    · split at h <;> cases h
  · split at h <;> cases h

/-- P-BGRUN-01: with no live record of its own, a busy port is reported, never started over. -/
theorem bgrun_01_port_taken (port : Nat) : decide none none port true = .portTaken := rfl

end BrainRecord
