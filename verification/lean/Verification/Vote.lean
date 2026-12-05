/-
The times of a Polis vote (D-VOTE-01, operator 2026-12-05): ballots are cast up to the deadline,
revealed in the window after it, then tallied. P-VOTE-01..06, P-NOUSVOTE-01, P-NOUSVOTE-02,
P-NOUSVOTE-03.

  grid/src/governance/vote-phase.ts        `phase`, `due`
  grid/src/governance/ballot-box.ts        `step` on `.cast` / `.reveal`
  grid/src/governance/engine.ts            `step` on `.tick`, and `sweep`
  brain/src/noesis_brain/rpc/handler.py    `keep` (`_run_reveal_cycle`)

One proposal with deadline `dl` and reveal window `w`; any number of voters, ballots, acts and
ticks. A request carries a `claimedVoter`, a `claimedTick` and a `door` (HTTP route or Brain
action): `step` reads none of them. The commit hash is not modelled (the property tests run it).
-/

namespace Vote

inductive Phase where
  | voting
  | reveal
  | closed
  deriving DecidableEq

def phase (dl w t : Nat) : Phase :=
  if t ≤ dl then .voting else if t ≤ dl + w then .reveal else .closed

structure Ballot where
  voter : Nat
  castAt : Nat
  revealAt : Option Nat

structure State where
  clock : Nat
  ballots : List Ballot
  talliedAt : Option Nat

def allRevealed (bs : List Ballot) : Bool := bs.all (fun b => b.revealAt.isSome)

structure Req where
  voter : Nat
  claimedVoter : Nat
  claimedTick : Nat
  door : Bool

inductive Act where
  | cast (r : Req)
  | reveal (r : Req)
  | tick

def due (dl w t : Nat) (bs : List Ballot) : Prop :=
  phase dl w t = .closed ∨ (phase dl w t = .reveal ∧ allRevealed bs = true)

instance (dl w t : Nat) (bs : List Ballot) : Decidable (due dl w t bs) := by
  unfold due; infer_instance

def revealOne (voter now : Nat) (b : Ballot) : Ballot :=
  if b.voter = voter ∧ b.revealAt = none then { b with revealAt := some now } else b

def step (dl w : Nat) (s : State) : Act → State
  | .cast r =>
    if s.talliedAt = none ∧ (∀ b ∈ s.ballots, b.voter ≠ r.voter) ∧ phase dl w s.clock = .voting then
      { s with ballots := ⟨r.voter, s.clock, none⟩ :: s.ballots }
    else s
  | .reveal r =>
    if s.talliedAt = none ∧ phase dl w s.clock = .reveal then
      { s with ballots := s.ballots.map (revealOne r.voter s.clock) }
    else s
  | .tick =>
    { s with
      clock := s.clock + 1
      talliedAt :=
        if s.talliedAt = none ∧ due dl w (s.clock + 1) s.ballots then some (s.clock + 1) else s.talliedAt }

def init (t : Nat) : State := ⟨t, [], none⟩
def run (dl w : Nat) (s : State) (acts : List Act) : State := acts.foldl (step dl w) s

theorem voting_iff (dl w t : Nat) : phase dl w t = .voting ↔ t ≤ dl := by
  unfold phase; split
  · simp [*]
  · split <;> simp [*]

theorem reveal_iff (dl w t : Nat) : phase dl w t = .reveal ↔ dl < t ∧ t ≤ dl + w := by
  unfold phase; split
  · constructor
    · intro h; cases h
    · intro h; omega
  · split
    · constructor
      · intro _; omega
      · intro _; rfl
    · constructor
      · intro h; cases h
      · intro h; omega

theorem closed_iff (dl w t : Nat) : phase dl w t = .closed ↔ dl + w < t := by
  unfold phase; split
  · constructor
    · intro h; cases h
    · intro h; omega
  · split
    · constructor
      · intro h; cases h
      · intro h; omega
    · constructor
      · intro _; omega
      · intro _; rfl

/-- What every reachable state keeps. -/
structure Inv (dl w : Nat) (s : State) : Prop where
  cast : ∀ b ∈ s.ballots, b.castAt ≤ dl ∧ b.castAt ≤ s.clock
  shown : ∀ b ∈ s.ballots, ∀ r, b.revealAt = some r → dl < r ∧ r ≤ dl + w ∧ r ≤ s.clock
  tallied : ∀ t, s.talliedAt = some t →
    dl < t ∧ t ≤ s.clock ∧ (dl + w < t ∨ allRevealed s.ballots = true)

theorem inv_init (dl w t : Nat) : Inv dl w (init t) :=
  ⟨by simp [init], by simp [init], by simp [init]⟩

theorem inv_step (dl w : Nat) (s : State) (a : Act) (h : Inv dl w s) : Inv dl w (step dl w s a) := by
  cases a with
  | cast r =>
    simp only [step]; split
    · rename_i g
      obtain ⟨open_, _, ph⟩ := g
      rw [voting_iff] at ph
      refine ⟨?_, ?_, ?_⟩
      · intro b hb
        simp only [List.mem_cons] at hb
        rcases hb with rfl | hb
        · exact ⟨ph, Nat.le_refl _⟩
        · exact h.cast b hb
      · intro b hb x hx
        simp only [List.mem_cons] at hb
        rcases hb with rfl | hb
        · simp at hx
        · exact h.shown b hb x hx
      · intro t ht; simp [open_] at ht
    · exact h
  | reveal r =>
    simp only [step]; split
    · rename_i g
      obtain ⟨open_, ph⟩ := g
      rw [reveal_iff] at ph
      refine ⟨?_, ?_, ?_⟩
      · intro b hb
        simp only [List.mem_map] at hb
        obtain ⟨c, hc, rfl⟩ := hb
        have := h.cast c hc
        unfold revealOne; split <;> exact this
      · intro b hb x hx
        simp only [List.mem_map] at hb
        obtain ⟨c, hc, rfl⟩ := hb
        unfold revealOne at hx; split at hx
        · simp only [Option.some.injEq] at hx; subst hx
          exact ⟨ph.1, ph.2, Nat.le_refl _⟩
        · exact h.shown c hc x hx
      · intro t ht; simp [open_] at ht
    · exact h
  | tick =>
    simp only [step]
    refine ⟨?_, ?_, ?_⟩
    · intro b hb
      have := h.cast b hb
      exact ⟨this.1, Nat.le_succ_of_le this.2⟩
    · intro b hb x hx
      have := h.shown b hb x hx
      exact ⟨this.1, this.2.1, Nat.le_succ_of_le this.2.2⟩
    · intro t ht
      simp only at ht
      split at ht
      · rename_i g
        simp only [Option.some.injEq] at ht; subst ht
        rcases g.2 with c | ⟨p, all⟩
        · rw [closed_iff] at c
          exact ⟨by omega, Nat.le_refl _, Or.inl c⟩
        · rw [reveal_iff] at p
          exact ⟨p.1, Nat.le_refl _, Or.inr all⟩
      · have := h.tallied t ht
        exact ⟨this.1, Nat.le_succ_of_le this.2.1, this.2.2⟩

theorem inv_run (dl w : Nat) (acts : List Act) (s : State) (h : Inv dl w s) :
    Inv dl w (run dl w s acts) := by
  induction acts generalizing s with
  | nil => exact h
  | cons a rest ih => exact ih _ (inv_step dl w s a h)

/-- P-VOTE-01: every ballot was cast by the deadline and every reveal came after it. -/
theorem no_choice_while_voting (dl w t : Nat) (acts : List Act) :
    ∀ b ∈ (run dl w (init t) acts).ballots, ∀ c ∈ (run dl w (init t) acts).ballots,
      ∀ r, c.revealAt = some r → b.castAt < r := by
  intro b hb c hc r hr
  have i := inv_run dl w acts _ (inv_init dl w t)
  have := (i.cast b hb).1
  have := (i.shown c hc r hr).1
  omega

/-- P-VOTE-02: a reveal is inside the window. -/
theorem reveal_in_window (dl w t : Nat) (acts : List Act) :
    ∀ b ∈ (run dl w (init t) acts).ballots, ∀ r, b.revealAt = some r → dl < r ∧ r ≤ dl + w := by
  intro b hb r hr
  have := (inv_run dl w acts _ (inv_init dl w t)).shown b hb r hr
  exact ⟨this.1, this.2.1⟩

/-- P-VOTE-02: a revealed ballot is never rewritten. -/
theorem reveal_once (voter now r : Nat) (b : Ballot) (h : b.revealAt = some r) :
    revealOne voter now b = b := by
  simp [revealOne, h]

/-- P-VOTE-03: tallied only after the deadline, once the window passed or every ballot is shown. -/
theorem tally_when_due (dl w t : Nat) (acts : List Act) (x : Nat)
    (h : (run dl w (init t) acts).talliedAt = some x) :
    dl < x ∧ (dl + w < x ∨ allRevealed (run dl w (init t) acts).ballots = true) := by
  have := (inv_run dl w acts _ (inv_init dl w t)).tallied x h
  exact ⟨this.1, this.2.2⟩

/-- P-VOTE-03: after the tally nothing is recorded and it is not tallied again. -/
theorem frozen_after_tally (dl w : Nat) (s : State) (a : Act) (x : Nat) (h : s.talliedAt = some x) :
    (step dl w s a).talliedAt = some x ∧ (step dl w s a).ballots = s.ballots := by
  cases a <;> simp [step, h]

theorem frozen_run (dl w : Nat) (acts : List Act) (s : State) (x : Nat) (h : s.talliedAt = some x) :
    (run dl w s acts).talliedAt = some x ∧ (run dl w s acts).ballots = s.ballots := by
  induction acts generalizing s with
  | nil => exact ⟨h, rfl⟩
  | cons a rest ih =>
    have f := frozen_after_tally dl w s a x h
    have g := ih (step dl w s a) f.1
    exact ⟨g.1, g.2.trans f.2⟩

theorem clock_step (dl w : Nat) (s : State) (a : Act) :
    s.clock ≤ (step dl w s a).clock := by
  cases a with
  | cast r => simp only [step]; split <;> exact Nat.le_refl _
  | reveal r => simp only [step]; split <;> exact Nat.le_refl _
  | tick => exact Nat.le_succ _

/-- P-VOTE-04: the first tick past the window tallies a proposal still open. -/
theorem tick_past_window_tallies (dl w : Nat) (s : State) (h : s.talliedAt = none)
    (late : dl + w ≤ s.clock) : (step dl w s .tick).talliedAt = some (s.clock + 1) := by
  have c : phase dl w (s.clock + 1) = .closed := (closed_iff _ _ _).2 (by omega)
  simp [step, h, due, c]

/-- P-VOTE-04: whatever happens before it, once the clock is past the window the next tick leaves
    the proposal tallied. -/
theorem eventually_tallied (dl w : Nat) (s : State) (before : List Act)
    (late : dl + w ≤ s.clock) : (run dl w s (before ++ [.tick])).talliedAt ≠ none := by
  induction before generalizing s with
  | nil =>
    cases h : s.talliedAt with
    | none => simp [run, tick_past_window_tallies dl w s h late]
    | some x => simp [run, (frozen_after_tally dl w s .tick x h).1]
  | cons a rest ih =>
    exact ih (step dl w s a) (Nat.le_trans late (clock_step dl w s a))

/-- P-VOTE-03: the code counts reveals against cast ballots; that is "every one is revealed". -/
theorem count_all_iff (bs : List Ballot) :
    bs.length ≤ (bs.filter (fun b => b.revealAt.isSome)).length ↔ allRevealed bs = true := by
  induction bs with
  | nil => simp [allRevealed]
  | cons b rest ih =>
    have le := List.length_filter_le (fun b : Ballot => b.revealAt.isSome) rest
    unfold allRevealed at ih ⊢
    cases h : b.revealAt.isSome
    · simp [h]; omega
    · simp only [List.filter_cons, h, if_true, List.length_cons, List.all_cons, Bool.true_and]
      rw [← ih]; omega

/-- The engine's loop: a proposal whose tally throws is skipped, the loop goes on. -/
def sweep (isDue fails : Nat → Bool) : List Nat → List Nat
  | [] => []
  | p :: rest =>
    if isDue p then (if fails p then sweep isDue fails rest else p :: sweep isDue fails rest)
    else sweep isDue fails rest

/-- P-VOTE-06: every due proposal that does not fail is tallied, whatever the others do. -/
theorem sweep_reaches (isDue fails : Nat → Bool) (ps : List Nat) (p : Nat)
    (hp : p ∈ ps) (d : isDue p = true) (ok : fails p = false) : p ∈ sweep isDue fails ps := by
  induction ps with
  | nil => cases hp
  | cons q rest ih =>
    simp only [List.mem_cons] at hp
    unfold sweep
    rcases hp with rfl | hp
    · simp [d, ok]
    · split
      · split
        · exact ih hp
        · exact List.mem_cons_of_mem _ (ih hp)
      · exact ih hp

/-- What the Brain reads about a held ballot's proposal. -/
inductive Listing where
  | gone
  | voting
  | reveal

/-- Whether a held ballot stays after one look; `taken` is the Grid's answer to the reveal. -/
def keep (listing : Listing) (taken : Bool) : Bool :=
  match listing with
  | .gone => false
  | .voting => true
  | .reveal => !taken

def cycle (listed : Nat → Listing) (taken : Nat → Bool) (held : List Nat) : List Nat :=
  held.filter (fun p => keep (listed p) (taken p))

/-- P-VOTE-05: a ballot leaves the file only when its proposal is gone, or the Grid took the reveal. -/
theorem dropped_only_when (listed : Nat → Listing) (taken : Nat → Bool) (held : List Nat) (p : Nat)
    (was : p ∈ held) (now : p ∉ cycle listed taken held) :
    listed p = .gone ∨ (listed p = .reveal ∧ taken p = true) := by
  have : keep (listed p) (taken p) = false := by
    cases h : keep (listed p) (taken p)
    · rfl
    · exact absurd (List.mem_filter.2 ⟨was, h⟩) now
  cases hl : listed p
  · exact Or.inl rfl
  · simp [keep, hl] at this
  · simp [keep, hl] at this; exact Or.inr ⟨rfl, this⟩

/-- The same requests with the door and the claims blanked. -/
def plain : Act → Act
  | .cast r => .cast ⟨r.voter, 0, 0, false⟩
  | .reveal r => .reveal ⟨r.voter, 0, 0, false⟩
  | .tick => .tick

theorem step_plain (dl w : Nat) (s : State) (a : Act) : step dl w s (plain a) = step dl w s a := by
  cases a <;> rfl

/-- P-NOUSVOTE-01..03: two sequences that differ only in the door and in what the requests claim
    about the voter and the tick leave the same state. -/
theorem door_and_claims_do_not_count (dl w : Nat) (a b : List Act) (s : State)
    (h : a.map plain = b.map plain) : run dl w s a = run dl w s b := by
  have norm : ∀ (l : List Act) (s : State), run dl w s (l.map plain) = run dl w s l := by
    intro l
    induction l with
    | nil => intro s; rfl
    | cons x rest ih =>
      intro s
      show run dl w (step dl w s (plain x)) (rest.map plain) = run dl w (step dl w s x) rest
      rw [step_plain, ih]
  rw [← norm a s, ← norm b s, h]

end Vote

#print axioms Vote.no_choice_while_voting
#print axioms Vote.reveal_in_window
#print axioms Vote.reveal_once
#print axioms Vote.tally_when_due
#print axioms Vote.frozen_run
#print axioms Vote.eventually_tallied
#print axioms Vote.count_all_iff
#print axioms Vote.sweep_reaches
#print axioms Vote.dropped_only_when
#print axioms Vote.door_and_claims_do_not_count
