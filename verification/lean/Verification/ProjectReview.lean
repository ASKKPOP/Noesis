namespace ProjectReview

-- P-GREV-01. Milliseconds since epoch. The schedule row is locked when read.
def changeSchedule (nextRun : Option Nat) (enabled : Bool) (now : Nat) : Option Nat :=
  if enabled then some (nextRun.getD now) else none

def update (owner active : Bool) (head rev : Nat) (nextRun : Option Nat) (enable : Bool) (now : Nat) :=
  if owner ∧ active ∧ head = rev then changeSchedule nextRun enable now else nextRun

theorem owner_current (owner active : Bool) (head rev : Nat) (nextRun : Option Nat)
    (enable : Bool) (now : Nat)
    (changed : update owner active head rev nextRun enable now ≠ nextRun) :
    owner = true ∧ active = true ∧ head = rev := by
  unfold update at changed
  split at changed <;> simp_all

def week := 604800000

def dueReview (nextRun : Option Nat) (active : Bool) (now : Nat) : Option Nat :=
  match nextRun with
  | none => none
  | some due =>
    if active ∧ due ≤ now then some (due + (1 + (now - due) / week) * week)
    else none

theorem pause_blocks_review (nextRun : Option Nat) (active : Bool) (now tick : Nat) :
    dueReview (changeSchedule nextRun false now) active tick = none := by
  simp [changeSchedule, dueReview]

theorem retry_preserves_deadline (nextRun : Option Nat) (now later : Nat) :
    changeSchedule (changeSchedule nextRun true now) true later = changeSchedule nextRun true now := by
  simp [changeSchedule]

theorem eligible (nextRun : Option Nat) (active : Bool) (now : Nat) :
    (dueReview nextRun active now).isSome = true ↔
      active = true ∧ ∃ due, nextRun = some due ∧ due ≤ now := by
  cases nextRun with
  | none => simp [dueReview]
  | some due => simp [dueReview]

theorem first_future_week (due now next : Nat) (active : Bool)
    (h : dueReview (some due) active now = some next) :
    now < next ∧ next ≤ now + week ∧ (next - due) % week = 0 ∧
      dueReview (some next) active now = none := by
  simp only [dueReview] at h
  split at h
  · simp only [Option.some.injEq] at h
    have hf : now < next := by unfold week at h; omega
    simp only [dueReview, if_neg (show ¬(active = true ∧ next ≤ now) from by omega)]
    refine ⟨hf, ?_, ?_, trivial⟩
    · unfold week at *; omega
    · rw [← h, Nat.add_sub_cancel_left, Nat.mul_mod_left]
  · contradiction

-- P-GREV-02. One UTC week's present weekday readings, with absolute hour indices.
structure Reading where
  hour : Nat
  value : Nat

def best : List Reading → Option Reading
  | [] => none
  | x :: xs =>
    match best xs with
    | none => some x
    | some y => if x.value > y.value ∨ (x.value = y.value ∧ x.hour ≤ y.hour)
                then some x else some y

def peak (xs : List Reading) := if xs.length = 120 then best xs else none

theorem complete_week (xs : List Reading) : (peak xs).isSome = true ↔ xs.length = 120 := by
  unfold peak
  split
  · cases xs with
    | nil => simp_all
    | cons x xs =>
      simp only [best]
      split
      · simp_all
      · split <;> simp_all
  · simp_all

theorem earliest_maximum (xs : List Reading) (y : Reading) (h : best xs = some y) :
    y ∈ xs ∧ ∀ z ∈ xs, z.value ≤ y.value ∧ (z.value = y.value → y.hour ≤ z.hour) := by
  induction xs generalizing y with
  | nil => simp [best] at h
  | cons x xs ih =>
    simp only [best] at h
    cases he : best xs with
    | none =>
      rw [he] at h
      have empty : xs = [] := by
        cases xs with
        | nil => rfl
        | cons a l =>
          simp only [best] at he
          split at he
          · contradiction
          · split at he <;> contradiction
      simp_all
    | some winner =>
      rw [he] at h
      obtain ⟨mem, maximal⟩ := ih winner he
      simp only at h
      split at h <;> simp only [Option.some.injEq] at h <;> subst y
      · refine ⟨List.mem_cons_self _ _, ?_⟩
        intro z hz
        rcases List.mem_cons.mp hz with rfl | tail
        · simp
        · have := maximal z tail; omega
      · refine ⟨List.mem_cons_of_mem _ mem, ?_⟩
        intro z hz
        rcases List.mem_cons.mp hz with rfl | tail
        · omega
        · exact maximal z tail

def review (revisionId : Nat) (isSimulation : Bool) (a b : List Reading) :=
  (revisionId, isSimulation, peak a, peak b)

theorem labeled_peaks (rev : Nat) (sim : Bool) (a b : List Reading) :
    let result := review rev sim a b
    result.1 = rev ∧ result.2.1 = sim ∧
      (result.2.2.1.isSome = true ↔ a.length = 120) ∧
      (result.2.2.2.isSome = true ↔ b.length = 120) := by
  simp [review, complete_week]

#print axioms owner_current
#print axioms labeled_peaks
#print axioms pause_blocks_review
#print axioms retry_preserves_deadline
#print axioms eligible
#print axioms first_future_week
#print axioms complete_week
#print axioms earliest_maximum

end ProjectReview
