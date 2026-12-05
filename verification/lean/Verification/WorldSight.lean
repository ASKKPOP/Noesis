/-
A Rust Brain on a Grid looks at its surroundings (port piece P4 PR 2, 2026-12-05).
P-SIGHT-01, P-SIGHT-02, P-SIGHT-03, P-SIGHT-04.

  brain-rs/src/aisthesis.rs     `Aisthesis::perceive`, `salient`
  brain-rs/server/src/tick.rs   `refresh_world_sight`, `perceive`

A world is a status (or nothing) for each subject. The property tests run the real Rust code and
brain/parity/fixtures/ticks_grid_body.json pins it to Python; these are statements about this model.
A world that changes while the Brain reads is verification/tla/WorldSight.tla.
-/

namespace WorldSight

/-- Whether sight call `call` reads the Grid: nothing cached yet, or every `every`-th call. -/
def due (every call : Nat) (cached : Bool) : Bool := !cached || call % every == 1

/-- P-SIGHT-01: once something is cached (a failed read caches an empty world), a read happens
exactly on the calls that leave remainder 1. -/
theorem due_when_cached (every call : Nat) : due every call true = true ↔ call % every = 1 := by
  simp [due]

/-- P-SIGHT-01: two reading calls are at least `every` calls apart. -/
theorem reads_are_apart (every a b : Nat) (ha : a % every = 1) (hb : b % every = 1) (h : a < b) :
    a + every ≤ b := by
  have e1 := Nat.div_add_mod a every
  have e2 := Nat.div_add_mod b every
  rw [ha] at e1
  rw [hb] at e2
  have hq : a / every < b / every := by
    apply Nat.lt_of_not_le
    intro hle
    have := Nat.mul_le_mul_left every hle
    omega
  have := Nat.mul_le_mul_left every (Nat.succ_le_of_lt hq)
  rw [Nat.mul_succ] at this
  omega

abbrev World := Nat → Option Nat

/-- Subjects that came or went. -/
def moved (subjects : List Nat) (old new : World) : List Nat :=
  subjects.filter fun s => (old s).isSome != (new s).isSome

/-- Subjects present both times with another status. -/
def changed (subjects : List Nat) (old new : World) : List Nat :=
  subjects.filter fun s => (old s).isSome && (new s).isSome && old s != new s

/-- One look: nothing the first time; comings and goings first, at most twelve. -/
def noticed (subjects : List Nat) (model : Option World) (new : World) : List Nat :=
  match model with
  | none => []
  | some old => (moved subjects old new ++ changed subjects old new).take 12

/-- P-SIGHT-03: the first look notices nothing. -/
theorem first_look_is_silent (subjects : List Nat) (new : World) : noticed subjects none new = [] := rfl

/-- P-SIGHT-03: the same world twice notices nothing. -/
theorem same_world_is_silent (subjects : List Nat) (w : World) : noticed subjects (some w) w = [] := by
  have hm : moved subjects w w = [] := by simp [moved]
  have hc : changed subjects w w = [] := by simp [changed]
  simp [noticed, hm, hc]

/-- P-SIGHT-03: whatever is noticed really differs. -/
theorem noticed_differs (subjects : List Nat) (old new : World) (s : Nat)
    (h : s ∈ noticed subjects (some old) new) : s ∈ subjects ∧ old s ≠ new s := by
  have h := List.mem_of_mem_take h
  rcases List.mem_append.mp h with h | h
  · obtain ⟨hs, hp⟩ := List.mem_filter.mp h
    refine ⟨hs, fun e => ?_⟩
    simp [e] at hp
  · obtain ⟨hs, hp⟩ := List.mem_filter.mp h
    refine ⟨hs, fun e => ?_⟩
    simp [e] at hp

/-- P-SIGHT-03: at most twelve. -/
theorem at_most_twelve (subjects : List Nat) (model : Option World) (new : World) :
    (noticed subjects model new).length ≤ 12 := by
  cases model with
  | none => simp [noticed]
  | some old => exact List.length_take_le _ _

/-- P-SIGHT-03: with fewer than twelve differences nothing is left out. -/
theorem all_kept_when_few (subjects : List Nat) (old new : World)
    (h : (moved subjects old new ++ changed subjects old new).length ≤ 12) :
    noticed subjects (some old) new = moved subjects old new ++ changed subjects old new :=
  List.take_of_length_le h

/-- P-SIGHT-03: a change is kept only when every coming and going is kept before it. -/
theorem comings_and_goings_first (subjects : List Nat) (old new : World)
    (h : (moved subjects old new).length < (noticed subjects (some old) new).length) :
    moved subjects old new <+: noticed subjects (some old) new := by
  have hlen : (noticed subjects (some old) new).length ≤ 12 := at_most_twelve _ _ _
  have hm : (moved subjects old new).length ≤ 12 := by omega
  simp only [noticed]
  rw [List.take_append_eq_append_take, List.take_of_length_le hm]
  exact List.prefix_append _ _

/-- Curiosity stirred by `n` salient percepts, in tenths. -/
def curiosityTenths (salient : Nat) : Nat := min salient 3

/-- P-SIGHT-04: never more than three tenths, and something exactly when something was salient. -/
theorem curiosity_bounded (n : Nat) : curiosityTenths n ≤ 3 ∧ (curiosityTenths n = 0 ↔ n = 0) := by
  unfold curiosityTenths
  omega

/-- The memory written at a look: one when something came or went, none otherwise. -/
def memories (salient : Nat) : Nat := if salient = 0 then 0 else 1

/-- P-SIGHT-04: at most one memory a tick, and none when nothing came or went. -/
theorem one_memory_at_most (n : Nat) : memories n ≤ 1 ∧ (memories n = 0 ↔ n = 0) := by
  unfold memories
  split <;> simp_all

end WorldSight

#print axioms WorldSight.due_when_cached
#print axioms WorldSight.reads_are_apart
#print axioms WorldSight.first_look_is_silent
#print axioms WorldSight.same_world_is_silent
#print axioms WorldSight.noticed_differs
#print axioms WorldSight.at_most_twelve
#print axioms WorldSight.all_kept_when_few
#print axioms WorldSight.comings_and_goings_first
#print axioms WorldSight.curiosity_bounded
#print axioms WorldSight.one_memory_at_most
