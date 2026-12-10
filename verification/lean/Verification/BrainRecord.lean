/-
The Nous keeps running when the app quits (2026-12-03, D-APP-12). P-BGRUN-01.
A Brain left running is taken back only when started as the app would start it now (2026-12-10). P-BGRUN-03.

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

/-! ## P-BGRUN-03: how the Brain was started -/

/-- `decide` with the stamps: the record's (none in an older app's record) and the one for a start now
(none when no Brain could be started). `fresh` is the Swift `launch == nil || record.launch == launch`. -/
def fresh (recorded now : Option Nat) : Bool :=
  match now with
  | none => true
  | some n => recorded == some n

def decideL (record : Option (Nat × Nat × Option Nat)) (seen : Option Seen) (port : Nat) (portAnswers : Bool)
    (now : Option Nat) : Decision :=
  match record, seen with
  | some (pid, rport, rl), some s =>
    if s.alive && s.same then (if rport == port && s.answers && fresh rl now then .adopt else .replace pid)
    else (if portAnswers then .portTaken else .start)
  | _, _ => if portAnswers then .portTaken else .start

/-- The record without its stamp, as `decide` reads it. -/
def bare (record : Option (Nat × Nat × Option Nat)) : Option (Nat × Nat) := record.map fun (p, q, _) => (p, q)

/-- P-BGRUN-03: a Brain is taken back only when it was started as the app would start it now. -/
theorem bgrun_03_adopt_fresh (r : Option (Nat × Nat × Option Nat)) (s : Option Seen) (port : Nat) (pa : Bool)
    (now : Nat) (h : decideL r s port pa (some now) = .adopt) : ∃ pid rport, r = some (pid, rport, some now) := by
  unfold decideL at h
  split at h
  · rename_i pid rport rl sv
    split at h
    · split at h
      · rename_i hp
        simp [fresh] at hp
        exact ⟨pid, rport, by rw [hp.2]⟩
      · cases h
    · split at h <;> cases h
  · split at h <;> cases h

/-- P-BGRUN-03: a Brain started another way, which the app would otherwise have taken back, is the one stopped. -/
theorem bgrun_03_stale_replaced (pid rport : Nat) (rl : Option Nat) (s : Option Seen) (port : Nat) (pa : Bool) (now : Nat)
    (stale : rl ≠ some now) (h : decide (some (pid, rport)) s port pa = .adopt) :
    decideL (some (pid, rport, rl)) s port pa (some now) = .replace pid := by
  have hf : fresh rl (some now) = false := by simp [fresh, stale]
  unfold decide at h
  unfold decideL
  cases s with
  | none => simp at h; split at h <;> cases h
  | some sv =>
    simp only at h ⊢
    split at h
    · rename_i hs
      simp [hs, hf]
    · split at h <;> cases h

/-- P-BGRUN-03: the stamp changes nothing else — whatever is not "adopt" is decided as before. -/
theorem bgrun_03_else_unchanged (r : Option (Nat × Nat × Option Nat)) (s : Option Seen) (port : Nat) (pa : Bool)
    (now : Option Nat) (h : decide (bare r) s port pa ≠ .adopt) : decideL r s port pa now = decide (bare r) s port pa := by
  unfold decide at h ⊢
  unfold decideL
  cases r with
  | none => simp [bare]
  | some t =>
    obtain ⟨pid, rport, rl⟩ := t
    cases s with
    | none => simp [bare]
    | some sv =>
      simp only [bare, Option.map] at h ⊢
      by_cases hs : (sv.alive && sv.same) = true
      · simp only [hs, if_true] at h ⊢
        by_cases hp : (rport == port && sv.answers) = true
        · simp [hp] at h
        · simp [hp]
      · simp [hs]

/-- P-BGRUN-03: when no Brain could be started now, the running one is kept exactly as before. -/
theorem bgrun_03_nothing_to_start (pid rport : Nat) (rl : Option Nat) (s : Option Seen) (port : Nat) (pa : Bool) :
    decideL (some (pid, rport, rl)) s port pa none = decide (some (pid, rport)) s port pa := by
  unfold decideL decide
  cases s <;> simp [fresh]

end BrainRecord
