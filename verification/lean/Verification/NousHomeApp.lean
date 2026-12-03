/-
The Nous app's Skills screen and Chat panel reading a Nous's home (2026-12-02). P-SKILLAPP-01..04.
(The Brain's own home rules are Verification/NousHome.lean.)

  apps/nous-mac/Sources/NousMac/NousHome.swift  `parseSkill`, `hookEvents`, `lastCalls`, `gitHubFolder`

The property tests run the real Swift code: P-SKILLAPP-01 against 2,033 SKILL.md cases recorded from the Rust
Brain, the others on generated inputs. These are statements about this model.
-/

namespace NousHomeApp

/-- P-SKILLAPP-01, the rule both programs follow: a skill is valid exactly when its name equals its folder, the
name is allowed, and the description has 1 to 500 characters. -/
def valid (name folder : String) (nameOk : Bool) (descLen : Nat) : Bool :=
  name == folder && nameOk && 1 ≤ descLen && descLen ≤ 500

theorem valid_needs_folder (n f : String) (ok : Bool) (d : Nat) (h : valid n f ok d = true) : n = f := by
  simp [valid] at h; exact h.1.1.1
theorem valid_bounds (n f : String) (ok : Bool) (d : Nat) (h : valid n f ok d = true) : 1 ≤ d ∧ d ≤ 500 := by
  simp [valid] at h; exact ⟨h.1.2, h.2⟩

/-- P-SKILLAPP-03: the journal read as a fold — each server keeps its latest call (a later line wins a tie). -/
def keep (acc : List (String × Nat)) (c : String × Nat) : List (String × Nat) :=
  match acc.find? (·.1 == c.1) with
  | some old => if old.2 > c.2 then acc else c :: acc.filter (·.1 != c.1)
  | none => c :: acc

def lastCalls (cs : List (String × Nat)) : List (String × Nat) := cs.foldl keep []

/-- One entry per server, always. -/
theorem keep_unique (acc : List (String × Nat)) (c : String × Nat)
    (h : (acc.map Prod.fst).Nodup) : ((keep acc c).map Prod.fst).Nodup := by
  unfold keep
  split
  · split
    · exact h
    · simp only [List.map_cons, List.nodup_cons]
      constructor
      · simp [List.mem_map, List.mem_filter]
      · exact (List.Nodup.sublist (List.Sublist.map _ (List.filter_sublist _)) h)
  · next hn =>
    simp only [List.map_cons, List.nodup_cons]
    refine ⟨?_, h⟩
    intro hm
    obtain ⟨x, hx, hxe⟩ := List.mem_map.mp hm
    have := List.find?_eq_none.mp hn x hx
    simp [hxe] at this

theorem lastCalls_unique (cs : List (String × Nat)) : ((lastCalls cs).map Prod.fst).Nodup := by
  unfold lastCalls
  suffices ∀ acc, (acc.map Prod.fst).Nodup → ((cs.foldl keep acc).map Prod.fst).Nodup from this [] (by simp)
  induction cs with
  | nil => intro acc h; exact h
  | cons c cs ih => intro acc h; exact ih _ (keep_unique acc c h)

/-- P-SKILLAPP-04: a folder path is kept only when no part of it is `..`, `.` or empty. -/
def pathOk (parts : List String) : Bool := parts.all (fun p => p != ".." && p != "." && p != "")

theorem pathOk_no_dotdot (parts : List String) (h : pathOk parts = true) : ".." ∉ parts := by
  intro hm
  simp [pathOk, List.all_eq_true] at h
  exact absurd rfl (h ".." hm).1.1

/-- P-SKILLAPP-02: an event's count is the sum of its groups' hook counts. -/
def eventHooks (groups : List (List Nat)) : Nat := (groups.map List.length).sum

theorem eventHooks_nil : eventHooks [] = 0 := rfl
theorem eventHooks_cons (g : List Nat) (gs : List (List Nat)) :
    eventHooks (g :: gs) = g.length + eventHooks gs := by simp [eventHooks]
/-- Adding a hook to any group raises the count by exactly one. -/
theorem eventHooks_add (g : List Nat) (gs : List (List Nat)) (h : Nat) :
    eventHooks ((h :: g) :: gs) = eventHooks (g :: gs) + 1 := by simp [eventHooks]; omega

end NousHomeApp

#print axioms NousHomeApp.valid_needs_folder
#print axioms NousHomeApp.valid_bounds
#print axioms NousHomeApp.keep_unique
#print axioms NousHomeApp.lastCalls_unique
#print axioms NousHomeApp.pathOk_no_dotdot
#print axioms NousHomeApp.eventHooks_cons
#print axioms NousHomeApp.eventHooks_add
