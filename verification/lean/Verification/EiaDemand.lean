namespace EiaDemand

structure Reading where
  hour : Nat
  ciso : Bool
  mw : Option Nat
  deriving DecidableEq

def observed (now : Nat) (r : Reading) : Bool :=
  r.ciso && r.mw.isSome && decide (r.hour ≤ now)

def latest (now : Nat) (rows : List Reading) : Option Nat :=
  ((rows.filter (observed now)).map Reading.hour).max?

def midnight (hour : Nat) : Nat := hour - hour % 24

def selectHours (cutoff : Nat) (raw : Nat → Option Nat) : List (Option Nat) :=
  (List.range 336).map fun offset => raw (cutoff - 336 + offset)

def rawAt (now hour : Nat) (rows : List Reading) : Option Nat :=
  (rows.find? fun row => observed now row && decide (row.hour = hour)).bind Reading.mw

-- P-EIA-01
theorem eligible_ciso (now : Nat) (r : Reading) (h : observed now r = true) :
    r.ciso = true ∧ r.mw.isSome = true ∧ r.hour ≤ now := by
  simpa [observed, Bool.and_eq_true, and_assoc] using h

theorem latest_observation (now hour : Nat) (rows : List Reading)
    (h : latest now rows = some hour) :
    (∃ row ∈ rows, observed now row = true ∧ row.hour = hour) ∧
    (∀ row ∈ rows, observed now row = true → row.hour ≤ hour) := by
  have hm := (List.max?_eq_some_iff Nat.le_refl
    (fun a b => by omega) (fun _ _ _ => Nat.max_le)).mp h
  obtain ⟨row, hin, heq⟩ := List.mem_map.mp hm.1
  obtain ⟨hrow, hobs⟩ := List.mem_filter.mp hin
  refine ⟨⟨row, hrow, hobs, heq⟩, ?_⟩
  intro other hother hobsOther
  exact hm.2 other.hour (List.mem_map.mpr ⟨other, List.mem_filter.mpr ⟨hother, hobsOther⟩, rfl⟩)

theorem midnight_bounds (hour : Nat) :
    midnight hour % 24 = 0 ∧ midnight hour ≤ hour ∧ hour < midnight hour + 24 := by
  unfold midnight
  omega

theorem exact_window (cutoff : Nat) (raw : Nat → Option Nat) :
    (selectHours cutoff raw).length = 336 := by
  simp [selectHours]

theorem preserve_hour (cutoff offset : Nat) (raw : Nat → Option Nat) (h : offset < 336) :
    (selectHours cutoff raw)[offset]? = some (raw (cutoff - 336 + offset)) := by
  simp [selectHours, List.getElem?_range, h]

theorem raw_evidence (now hour mw : Nat) (rows : List Reading) (h : rawAt now hour rows = some mw) :
    ∃ row ∈ rows, row.ciso = true ∧ row.hour = hour ∧ row.hour ≤ now ∧ row.mw = some mw := by
  unfold rawAt at h
  cases hfind : rows.find? (fun row => observed now row && decide (row.hour = hour)) with
  | none => simp [hfind] at h
  | some row =>
    simp only [hfind, Option.some_bind] at h
    have ht := List.find?_some hfind
    have hm := List.mem_of_find?_eq_some hfind
    have hs : observed now row = true ∧ row.hour = hour := by
      simpa [Bool.and_eq_true] using ht
    have hobs := eligible_ciso now row hs.1
    exact ⟨row, hm, hobs.1, hs.2, hobs.2.2, h⟩

#print axioms eligible_ciso
#print axioms latest_observation
#print axioms midnight_bounds
#print axioms exact_window
#print axioms preserve_hour
#print axioms raw_evidence

end EiaDemand
