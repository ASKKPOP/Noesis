/-
A Rust Brain on a Grid is ticked by the Grid's clock (port piece P4 PR 1, 2026-12-05).
P-GRIDTICK-01 … 05.

  brain-rs/src/clock.rs        `follow_step`
  brain-rs/server/src/tick.rs  `Brain::tick`, `reset_tick_markers`, the batch

A clock answer is a tick (`some t`) or not (`none`). The property tests run the real Rust code and
brain/parity/fixtures/ticks_grid_body.json pins it to Python; these are statements about this model.
The Grid advancing and restarting while the Brain looks is verification/tla/GridTick.tla.
-/

namespace GridTick

structure Look where
  deliver : Option Nat
  restarted : Bool
  deriving Repr, DecidableEq

/-- `follow_step`: the new `last`, and what the look leads to. -/
def followStep (last : Option Nat) : Option Nat → Option Nat × Look
  | none => (last, ⟨none, false⟩)
  | some t =>
    if last = some t then (last, ⟨none, false⟩)
    else (some t, ⟨some t, match last with | some l => decide (t < l) | none => false⟩)

/-- The ticks delivered over a run of looks. -/
def run (last : Option Nat) : List (Option Nat) → List Nat
  | [] => []
  | c :: cs => (followStep last c).2.deliver.toList ++ run (followStep last c).1 cs

/-- P-GRIDTICK-01: a delivered tick is the one the clock reported, it differs from the last one,
and it becomes the last one. -/
theorem delivers_only_a_new_report (last clock : Option Nat) (t : Nat)
    (h : (followStep last clock).2.deliver = some t) :
    clock = some t ∧ last ≠ some t ∧ (followStep last clock).1 = some t := by
  cases clock with
  | none => simp [followStep] at h
  | some u =>
    by_cases hu : last = some u
    · simp [followStep, hu] at h
    · simp [followStep, hu] at h
      subst h
      simp [followStep, hu]

/-- P-GRIDTICK-01 / 03: "restarted" is said exactly when the delivered tick is below the last. -/
theorem restarted_iff_back (last clock : Option Nat) :
    (followStep last clock).2.restarted = true ↔ ∃ l t, last = some l ∧ clock = some t ∧ t < l := by
  cases clock with
  | none => simp [followStep]
  | some t =>
    cases last with
    | none => simp [followStep]
    | some l =>
      by_cases h : l = t
      · subst h; simp [followStep]
      · simp [followStep, h]

/-- P-GRIDTICK-01: within one count of the Grid (the reported numbers never go back, and none is
below the last delivered) the delivered ticks strictly increase, so each is delivered once. -/
theorem increases_within_a_count (clocks : List (Option Nat)) (last : Option Nat)
    (sorted : (clocks.filterMap id).Pairwise (· ≤ ·))
    (above : ∀ l, last = some l → ∀ t ∈ clocks.filterMap id, l ≤ t) :
    (run last clocks).Pairwise (· < ·) ∧ (∀ l, last = some l → ∀ t ∈ run last clocks, l < t) := by
  induction clocks generalizing last with
  | nil => simp [run]
  | cons c cs ih =>
    cases c with
    | none =>
      have hs : (cs.filterMap id).Pairwise (· ≤ ·) := by simpa using sorted
      have ha : ∀ l, last = some l → ∀ t ∈ cs.filterMap id, l ≤ t := by simpa using above
      simpa [run, followStep] using ih last hs ha
    | some u =>
      simp only [List.filterMap_cons, id, List.pairwise_cons] at sorted
      simp only [List.filterMap_cons, id, List.mem_cons] at above
      have next := ih (some u) sorted.2 (fun l hl t ht => by
        cases hl; exact sorted.1 t ht)
      by_cases hu : last = some u
      · have e : run last (some u :: cs) = run (some u) cs := by simp [run, followStep, hu]
        rw [e]
        exact ⟨next.1, fun l hl => next.2 l (hu ▸ hl)⟩
      · have e : run last (some u :: cs) = u :: run (some u) cs := by simp [run, followStep, hu]
        rw [e]
        refine ⟨List.pairwise_cons.mpr ⟨next.2 u rfl, next.1⟩, ?_⟩
        intro l hl t ht
        have lu : l < u := by
          have le : l ≤ u := above l hl u (Or.inl rfl)
          have ne : l ≠ u := fun h => hu (h ▸ hl)
          omega
        rcases List.mem_cons.mp ht with h | h
        · omega
        · have := next.2 u rfl t h
          omega

/-- P-GRIDTICK-02: nothing is replayed or made up: what is delivered is, in order, a part of what
the looks saw, at most one tick for each look. -/
theorem delivered_is_part_of_what_was_seen (clocks : List (Option Nat)) (last : Option Nat) :
    (run last clocks).Sublist (clocks.filterMap id) := by
  induction clocks generalizing last with
  | nil => simp [run]
  | cons c cs ih =>
    cases c with
    | none => simpa [run, followStep] using ih last
    | some u =>
      by_cases hu : last = some u
      · simp only [run, followStep, hu, if_pos, Option.toList_none, List.nil_append,
          List.filterMap_cons, id]
        exact List.Sublist.cons _ (ih _)
      · simp only [run, followStep, if_neg hu, Option.toList_some, List.singleton_append,
          List.filterMap_cons, id]
        exact List.Sublist.cons₂ _ (ih _)

/-- P-GRIDTICK-02: after a readable look the Brain is at the clock. -/
theorem readable_look_reaches (last : Option Nat) (t : Nat) : (followStep last (some t)).1 = some t := by
  by_cases h : last = some t <;> simp [followStep, h]

/- Cycle markers: `none` is a fresh Brain's value, `some m` the tick the cycle last ran at. -/

structure Ticker where
  last : Option Nat
  mark : Option Nat

/-- A cycle with a cooldown: due when fresh or `t - m ≥ cool`. -/
def cycle (cool : Nat) (mark : Option Nat) (t : Nat) : Option Nat :=
  match mark with
  | none => some t
  | some m => if m + cool ≤ t then some t else some m

/-- One look: a restart starts the markers over before the delivered tick runs the cycle. -/
def step (cool : Nat) (s : Ticker) (clock : Option Nat) : Ticker :=
  let r := followStep s.last clock
  match r.2.deliver with
  | none => ⟨r.1, s.mark⟩
  | some t => ⟨r.1, cycle cool (if r.2.restarted then none else s.mark) t⟩

/-- No marker is later than the last tick delivered. -/
def NotAhead (s : Ticker) : Prop := ∀ m, s.mark = some m → ∃ l, s.last = some l ∧ m ≤ l

/-- P-GRIDTICK-03: that stays true through any look, restarts included: so no cycle is held back
by a number from the old count. -/
theorem marker_never_ahead (cool : Nat) (s : Ticker) (clock : Option Nat) (h : NotAhead s) :
    NotAhead (step cool s clock) := by
  obtain ⟨last, mark⟩ := s
  cases clock with
  | none => simpa [step, followStep, NotAhead] using h
  | some t =>
    by_cases hl : last = some t
    · simpa [step, followStep, hl, NotAhead] using h
    · intro m hm
      refine ⟨t, by simp [step, followStep, hl], ?_⟩
      simp only [step, followStep, if_neg hl] at hm
      cases last with
      | none =>
        cases mark with
        | none => simp [cycle] at hm; omega
        | some k =>
          obtain ⟨l, hl', _⟩ := h k rfl
          simp at hl'
      | some l =>
        by_cases back : t < l
        · simp [back, cycle] at hm; omega
        · simp [back] at hm
          cases mark with
          | none => simp [cycle] at hm; omega
          | some k =>
            obtain ⟨l', e, le⟩ := h k rfl
            simp at e
            simp only [cycle] at hm
            split at hm
            · simp at hm; omega
            · simp at hm; omega

/-- P-GRIDTICK-03: the first tick seen after a restart runs the cycle. -/
theorem first_tick_after_restart_runs (cool : Nat) (s : Ticker) (l t : Nat)
    (hl : s.last = some l) (back : t < l) : (step cool s (some t)).mark = some t := by
  have ne : s.last ≠ some t := by rw [hl]; simp; omega
  simp [step, followStep, ne, hl, back, cycle, show l ≠ t by omega]

/-- The Rust markers are numbers that start at -10000: with ticks from 0 and cooldowns up to
10000 that is the model's "fresh", due at once. -/
theorem fresh_number_is_due (t cool : Nat) (h : cool ≤ 10000) : (cool : Int) ≤ (t : Int) - (-10000) := by
  omega

/- The batch and what a tick starts. -/

inductive Verb where
  | noop
  | deed (n : Nat)
  deriving Repr, DecidableEq

/-- The tick body's actions as posted: `noop` when there is nothing else. -/
def batch (deeds : List Nat) : List Verb :=
  match deeds with
  | [] => [Verb.noop]
  | ds => ds.map Verb.deed

/-- One batch for each delivered tick. -/
def posts (deeds : Nat → List Nat) (ticks : List Nat) : List (Nat × List Verb) :=
  ticks.map (fun t => (t, batch (deeds t)))

/-- P-GRIDTICK-04: one batch per delivered tick, carrying that tick's number, in order. -/
theorem one_batch_per_tick (deeds : Nat → List Nat) (ticks : List Nat) :
    (posts deeds ticks).map Prod.fst = ticks := by
  induction ticks with
  | nil => rfl
  | cons t ts ih => simpa [posts] using ih

/-- P-GRIDTICK-04: a batch is never empty, and loses no action and keeps their order. -/
theorem batch_keeps_every_deed (deeds : List Nat) :
    batch deeds ≠ [] ∧ (batch deeds).filterMap (fun v => match v with | .deed n => some n | .noop => none) = deeds := by
  cases deeds with
  | nil => simp [batch]
  | cons d ds =>
    refine ⟨by simp [batch], ?_⟩
    simp only [batch, List.filterMap_map]
    exact List.filterMap_some (l := d :: ds)

structure Effect where
  started : List Nat
  posted : Option (List Verb)

/-- `Brain::tick` after the body: on a Grid the batch is posted and no mind step starts; off a
Grid the due steps start and nothing is posted. -/
def tickEffect (onGrid : Bool) (due deeds : List Nat) : Effect :=
  if onGrid then ⟨[], some (batch deeds)⟩ else ⟨due, none⟩

/-- P-GRIDTICK-05: on a Grid nothing of the mind starts, whatever is due. -/
theorem on_grid_no_step (due deeds : List Nat) :
    (tickEffect true due deeds).started = [] ∧ (tickEffect true due deeds).posted ≠ none := by
  simp [tickEffect]

end GridTick

#print axioms GridTick.delivers_only_a_new_report
#print axioms GridTick.restarted_iff_back
#print axioms GridTick.increases_within_a_count
#print axioms GridTick.delivered_is_part_of_what_was_seen
#print axioms GridTick.readable_look_reaches
#print axioms GridTick.marker_never_ahead
#print axioms GridTick.first_tick_after_restart_runs
#print axioms GridTick.fresh_number_is_due
#print axioms GridTick.one_batch_per_tick
#print axioms GridTick.batch_keeps_every_deed
#print axioms GridTick.on_grid_no_step
