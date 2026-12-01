/-
Model of the traffic counter (grid/src/traffic/traffic-counter.ts). Minutes are naturals; the kept
counts are a list of (minute, count). `evict` keeps only minutes in the window (cur − W, cur];
`snapshot` lists the W minutes ending at `cur`, oldest first, with the kept count or 0.
P-TRAFFIC-01: a snapshot has exactly W entries, consecutive, ending at `cur`.
P-TRAFFIC-03: after an evict every kept minute is inside the window (so at most W distinct minutes).
Nothing is bounded.
-/
namespace TrafficCounts

def inWindow (w cur m : Nat) : Bool := decide (m ≤ cur) && decide (cur < m + w)

def evict (w cur : Nat) (kept : List (Nat × Nat)) : List (Nat × Nat) :=
  kept.filter (fun p => inWindow w cur p.1)

def lookup (kept : List (Nat × Nat)) (m : Nat) : Nat :=
  match kept.find? (fun p => p.1 == m) with
  | some p => p.2
  | none => 0

/-- The window's minutes, oldest first: cur + 1 − w, …, cur (w ≤ cur + 1). -/
def minutes (w cur : Nat) : List Nat := (List.range w).map (fun i => cur + 1 - w + i)

def snapshot (w cur : Nat) (kept : List (Nat × Nat)) : List (Nat × Nat) :=
  (minutes w cur).map (fun m => (m, lookup kept m))

theorem snapshot_length (w cur : Nat) (kept : List (Nat × Nat)) : (snapshot w cur kept).length = w := by
  simp [snapshot, minutes]

theorem snapshot_minute (w cur : Nat) (kept : List (Nat × Nat)) (i : Nat) (h : i < w) :
    ((snapshot w cur kept)[i]'(by simp [snapshot_length]; exact h)).1 = cur + 1 - w + i := by
  simp [snapshot, minutes]

/-- The last minute of a snapshot is `cur` (w ≥ 1, w ≤ cur + 1). -/
theorem snapshot_last (w cur : Nat) (kept : List (Nat × Nat)) (h1 : 1 ≤ w) (h2 : w ≤ cur + 1) :
    ((snapshot w cur kept)[w - 1]'(by simp [snapshot_length]; omega)).1 = cur := by
  rw [snapshot_minute w cur kept (w - 1) (by omega)]
  omega

/-- P-TRAFFIC-03: every minute kept after an evict lies in the window. -/
theorem evict_in_window (w cur : Nat) (kept : List (Nat × Nat)) (p : Nat × Nat) (h : p ∈ evict w cur kept) :
    p.1 ≤ cur ∧ cur < p.1 + w := by
  simp [evict, inWindow] at h
  exact ⟨h.2.1, h.2.2⟩

/-- Nothing outside the window survives an evict. -/
theorem evict_drops_old (w cur : Nat) (kept : List (Nat × Nat)) (p : Nat × Nat) (h : p.1 + w ≤ cur) :
    p ∉ evict w cur kept := by
  intro hp
  have := (evict_in_window w cur kept p hp).2
  omega

/-- Evicting twice is evicting once (a snapshot after a record changes nothing more). -/
theorem evict_idem (w cur : Nat) (kept : List (Nat × Nat)) : evict w cur (evict w cur kept) = evict w cur kept := by
  simp [evict, List.filter_filter]

/-! ## Counting (P-TRAFFIC-02): counts as a function minute → count.
`recordF` drops every minute outside the window, then adds 1 to `cur`. -/

def evictF (w cur : Nat) (k : Nat → Nat) : Nat → Nat := fun m => if inWindow w cur m then k m else 0

def recordF (w cur : Nat) (k : Nat → Nat) : Nat → Nat :=
  fun m => if m = cur then evictF w cur k m + 1 else evictF w cur k m

/-- A message adds exactly 1 to its own minute (w ≥ 1). -/
theorem record_adds_one (w cur : Nat) (k : Nat → Nat) (hw : 1 ≤ w) : recordF w cur k cur = k cur + 1 := by
  have : inWindow w cur cur = true := by simp [inWindow]; omega
  simp [recordF, evictF, this]

/-- …and changes no other minute of the window. -/
theorem record_other (w cur m : Nat) (k : Nat → Nat) (hm : m ≠ cur) (hw : inWindow w cur m = true) :
    recordF w cur k m = k m := by
  simp [recordF, evictF, hm, hw]

/-- Outside the window nothing is counted. -/
theorem record_outside (w cur m : Nat) (k : Nat → Nat) (hm : inWindow w cur m = false) (hne : m ≠ cur) :
    recordF w cur k m = 0 := by
  simp [recordF, evictF, hm, hne]

/-- Over a run of messages all in minute `cur`, starting from nothing: the count is the number of messages. -/
theorem record_n (w cur n : Nat) (hw : 1 ≤ w) :
    (Nat.repeat (recordF w cur) n (fun _ => 0)) cur = n := by
  induction n with
  | zero => simp [Nat.repeat]
  | succ n ih => simp only [Nat.repeat]; rw [record_adds_one w cur _ hw, ih]

end TrafficCounts

#print axioms TrafficCounts.snapshot_length
#print axioms TrafficCounts.snapshot_minute
#print axioms TrafficCounts.snapshot_last
#print axioms TrafficCounts.evict_in_window
#print axioms TrafficCounts.evict_drops_old
#print axioms TrafficCounts.evict_idem
#print axioms TrafficCounts.record_adds_one
#print axioms TrafficCounts.record_other
#print axioms TrafficCounts.record_outside
#print axioms TrafficCounts.record_n
