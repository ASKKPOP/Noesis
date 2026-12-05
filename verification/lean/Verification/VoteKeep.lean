/-
Votes that survive a Grid restart. P-VOTEKEEP-01, -02, -03, -04, for every sequence of operations,
restarts included, with nothing bounded.

  grid/src/governance/store.ts      stored/read: lifetime tick = ticks of earlier boots + clock tick
  grid/src/governance/ballot-box.ts commit, reveal (same branch order)
  grid/src/governance/engine.ts     tally

Operations are applied one at a time: that is what the store's `exclusive` lock gives the code
(overlap is the TLA+ model's subject). A restart keeps the tables and sets the clock to 0.
-/

namespace VoteKeep

/-- What a tick of this boot is stored as. -/
def stored (base t : Nat) : Nat := base + t

/-- What a stored tick reads as in this boot (negative: before this boot started). -/
def read (base s : Nat) : Int := (s : Int) - base

inductive Phase where
  | voting
  | reveal
  | closed
  deriving DecidableEq

/-- `votePhase` of grid/src/governance/vote-phase.ts. -/
def phase (w : Nat) (tick deadline : Int) : Phase :=
  if tick ≤ deadline then .voting else if tick ≤ deadline + w then .reveal else .closed

inductive Status where
  | none
  | open
  | tallied
  deriving DecidableEq

structure St where
  base : Nat
  tick : Nat
  status : Status
  deadline : Nat          -- stored (lifetime)
  ballots : List Nat
  revealed : List Nat
  tallies : Nat

inductive Op where
  | propose (span : Nat)
  | commit (voter : Nat)
  | reveal (voter : Nat)
  | tally
  | tickOp
  | restart

def now (w : Nat) (s : St) : Phase := phase w s.tick (read s.base s.deadline)

/-- `tallyDue`. -/
def due (w : Nat) (s : St) : Bool :=
  now w s == .closed || (now w s == .reveal && s.ballots.all (s.revealed.contains ·))

def step (w : Nat) (s : St) : Op → St
  | .propose span =>
      if s.status = .none then { s with status := .open, deadline := stored s.base (s.tick + span) } else s
  | .commit v =>
      if s.status = .open ∧ now w s = .voting ∧ v ∉ s.ballots then { s with ballots := v :: s.ballots } else s
  | .reveal v =>
      if s.status = .open ∧ now w s = .reveal ∧ v ∈ s.ballots ∧ v ∉ s.revealed
      then { s with revealed := v :: s.revealed } else s
  | .tally =>
      if s.status = .open ∧ due w s = true then { s with status := .tallied, tallies := s.tallies + 1 } else s
  | .tickOp => { s with tick := s.tick + 1 }
  | .restart => { s with base := s.base + s.tick, tick := 0 }

def run (w : Nat) (s : St) (ops : List Op) : St := ops.foldl (step w) s

def life (s : St) : Nat := s.base + s.tick

/-- P-VOTEKEEP-02: in the boot that wrote it, a stored tick reads back as written. -/
theorem read_stored (base t : Nat) : read base (stored base t) = t := by
  simp only [read, stored]; omega

/-- P-VOTEKEEP-02: the phase of a vote depends on lifetime ticks only, never on how many boots
they were spread over. -/
theorem phase_lifetime (w base tick deadline : Nat) :
    phase w tick (read base deadline) = phase w ((base + tick : Nat) : Int) (deadline : Int) := by
  simp only [phase, read]
  have h1 : ((tick : Int) ≤ (deadline : Int) - base) ↔ (((base + tick : Nat) : Int) ≤ (deadline : Int)) := by omega
  have h2 : ((tick : Int) ≤ (deadline : Int) - base + w) ↔ (((base + tick : Nat) : Int) ≤ (deadline : Int) + w) := by omega
  simp only [h1, h2]

/-- P-VOTEKEEP-02: a restart changes neither the lifetime tick nor any vote's phase. -/
theorem restart_keeps_time (w : Nat) (s : St) :
    life (step w s .restart) = life s ∧ now w (step w s .restart) = now w s := by
  refine ⟨by simp [step, life], ?_⟩
  simp only [now, step]
  rw [phase_lifetime, phase_lifetime]
  simp

/-- P-VOTEKEEP-02: once a proposal exists, no operation moves its deadline. -/
theorem step_deadline (w : Nat) (s : St) (o : Op) (h : s.status ≠ .none) :
    (step w s o).deadline = s.deadline ∧ (step w s o).status ≠ .none := by
  cases o <;> simp only [step] <;> (try split) <;> simp_all

theorem deadline_kept (w : Nat) (ops : List Op) (s : St) (h : s.status ≠ .none) :
    (run w s ops).deadline = s.deadline ∧ (run w s ops).status ≠ .none := by
  induction ops generalizing s with
  | nil => exact ⟨rfl, h⟩
  | cons o rest ih =>
    have hs := step_deadline w s o h
    have := ih (step w s o) hs.2
    exact ⟨by simpa [run, hs.1] using this.1, by simpa [run] using this.2⟩

/-- P-VOTEKEEP-01: a ballot or reveal once accepted is never lost, whatever follows. -/
theorem step_kept (w : Nat) (s : St) (o : Op) (v : Nat) :
    (v ∈ s.ballots → v ∈ (step w s o).ballots) ∧ (v ∈ s.revealed → v ∈ (step w s o).revealed) := by
  cases o <;> simp only [step] <;> (try split) <;> simp_all

theorem kept (w : Nat) (ops : List Op) (s : St) (v : Nat) :
    (v ∈ s.ballots → v ∈ (run w s ops).ballots) ∧ (v ∈ s.revealed → v ∈ (run w s ops).revealed) := by
  induction ops generalizing s with
  | nil => exact ⟨id, id⟩
  | cons o rest ih =>
    have hs := step_kept w s o v
    have := ih (step w s o)
    exact ⟨fun h => by simpa [run] using this.1 (hs.1 h), fun h => by simpa [run] using this.2 (hs.2 h)⟩

/-- A tallied proposal is closed for good: same ballots, same reveals, same count of tallies. -/
theorem step_frozen (w : Nat) (s : St) (o : Op) (h : s.status = .tallied) :
    (step w s o).status = .tallied ∧ (step w s o).ballots = s.ballots
      ∧ (step w s o).revealed = s.revealed ∧ (step w s o).tallies = s.tallies := by
  cases o <;> simp [step, h]

/-- P-VOTEKEEP-03: after the tally nothing is accepted and nothing is counted again. -/
theorem tallied_frozen (w : Nat) (ops : List Op) (s : St) (h : s.status = .tallied) :
    (run w s ops).status = .tallied ∧ (run w s ops).ballots = s.ballots
      ∧ (run w s ops).revealed = s.revealed ∧ (run w s ops).tallies = s.tallies := by
  induction ops generalizing s with
  | nil => exact ⟨h, rfl, rfl, rfl⟩
  | cons o rest ih =>
    have hs := step_frozen w s o h
    have := ih (step w s o) hs.1
    refine ⟨by simpa [run] using this.1, ?_, ?_, ?_⟩
    · simpa [run, hs.2.1] using this.2.1
    · simpa [run, hs.2.2.1] using this.2.2.1
    · simpa [run, hs.2.2.2] using this.2.2.2

def Inv (s : St) : Prop := if s.status = .tallied then s.tallies = 1 else s.tallies = 0

theorem step_inv (w : Nat) (s : St) (o : Op) (h : Inv s) : Inv (step w s o) := by
  unfold Inv at h ⊢
  cases o <;> simp only [step] <;> (try split) <;> simp_all

/-- P-VOTEKEEP-03: from a fresh state, a proposal is tallied at most once. -/
theorem tallied_at_most_once (w : Nat) (ops : List Op) (base : Nat) :
    (run w ⟨base, 0, .none, 0, [], [], 0⟩ ops).tallies ≤ 1 := by
  have key : ∀ s, Inv s → Inv (run w s ops) := by
    induction ops with
    | nil => exact fun s h => h
    | cons o rest ih => exact fun s h => ih (step w s o) (step_inv w s o h)
  have h := key ⟨base, 0, .none, 0, [], [], 0⟩ (by simp [Inv])
  unfold Inv at h
  split at h <;> omega

/-- P-VOTEKEEP-02: an open proposal whose span and reveal window have run, in lifetime ticks, is
tallied by the next sweep, however the ticks were spread over boots. -/
theorem overdue_is_tallied (w : Nat) (s : St) (ho : s.status = .open) (hl : s.deadline + w < life s) :
    (step w s .tally).status = .tallied := by
  have hc : now w s = .closed := by
    unfold now
    rw [phase_lifetime]
    unfold life at hl
    unfold phase
    rw [if_neg (by omega), if_neg (by omega)]
  simp [step, ho, due, hc]

/-- P-VOTEKEEP-04: a failed write is no step at all, and no step but a tally closes an open
proposal; `overdue_is_tallied` then applies to it as it stands. -/
theorem only_tally_closes (w : Nat) (s : St) (o : Op) (h : s.status = .open) (ho : o ≠ .tally) :
    (step w s o).status = .open := by
  cases o <;> simp only [step] <;> (try split) <;> simp_all

end VoteKeep

#print axioms VoteKeep.read_stored
#print axioms VoteKeep.phase_lifetime
#print axioms VoteKeep.restart_keeps_time
#print axioms VoteKeep.deadline_kept
#print axioms VoteKeep.kept
#print axioms VoteKeep.tallied_frozen
#print axioms VoteKeep.tallied_at_most_once
#print axioms VoteKeep.overdue_is_tallied
#print axioms VoteKeep.only_tally_closes
