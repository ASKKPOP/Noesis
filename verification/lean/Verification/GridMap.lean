/-
Model of the Grid Station View's pure part, `dashboard/src/components/worldmap/grid-model.ts`:
`applyViewerEvent` (how the map's state changes as browser messages arrive), `wingSummary` (the
per-wing counts) and the rule of `parseGridData` that a Grid with any bad parcel is refused whole.

A message is already parsed here (`none` = not a well-formed viewer message); how text becomes a
message is checked by the property tests. Nothing is bounded: any Grids, parcels, origins, events.
-/

namespace GridMap

/-! ## The map's state (P-GRIDMAP-01, P-GRIDMAP-02) -/

inductive Msg (G P : Type) where
  | ready (g : G) (ps : List P)
  | state (g : G) (i : Option P)
  | error

structure St (G P : Type) where
  grid : Option G
  parcels : List P
  inside : Option P
  err : Bool

variable {G P O : Type} [DecidableEq G] [DecidableEq P] [DecidableEq O]

def init : St G P := ⟨none, [], none, false⟩

/-- A well-formed message from the viewer, applied. -/
def accept (s : St G P) : Msg G P → St G P
  | .ready g ps => ⟨some g, ps, none, false⟩
  | .state g i =>
      if s.grid = some g then
        match i with
        | none => { s with inside := none }
        | some p => if p ∈ s.parcels then { s with inside := some p } else s
      else s
  | .error => { s with err := true }

/-- `applyViewerEvent`: from origin `o`, from the viewer window or not, carrying `m`. -/
def apply (own : O) (s : St G P) (o : O) (fromViewer : Bool) (m : Option (Msg G P)) : St G P :=
  if o = own ∧ fromViewer = true then
    match m with
    | none => s
    | some m => accept s m
  else s

/-- P-GRIDMAP-01: a message not from the viewer window on the page's own origin, or not a
well-formed viewer message, changes nothing. -/
theorem apply_rejects (own : O) (s : St G P) (o : O) (v : Bool) (m : Option (Msg G P))
    (h : o ≠ own ∨ v = false ∨ m = none) : apply own s o v m = s := by
  unfold apply
  rcases h with h | h | h
  · simp [h]
  · simp [h]
  · subst h; split <;> rfl

/-- What the map always holds: the parcel shown is none or listed; no Grid, no parcel shown. -/
def Inv (s : St G P) : Prop :=
  (s.inside = none ∨ ∃ p, s.inside = some p ∧ p ∈ s.parcels) ∧ (s.grid = none → s.inside = none)

omit [DecidableEq G] [DecidableEq P] in
theorem init_inv : Inv (init : St G P) := by
  simp [Inv, init]

theorem accept_inv (s : St G P) (m : Msg G P) (h : Inv s) : Inv (accept s m) := by
  cases m with
  | ready g ps => simp [accept, Inv]
  | state g i =>
      unfold accept
      by_cases hg : s.grid = some g
      · simp only [hg, if_true]
        cases i with
        | none => exact ⟨Or.inl rfl, fun _ => rfl⟩
        | some p =>
            by_cases hp : p ∈ s.parcels
            · simp only [hp, if_true]
              exact ⟨Or.inr ⟨p, rfl, hp⟩, fun hn => by simp [hg] at hn⟩
            · simp only [hp, if_false]; exact h
      · simp only [hg, if_false]; exact h
  | error => exact ⟨h.1, h.2⟩

/-- P-GRIDMAP-02, one step: any event keeps the invariant. -/
theorem apply_inv (own : O) (s : St G P) (o : O) (v : Bool) (m : Option (Msg G P))
    (h : Inv s) : Inv (apply own s o v m) := by
  unfold apply
  split
  · cases m with
    | none => exact h
    | some m => exact accept_inv s m h
  · exact h

/-- P-GRIDMAP-02, any history: after any events from the start, the invariant holds. -/
theorem run_inv (own : O) (evs : List (O × Bool × Option (Msg G P))) :
    Inv (evs.foldl (fun s e => apply own s e.1 e.2.1 e.2.2) (init : St G P)) := by
  suffices ∀ (s : St G P), Inv s → Inv (evs.foldl (fun s e => apply own s e.1 e.2.1 e.2.2) s) from
    this _ init_inv
  induction evs with
  | nil => intro s h; exact h
  | cons e es ih => intro s h; exact ih _ (apply_inv own s e.1 e.2.1 e.2.2 h)

/-! ## The wing summary (P-GRIDMAP-03) -/

variable {W : Type} [DecidableEq W]

/-- Parcels of wing `w` (a parcel is known here by its wing). -/
def inWing (w : W) (ps : List W) : Nat := (ps.filter (fun p => p = w)).length

/-- The sum of the per-wing parcel counts. -/
def total (ws ps : List W) : Nat := (ws.map (fun w => inWing w ps)).sum

theorem total_nil (ws : List W) : total ws ([] : List W) = 0 := by
  induction ws with
  | nil => rfl
  | cons w ws ih => simp [total, inWing] at *; exact ih

/-- One parcel adds 1 to the wings' sum exactly when its wing is one of them (wings listed once). -/
theorem one_parcel (ws : List W) (q : W) (hn : ws.Nodup) :
    (ws.map (fun w => if q = w then 1 else 0)).sum = if q ∈ ws then 1 else 0 := by
  induction ws with
  | nil => simp
  | cons w ws ih =>
      have hw : w ∉ ws := (List.nodup_cons.mp hn).1
      have ih' := ih (List.nodup_cons.mp hn).2
      simp only [List.map_cons, List.sum_cons, ih', List.mem_cons]
      by_cases h1 : q = w
      · subst h1; simp [hw]
      · by_cases h2 : q ∈ ws <;> simp [h1, h2]

theorem total_cons (ws : List W) (q : W) (ps : List W) :
    total ws (q :: ps) = total ws ps + (ws.map (fun w => if q = w then 1 else 0)).sum := by
  induction ws with
  | nil => rfl
  | cons w ws ih =>
      simp only [total, inWing, List.map_cons, List.sum_cons, List.filter_cons] at *
      rw [ih]
      by_cases h : q = w <;> simp [h] <;> omega

/-- P-GRIDMAP-03: the per-wing counts add up to the parcels whose wing exists: each parcel is
counted once, in its own wing (wings are listed once). -/
theorem total_eq (ws ps : List W) (hn : ws.Nodup) :
    total ws ps = (ps.filter (fun p => p ∈ ws)).length := by
  induction ps with
  | nil => simp [total_nil]
  | cons q ps ih =>
      rw [total_cons, ih, one_parcel ws q hn, List.filter_cons]
      by_cases h : q ∈ ws <;> simp [h]

/-- P-GRIDMAP-03: in a wing, the built parcels (any sub-filter) are never more than its parcels. -/
theorem built_le (w : W) (ps : List W) (built : W → Bool) :
    ((ps.filter (fun p => p = w)).filter built).length ≤ inWing w ps :=
  List.length_filter_le _ _

/-- P-GRIDMAP-07: a parcel counted as built is never one sold empty. -/
theorem built_not_empty {α : Type} (ps : List α) (inW hasRoom empty : α → Bool) :
    ∀ p ∈ ps.filter (fun p => inW p && hasRoom p && !empty p), empty p = false := by
  intro p hp
  have h := (List.mem_filter.mp hp).2
  cases he : empty p
  · rfl
  · simp [he] at h

/-- P-GRIDMAP-07: in a wing, built plus sold-empty never exceeds its parcels. -/
theorem built_add_empty_le {α : Type} (ps : List α) (inW hasRoom empty : α → Bool) :
    (ps.filter (fun p => inW p && hasRoom p && !empty p)).length
      + (ps.filter (fun p => inW p && empty p)).length ≤ (ps.filter inW).length := by
  induction ps with
  | nil => simp
  | cons q ps ih =>
      simp only [List.filter_cons]
      cases hi : inW q <;> cases hr : hasRoom q <;> cases he : empty q <;> simp <;> omega

/-! ## Refused whole (P-GRIDMAP-04) -/

variable {α : Type} [DecidableEq α]

/-- `parseGridData` on the parcels: every parcel well formed and no id twice, else nothing at all. -/
def parseAll (valid : α → Bool) (xs : List α) : Option (List α) :=
  if xs.all valid = true ∧ xs.Nodup then some xs else none

theorem parseAll_sound (valid : α → Bool) (xs ys : List α) (h : parseAll valid xs = some ys) :
    (∀ y ∈ ys, valid y = true) ∧ ys.Nodup := by
  unfold parseAll at h
  split at h
  · rename_i hc
    cases h
    exact ⟨fun y hy => List.all_eq_true.mp hc.1 y hy, hc.2⟩
  · cases h

/-- One bad parcel and the whole Grid is refused. -/
theorem parseAll_bad (valid : α → Bool) (xs : List α) (x : α) (hx : x ∈ xs) (hb : valid x = false) :
    parseAll valid xs = none := by
  unfold parseAll
  have : ¬ (xs.all valid = true ∧ xs.Nodup) := by
    intro h
    have := List.all_eq_true.mp h.1 x hx
    simp [hb] at this
  exact if_neg this

/-- A parcel id twice and the whole Grid is refused. -/
theorem parseAll_dup (valid : α → Bool) (xs : List α) (h : ¬ xs.Nodup) : parseAll valid xs = none := by
  unfold parseAll
  exact if_neg (fun hc => h hc.2)

/-! ## Sale status per room (P-GRIDMAP-05) -/

/-- One registry feed entry, as `parseRoomSales` reads it. -/
structure Entry (C : Type) where
  crew : Option C
  owned : Bool
  civic : Bool
  price : Nat

inductive Sale where
  | forSale (price : Nat)
  | owned
  | civic

/-- What one entry says about its room. -/
def saleOf {C : Type} (e : Entry C) : Sale :=
  if e.owned then .owned else if e.civic || e.price == 0 then .civic else .forSale e.price

/-- A room's status: from the entry that names it (rooms named twice refuse the feed before this). -/
def saleFor {C : Type} [DecidableEq C] (es : List (Entry C)) (c : C) : Option Sale :=
  (es.find? (fun e => e.crew == some c)).map saleOf

/-- P-GRIDMAP-05: "for sale at p" only from an entry for that room: not owned, not civic, price p > 0. -/
theorem forSale_sound {C : Type} [DecidableEq C] (es : List (Entry C)) (c : C) (p : Nat)
    (h : saleFor es c = some (.forSale p)) :
    ∃ e ∈ es, e.crew = some c ∧ e.owned = false ∧ e.civic = false ∧ e.price = p ∧ 0 < p := by
  unfold saleFor at h
  cases hf : es.find? (fun e => e.crew == some c) with
  | none => simp [hf] at h
  | some e =>
      simp [hf] at h
      have hmem := List.mem_of_find?_eq_some hf
      have hc : e.crew = some c := by simpa using List.find?_some hf
      unfold saleOf at h
      by_cases ho : e.owned = true
      · simp [ho] at h
      · by_cases hv : (e.civic || e.price == 0) = true
        · simp [ho, hv] at h
        · simp [ho, hv] at h
          simp at ho hv
          refine ⟨e, hmem, hc, by simpa using ho, hv.1, h, ?_⟩
          omega

/-! ## How many are inside a room (P-GRIDMAP-06) -/

/-- One feed entry as `parseRoomOccupants` reads it: the room it names, and its occupant count. -/
structure OccEntry (C : Type) where
  crew : Option C
  count : Nat

/-- A room's count: from the entry that names it (rooms named twice refuse the feed before this). -/
def occupantsFor {C : Type} [DecidableEq C] (es : List (OccEntry C)) (c : C) : Option Nat :=
  (es.find? (fun e => e.crew == some c)).map (·.count)

/-- P-GRIDMAP-06: a room shows n inside only when an entry naming that room counts n. -/
theorem occupants_sound {C : Type} [DecidableEq C] (es : List (OccEntry C)) (c : C) (n : Nat)
    (h : occupantsFor es c = some n) : ∃ e ∈ es, e.crew = some c ∧ e.count = n := by
  unfold occupantsFor at h
  cases hf : es.find? (fun e => e.crew == some c) with
  | none => simp [hf] at h
  | some e =>
      simp [hf] at h
      exact ⟨e, List.mem_of_find?_eq_some hf, by simpa using List.find?_some hf, h⟩

/-- P-GRIDMAP-06: a room no entry names shows no count. -/
theorem occupants_none {C : Type} [DecidableEq C] (es : List (OccEntry C)) (c : C)
    (h : ∀ e ∈ es, e.crew ≠ some c) : occupantsFor es c = none := by
  unfold occupantsFor
  have : es.find? (fun e => e.crew == some c) = none := by
    rw [List.find?_eq_none]
    intro e he
    simpa using h e he
  simp [this]

end GridMap

#print axioms GridMap.apply_rejects
#print axioms GridMap.apply_inv
#print axioms GridMap.run_inv
#print axioms GridMap.total_eq
#print axioms GridMap.built_le
#print axioms GridMap.built_not_empty
#print axioms GridMap.built_add_empty_le
#print axioms GridMap.parseAll_sound
#print axioms GridMap.parseAll_bad
#print axioms GridMap.parseAll_dup
#print axioms GridMap.forSale_sound
#print axioms GridMap.occupants_sound
#print axioms GridMap.occupants_none
