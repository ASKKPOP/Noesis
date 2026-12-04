/-
D-POL-02/03 (operator 2026-12-04). Model of grid/src/court/court-logic.ts (drawJury, verdict),
grid/src/court/court-store.ts (the guarded stage claims) and grid/src/police/police-law.ts.
P-COURT-01: a drawn juror is in the pool and not excluded; the jury has min(max(target,3), eligible)
            jurors; fewer than 3 eligible gives no jury.
P-COURT-03: a trial convicts only with at least 3 votes cast and at least 2/3 guilty; with fewer
            than 3 votes it acquits.
P-COURT-05: an appeal jury drawn with the first jury excluded shares no juror with it; an appeal
            overturns only with at least 3 votes cast and at least half overturn.
P-COURT-02/03: over any sequence of draws, votes and decisions, a case is decided at most once,
            only a seated juror's vote is ever stored, and a stored vote never changes.
P-COURT-04: a voting case the sweep decides is decided (progress; the liveness is in Court.tla).
P-COURT-06: before the verdict the view names no juror and no nonce; after it, the jurors.
P-COURT-07: a Nous is on the Portal sanction register exactly while one of its exiles stands.
P-POLICE-06: an officer act appoints only an eligible Nous; any other bill changes nothing.
Nothing is bounded. The hash ranking is a parameter `rank`; the theorems hold for every ranking.
-/
namespace Court

/-! ### P-COURT-01 / P-COURT-05 — the draw -/

def JURY_MIN : Nat := 3

/-- drawJury: the eligible (pool minus excluded), ranked by `rank`, the first min(max(target,3), n). -/
def drawJury (rank : Nat → Nat) (pool excluded : List Nat) (target : Nat) : Option (List Nat) :=
  let eligible := pool.filter (fun d => !excluded.contains d)
  if eligible.length < JURY_MIN then none
  else some ((eligible.mergeSort (fun a b => decide (rank a ≤ rank b))).take (min (max target JURY_MIN) eligible.length))

theorem juror_in_pool_not_excluded (rank : Nat → Nat) (pool ex : List Nat) (t : Nat) (j : List Nat)
    (h : drawJury rank pool ex t = some j) (d : Nat) (hd : d ∈ j) : d ∈ pool ∧ d ∉ ex := by
  unfold drawJury at h
  dsimp only at h
  split at h
  · simp at h
  · simp only [Option.some.injEq] at h
    subst h
    have h1 := List.mem_of_mem_take hd
    rw [List.mem_mergeSort] at h1
    rw [List.mem_filter] at h1
    refine ⟨h1.1, fun hex => ?_⟩
    have hc : ex.contains d = true := List.elem_eq_true_of_mem hex
    have h2 := h1.2
    rw [hc] at h2
    exact absurd h2 (by decide)

theorem no_jury_below_three (rank : Nat → Nat) (pool ex : List Nat) (t : Nat)
    (h : (pool.filter (fun d => !ex.contains d)).length < JURY_MIN) : drawJury rank pool ex t = none := by
  unfold drawJury
  dsimp only
  rw [if_pos h]

theorem jury_size (rank : Nat → Nat) (pool ex : List Nat) (t : Nat) (j : List Nat)
    (h : drawJury rank pool ex t = some j) :
    j.length = min (max t JURY_MIN) (pool.filter (fun d => !ex.contains d)).length ∧ JURY_MIN ≤ j.length := by
  unfold drawJury at h
  dsimp only at h
  split at h
  · simp at h
  · rename_i hge
    simp only [Option.some.injEq] at h
    subst h
    rw [List.length_take, List.length_mergeSort]
    refine ⟨?_, ?_⟩
    · omega
    · have : JURY_MIN ≤ max t JURY_MIN := Nat.le_max_right _ _
      omega

/-- An appeal jury drawn with the first jury in its excluded list shares no juror with it. -/
theorem appeal_disjoint (rank : Nat → Nat) (pool ex first : List Nat) (t : Nat) (j : List Nat)
    (h : drawJury rank pool (ex ++ first) t = some j) (d : Nat) (hd : d ∈ j) : d ∉ first := by
  have := (juror_in_pool_not_excluded rank pool (ex ++ first) t j h d hd).2
  intro hf; exact this (List.mem_append_right ex hf)

/-! ### P-COURT-03 / P-COURT-05 — the verdict rule -/

/-- A trial: convicted iff at least 3 votes cast and at least 2/3 of them guilty. -/
def convicts (guilty notGuilty : Nat) : Bool :=
  decide (guilty + notGuilty ≥ JURY_MIN) && decide (3 * guilty ≥ 2 * (guilty + notGuilty))

/-- An appeal: overturned iff at least 3 votes cast and at least half overturn. -/
def overturns (overturn uphold : Nat) : Bool :=
  decide (overturn + uphold ≥ JURY_MIN) && decide (2 * overturn ≥ overturn + uphold)

theorem conviction_needs_quorum_and_two_thirds (g n : Nat) (h : convicts g n = true) :
    g + n ≥ 3 ∧ 3 * g ≥ 2 * (g + n) := by
  simp [convicts, JURY_MIN] at h; exact h

theorem silence_acquits (g n : Nat) (h : g + n < 3) : convicts g n = false := by
  simp [convicts, JURY_MIN]; omega

theorem split_jury_acquits (g n : Nat) (h : 3 * g < 2 * (g + n)) : convicts g n = false := by
  simp [convicts]; omega

theorem overturn_needs_quorum_and_half (o u : Nat) (h : overturns o u = true) :
    o + u ≥ 3 ∧ 2 * o ≥ o + u := by
  simp [overturns, JURY_MIN] at h; exact h

/-! ### P-COURT-02 / P-COURT-03 — one case over time: seated once, votes once, decided once -/

inductive Stage where
  | pending | voting | decided
  deriving DecidableEq

structure Case where
  stage : Stage
  jurors : List Nat
  votes : Nat → Option Bool       -- juror → sealed vote (true = for)
  decisions : Nat                 -- how many times the case was decided

inductive Op where
  | seat (j : List Nat)           -- seatJury: claims pending → voting
  | vote (d : Nat) (v : Bool)     -- castVote: a seated juror, no vote yet, while voting
  | decide                        -- decide: claims voting → decided

def step (c : Case) : Op → Case
  | .seat j => if c.stage = .pending then { c with stage := .voting, jurors := j } else c
  | .vote d v =>
    if c.stage = .voting ∧ d ∈ c.jurors ∧ c.votes d = none
    then { c with votes := fun x => if x = d then some v else c.votes x } else c
  | .decide => if c.stage = .voting then { c with stage := .decided, decisions := c.decisions + 1 } else c

def run (c : Case) : List Op → Case
  | [] => c
  | op :: ops => run (step c op) ops

/-- The invariant: decided exactly once iff decided; no vote before the jury is seated; only seated jurors hold votes. -/
def Good (c : Case) : Prop :=
  c.decisions = (if c.stage = .decided then 1 else 0)
  ∧ (c.stage = .pending → ∀ d, c.votes d = none)
  ∧ ∀ d, c.votes d ≠ none → d ∈ c.jurors

theorem step_good (c : Case) (op : Op) (h : Good c) : Good (step c op) := by
  obtain ⟨hd, hp, hv⟩ := h
  cases op with
  | seat j =>
    unfold step
    by_cases hpend : c.stage = .pending
    · simp only [hpend, if_true]
      have hnone := hp hpend
      refine ⟨by simp [hpend] at hd; simpa using hd, by simp, ?_⟩
      intro d hne; exact absurd (hnone d) hne
    · simp only [hpend, if_false]; exact ⟨hd, hp, hv⟩
  | vote d v =>
    unfold step
    by_cases hc : c.stage = .voting ∧ d ∈ c.jurors ∧ c.votes d = none
    · simp only [hc, if_true]
      refine ⟨by simp [hc.1] at hd ⊢; exact hd, by simp [hc.1], ?_⟩
      intro x hx
      by_cases hxd : x = d
      · subst hxd; exact hc.2.1
      · simp [hxd] at hx; exact hv x hx
    · simp only [hc, if_false]; exact ⟨hd, hp, hv⟩
  | decide =>
    unfold step
    by_cases hvt : c.stage = .voting
    · simp only [hvt, if_true]
      refine ⟨?_, by simp, hv⟩
      simp [hvt] at hd; simp [hd]
    · simp only [hvt, if_false]; exact ⟨hd, hp, hv⟩

theorem run_good (c : Case) (ops : List Op) (h : Good c) : Good (run c ops) := by
  induction ops generalizing c with
  | nil => exact h
  | cons op ops ih => exact ih (step c op) (step_good c op h)

/-- From a new case (pending, no votes, never decided), any sequence of seatings, votes and
    decisions — repeated, out of order, racing — decides it at most once and stores only seated
    jurors' votes. -/
theorem decided_at_most_once (ops : List Op) (j : List Nat) (votes : Nat → Option Bool)
    (h0 : ∀ d, votes d = none) :
    (run ⟨.pending, j, votes, 0⟩ ops).decisions ≤ 1
    ∧ ∀ d, (run ⟨.pending, j, votes, 0⟩ ops).votes d ≠ none → d ∈ (run ⟨.pending, j, votes, 0⟩ ops).jurors := by
  have g0 : Good ⟨.pending, j, votes, 0⟩ := ⟨by simp, fun _ => h0, fun d hne => absurd (h0 d) hne⟩
  obtain ⟨hd, _, hv⟩ := run_good _ ops g0
  refine ⟨?_, hv⟩
  rw [hd]; split <;> decide

/-- A stored vote never changes (a juror votes once; castVote matches only `vote IS NULL`). -/
theorem vote_final (c : Case) (op : Op) (d : Nat) (v : Bool) (h : c.votes d = some v) :
    (step c op).votes d = some v := by
  cases op with
  | seat j =>
    show (step c (.seat j)).votes d = some v
    by_cases hp : c.stage = .pending
    · simp only [step, hp, if_true]; exact h
    · simp only [step, hp, if_false]; exact h
  | vote x w =>
    show (step c (.vote x w)).votes d = some v
    unfold step
    by_cases hc : c.stage = .voting ∧ x ∈ c.jurors ∧ c.votes x = none
    · simp only [hc, if_true]
      by_cases hxd : d = x
      · subst hxd; rw [h] at hc; exact absurd hc.2.2 (by simp)
      · simp [hxd, h]
    · simp only [hc, if_false]; exact h
  | decide =>
    show (step c .decide).votes d = some v
    by_cases hp : c.stage = .voting
    · simp only [step, hp, if_true]; exact h
    · simp only [step, hp, if_false]; exact h

/-- P-COURT-04 (progress): a voting case that the sweep decides is decided, from any state. -/
theorem decide_progresses (c : Case) (h : c.stage = .voting) : (step c .decide).stage = .decided := by
  simp [step, h]

/-! ### P-COURT-06 — what a case shows before its verdict -/

structure View where
  stage : Stage
  votesCast : Nat
  jurors : Option (List Nat)      -- who sat, only after the verdict
  nonce : Option Nat              -- the draw nonce, only after the verdict

/-- CourtService.view: stage and counts; jurors and the nonce only once decided. -/
def view (c : Case) (nonce : Nat) (cast : Nat) : View :=
  if c.stage = .decided then ⟨c.stage, cast, some c.jurors, some nonce⟩ else ⟨c.stage, cast, none, none⟩

theorem view_names_no_juror_before_verdict (c : Case) (n k : Nat) (h : c.stage ≠ .decided) :
    (view c n k).jurors = none ∧ (view c n k).nonce = none := by
  simp [view, h]

theorem view_names_jurors_after_verdict (c : Case) (n k : Nat) (h : c.stage = .decided) :
    (view c n k).jurors = some c.jurors := by
  simp [view, h]

/-! ### P-POLICE-06 — officer acts in enacted bills -/

inductive Bill where
  | appoint (officer : Nat) | remove (officer : Nat) | other

/-- onPoliceLawEnacted over the officer list `o` and the eligibility test `E` at enactment. -/
def enact (E : Nat → Bool) (o : List Nat) : Bill → List Nat
  | .appoint n => if E n && !o.contains n then n :: o else o
  | .remove n => o.filter (· != n)
  | .other => o

theorem enacted_officers_eligible (E : Nat → Bool) (o : List Nat) (bills : List Bill)
    (h : ∀ x ∈ o, E x = true) : ∀ x ∈ bills.foldl (enact E) o, E x = true := by
  induction bills generalizing o with
  | nil => exact h
  | cons b bs ih =>
    apply ih
    intro x hx
    cases b with
    | appoint n =>
      simp only [enact] at hx
      split at hx
      · rename_i hc
        rcases List.mem_cons.mp hx with rfl | hx'
        · simp at hc; exact hc.1
        · exact h x hx'
      · exact h x hx
    | remove n => simp only [enact] at hx; exact h x (List.mem_filter.mp hx).1
    | other => exact h x hx

theorem other_bills_change_nothing (E : Nat → Bool) (o : List Nat) : enact E o .other = o := rfl

/-! ### P-COURT-07 — the Portal sanction register after an overturned exile -/

/-- One Nous's exiles in one Grid: executed ones, overturned ones, and its register row. -/
structure Reg where
  executed : List Nat
  overturned : List Nat
  registered : Bool

/-- Some exile stands: executed and not overturned. -/
def Stands (r : Reg) : Prop := ∃ x, x ∈ r.executed ∧ x ∉ r.overturned

inductive ROp where
  | execute (e : Nat)    -- recordSanction: a new sanction id; the row is written
  | overturn (e : Nat)   -- decide(overturned) + liftExileFromRegister, one locked transaction

/-- The code: an execution writes the row; an overturn keeps the row only if another exile stands
    (`registered AND others-standing`, the FOR UPDATE read). Guards: a sanction id is new when
    executed, and only an executed, not yet overturned sanction can be overturned. -/
def rstep (r : Reg) : ROp → Reg
  | .execute e =>
    if e ∉ r.executed ∧ e ∉ r.overturned then { r with executed := e :: r.executed, registered := true } else r
  | .overturn e =>
    if e ∈ r.executed ∧ e ∉ r.overturned then
      { r with overturned := e :: r.overturned,
               registered := r.registered && decide (∃ x, x ∈ r.executed ∧ x ≠ e ∧ x ∉ r.overturned) }
    else r

def RegOk (r : Reg) : Prop := (r.registered = true ↔ Stands r)

theorem rstep_ok (r : Reg) (op : ROp) (h : RegOk r) : RegOk (rstep r op) := by
  unfold RegOk Stands at *
  cases op with
  | execute e =>
    simp only [rstep]
    split
    · rename_i hf
      simp only [true_iff]
      exact ⟨e, List.mem_cons_self _ _, hf.2⟩
    · exact h
  | overturn e =>
    simp only [rstep]
    split
    · rename_i hg
      have hreg : r.registered = true := h.mpr ⟨e, hg.1, hg.2⟩
      simp only [hreg, Bool.true_and, decide_eq_true_eq]
      constructor
      · rintro ⟨x, hx, hne, hno⟩
        exact ⟨x, hx, by simp [List.mem_cons, hne, hno]⟩
      · rintro ⟨x, hx, hno⟩
        simp only [List.mem_cons, not_or] at hno
        exact ⟨x, hx, hno.1, hno.2⟩
    · exact h

def rrun (r : Reg) : List ROp → Reg
  | [] => r
  | op :: ops => rrun (rstep r op) ops

/-- From no exiles and no row, after any sequence of executions and overturns (racing overturns
    serialised by the lock), the Nous is on the register exactly while one of its exiles stands. -/
theorem register_matches_standing (ops : List ROp) :
    RegOk (rrun ⟨[], [], false⟩ ops) := by
  have h0 : RegOk ⟨[], [], false⟩ := by
    unfold RegOk Stands; simp
  suffices ∀ r, RegOk r → RegOk (rrun r ops) from this _ h0
  induction ops with
  | nil => intro r h; exact h
  | cons op ops ih => intro r h; exact ih _ (rstep_ok r op h)

end Court

#print axioms Court.juror_in_pool_not_excluded
#print axioms Court.no_jury_below_three
#print axioms Court.jury_size
#print axioms Court.appeal_disjoint
#print axioms Court.conviction_needs_quorum_and_two_thirds
#print axioms Court.silence_acquits
#print axioms Court.split_jury_acquits
#print axioms Court.overturn_needs_quorum_and_half
#print axioms Court.decided_at_most_once
#print axioms Court.vote_final
#print axioms Court.enacted_officers_eligible
#print axioms Court.decide_progresses
#print axioms Court.view_names_no_juror_before_verdict
#print axioms Court.register_matches_standing
