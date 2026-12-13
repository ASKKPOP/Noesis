/-
Atomic Court Verdict Tally Faithfulness & SQL Guards (2026-12-13).
Properties: P-COURT-09, P-COURT-10, P-COURT-11.

  grid/src/court/court-store.ts    `CourtStore.castVote`, `CourtStore.decide`
  grid/src/court/court-service.ts  `CourtService.vote`, `CourtService.maybeDecide`
  grid/src/court/court-logic.ts    `verdict`

Models the transactional `FOR UPDATE` state machine for a single court case and its drawn
jurors, proving:
  - P-COURT-09: tally faithfulness (no accepted juror vote lost), outcome determinism from
                locked juror rows, and terminal immutability once decided;
  - P-COURT-10: cross-grid `castVote` and `decide` rejection (state unchanged);
  - P-COURT-11: post-deadline and post-verdict `castVote` rejection (state unchanged).
-/

namespace CourtVerdictTally

inductive CaseKind where
  | trial
  | appeal
  deriving DecidableEq

inductive CaseStatus where
  | voting
  | decided
  deriving DecidableEq

inductive VoteChoice where
  | forSide      -- guilty (trial) / overturn (appeal)
  | againstSide  -- not_guilty (trial) / uphold (appeal)
  deriving DecidableEq

inductive Outcome where
  | convicted
  | acquitted
  | overturned
  | upheld
  deriving DecidableEq

inductive CastVoteOutcome where
  | accepted
  | unknownCase
  | notVoting
  | alreadyVoted
  | notAJuror
  deriving DecidableEq

structure JurorEntry where
  did : Nat
  vote : Option VoteChoice
  votedTick : Option Nat
  deriving DecidableEq

structure CaseState where
  gridName : Nat
  kind : CaseKind
  status : CaseStatus
  voteDeadline : Option Nat
  jurors : List JurorEntry
  outcome : Option Outcome
  votesCast : Option Nat
  votesFor : Option Nat
  decidedTick : Option Nat
  deriving DecidableEq

def juryMin : Nat := 3

def castCount (js : List JurorEntry) : Nat :=
  (js.filter (fun j => j.vote.isSome)).length

def forCount (js : List JurorEntry) : Nat :=
  (js.filter (fun j => j.vote == some .forSide)).length

def computeOutcome (k : CaseKind) (cast vfor : Nat) : Outcome :=
  match k with
  | .trial =>
      if cast ≥ juryMin ∧ 3 * vfor ≥ 2 * cast then .convicted else .acquitted
  | .appeal =>
      if cast ≥ juryMin ∧ 2 * vfor ≥ cast then .overturned else .upheld

def deadlineElapsed (deadline : Option Nat) (tick : Nat) : Bool :=
  match deadline with
  | none => false
  | some d => decide (tick ≥ d)

def updateJurorVote (did : Nat) (v : VoteChoice) (tick : Nat) : List JurorEntry → List JurorEntry
  | [] => []
  | j :: rest =>
      if j.did = did then
        { j with vote := some v, votedTick := some tick } :: rest
      else
        j :: updateJurorVote did v tick rest

/-- Atomic `CourtStore.castVote` under `FOR UPDATE` on `court_cases`. -/
def castVoteStep (reqGrid did : Nat) (v : VoteChoice) (tick : Nat) (s : CaseState) :
    CastVoteOutcome × CaseState :=
  if reqGrid ≠ s.gridName then
    (.unknownCase, s)
  else if s.status ≠ .voting || deadlineElapsed s.voteDeadline tick then
    (.notVoting, s)
  else
    match s.jurors.find? (fun j => j.did == did) with
    | none => (.notAJuror, s)
    | some j =>
        if j.vote.isSome then
          (.alreadyVoted, s)
        else
          (.accepted, { s with jurors := updateJurorVote did v tick s.jurors })

/-- Atomic `CourtStore.decide` under `FOR UPDATE` on `court_cases` + `court_jurors`. -/
def decideStep (reqGrid tick : Nat) (s : CaseState) : Bool × CaseState :=
  if reqGrid ≠ s.gridName then
    (false, s)
  else if s.status ≠ .voting then
    (false, s)
  else
    let cast := castCount s.jurors
    let vfor := forCount s.jurors
    let ready := deadlineElapsed s.voteDeadline tick || decide (cast = s.jurors.length)
    if !ready then
      (false, s)
    else
      let out := computeOutcome s.kind cast vfor
      (true, { s with
        status := .decided,
        outcome := some out,
        votesCast := some cast,
        votesFor := some vfor,
        decidedTick := some tick })

-- ── P-COURT-09: Tally Faithfulness, Outcome Determinism, Terminal Immutability ─────────────

/-- P-COURT-09: whenever `decideStep` commits, recorded `votesCast`, `votesFor`, and `outcome`
    match the exact locked juror rows. -/
theorem tally_faithful_on_decide (reqGrid tick : Nat) (s s' : CaseState)
    (h : decideStep reqGrid tick s = (true, s')) :
    s'.status = .decided ∧
    s'.jurors = s.jurors ∧
    s'.votesCast = some (castCount s'.jurors) ∧
    s'.votesFor = some (forCount s'.jurors) ∧
    s'.outcome = some (computeOutcome s.kind (castCount s'.jurors) (forCount s'.jurors)) := by
  unfold decideStep at h
  split at h
  · simp at h
  · split at h
    · simp at h
    · dsimp only at h
      split at h
      · simp at h
      · cases h
        exact ⟨rfl, rfl, rfl, rfl, rfl⟩

/-- Helper: updating a single unvoted juror's vote increases `castCount` by 1. -/
theorem castCount_updateJurorVote_unvoted (did : Nat) (v : VoteChoice) (tick : Nat) :
    ∀ (js : List JurorEntry) (j : JurorEntry),
      js.find? (fun x => x.did == did) = some j →
      j.vote = none →
      castCount (updateJurorVote did v tick js) = castCount js + 1
  | [], _, hfind, _ => by simp at hfind
  | hd :: tl, j, hfind, hnone => by
      by_cases heq : hd.did = did
      · have hbeq : (hd.did == did) = true := beq_iff_eq.mpr heq
        simp [List.find?, hbeq] at hfind
        subst hfind
        simp [updateJurorVote, heq, castCount, hnone]
      · have hbeq : (hd.did == did) = false := beq_false_of_ne heq
        simp [List.find?, hbeq] at hfind
        have ih := castCount_updateJurorVote_unvoted did v tick tl j hfind hnone
        simp only [updateJurorVote, heq, ↓reduceIte, castCount, List.filter] at ih ⊢
        cases hd.vote <;> simp <;> omega

/-- P-COURT-09: an accepted juror vote strictly increments `castCount` by 1 and is preserved
    in the verdict tally when the case is subsequently decided. -/
theorem accepted_vote_counted_in_verdict
    (reqGrid did : Nat) (v : VoteChoice) (voteTick decideTick : Nat)
    (s s1 s2 : CaseState)
    (hvote : castVoteStep reqGrid did v voteTick s = (.accepted, s1))
    (hdec : decideStep reqGrid decideTick s1 = (true, s2)) :
    castCount s1.jurors = castCount s.jurors + 1 ∧
    s2.votesCast = some (castCount s.jurors + 1) := by
  have hcast : castCount s1.jurors = castCount s.jurors + 1 := by
    unfold castVoteStep at hvote
    split at hvote
    · simp at hvote
    · split at hvote
      · simp at hvote
      · cases hf : s.jurors.find? (fun j => j.did == did) with
        | none => simp [hf] at hvote
        | some j =>
            simp [hf] at hvote
            cases hjv : j.vote with
            | some _ => simp [hjv] at hvote
            | none =>
                simp [hjv] at hvote
                cases hvote
                exact castCount_updateJurorVote_unvoted did v voteTick s.jurors j hf hjv
  have hfaith := tally_faithful_on_decide reqGrid decideTick s1 s2 hdec
  rcases hfaith with ⟨_, hjurs, hvcast, _, _⟩
  refine ⟨hcast, ?_⟩
  rw [hvcast, hjurs, hcast]

/-- P-COURT-09: once a case is decided, `decideStep` never mutates it. -/
theorem decided_immutable_under_decide (reqGrid tick : Nat) (s : CaseState)
    (h : s.status = .decided) :
    decideStep reqGrid tick s = (false, s) := by
  unfold decideStep
  by_cases hg : reqGrid ≠ s.gridName
  · simp [hg]
  · simp [hg, h]

/-- P-COURT-09 & P-COURT-11: once a case is decided, `castVoteStep` never mutates it. -/
theorem decided_immutable_under_vote (reqGrid did : Nat) (v : VoteChoice) (tick : Nat) (s : CaseState)
    (h : s.status = .decided) :
    (castVoteStep reqGrid did v tick s).2 = s := by
  unfold castVoteStep
  by_cases hg : reqGrid ≠ s.gridName
  · simp [hg]
  · simp [hg, h]

-- ── P-COURT-10: Cross-Grid SQL Isolation ───────────────────────────────────────────────────

/-- P-COURT-10: a foreign grid cannot cast a juror vote on this Grid's case. -/
theorem cross_grid_vote_rejected (reqGrid did : Nat) (v : VoteChoice) (tick : Nat) (s : CaseState)
    (h : reqGrid ≠ s.gridName) :
    castVoteStep reqGrid did v tick s = (.unknownCase, s) := by
  simp [castVoteStep, h]

/-- P-COURT-10: a foreign grid cannot decide this Grid's case. -/
theorem cross_grid_decide_rejected (reqGrid tick : Nat) (s : CaseState)
    (h : reqGrid ≠ s.gridName) :
    decideStep reqGrid tick s = (false, s) := by
  simp [decideStep, h]

-- ── P-COURT-11: SQL vote_deadline & Post-Verdict Guards ────────────────────────────────────

/-- P-COURT-11: a vote at or after `vote_deadline` is rejected and leaves state unchanged. -/
theorem post_deadline_vote_rejected (did : Nat) (v : VoteChoice) (tick deadline : Nat) (s : CaseState)
    (hd : s.voteDeadline = some deadline) (hlate : tick ≥ deadline) :
    castVoteStep s.gridName did v tick s = (.notVoting, s) := by
  simp [castVoteStep, deadlineElapsed, hd, hlate]

/-- P-COURT-11: a vote on an already-decided case is rejected with `notVoting`. -/
theorem post_verdict_vote_rejected (did : Nat) (v : VoteChoice) (tick : Nat) (s : CaseState)
    (h : s.status = .decided) :
    castVoteStep s.gridName did v tick s = (.notVoting, s) := by
  simp [castVoteStep, h]

#print axioms tally_faithful_on_decide
#print axioms accepted_vote_counted_in_verdict
#print axioms decided_immutable_under_decide
#print axioms decided_immutable_under_vote
#print axioms cross_grid_vote_rejected
#print axioms cross_grid_decide_rejected
#print axioms post_deadline_vote_rejected
#print axioms post_verdict_vote_rejected

end CourtVerdictTally
