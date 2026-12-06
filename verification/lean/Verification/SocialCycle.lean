/-
The social cycle of a Brain on a Grid (port piece P4 PR 7b, 2026-12-05). P-SOCIAL-05, P-SOCIAL-06.

  brain/src/noesis_brain/rpc/handler.py   `_should_run_social_cycle`, `_run_social_cycle`
  brain-rs/server/src/social.rs           `social_due`, `open_proposals`, `Brain::social`

`held` are the proposals with a saved ballot, `joined` the Groups asked to be joined since the
Brain started. A vote or a join is taken only from what the cycle may offer. The property tests run
the real code; these are statements about this model. Cycles, closing proposals and restarts in any
order are verification/tla/SocialCycle.tla. Who may be messaged is `Verification/SocialPeers.lean`.
-/

namespace SocialCycle

inductive Act where
  | commit (proposal : Nat)
  | join (group : Nat)

structure Brain where
  held : List Nat
  joined : List Nat
  queued : List Act

/-- The open proposals with no ballot held. -/
def offeredProposals (opened : List Nat) (b : Brain) : List Nat :=
  opened.filter (fun p => decide (p ∉ b.held))

/-- The Groups not yet asked to be joined. -/
def offeredGroups (groups : List Nat) (b : Brain) : List Nat :=
  groups.filter (fun g => decide (g ∉ b.joined))

/-- The model chose to vote on `p`: the ballot is saved, then the commit queued. -/
def vote (opened : List Nat) (b : Brain) (p : Nat) : Brain :=
  if p ∈ offeredProposals opened b then
    { b with held := p :: b.held, queued := .commit p :: b.queued }
  else b

/-- The model chose to join `g`. -/
def join (groups : List Nat) (b : Brain) (g : Nat) : Brain :=
  if g ∈ offeredGroups groups b then
    { b with joined := g :: b.joined, queued := .join g :: b.queued }
  else b

/-- Every queued commit has its ballot. -/
def Saved (b : Brain) : Prop := ∀ p, Act.commit p ∈ b.queued → p ∈ b.held

/-- P-SOCIAL-06: a proposal with a ballot held is never offered. -/
theorem offered_has_no_ballot (opened : List Nat) (b : Brain) (p : Nat)
    (h : p ∈ offeredProposals opened b) : p ∉ b.held := by
  simpa [offeredProposals] using (List.mem_filter.mp h).2

/-- P-SOCIAL-06: while a ballot is held, a vote for its proposal changes nothing. -/
theorem no_second_commit (opened : List Nat) (b : Brain) (p : Nat) (h : p ∈ b.held) :
    vote opened b p = b := by
  unfold vote
  split
  · next offered => exact absurd h (offered_has_no_ballot opened b p offered)
  · rfl

/-- P-SOCIAL-06: a vote keeps every queued commit backed by its ballot. -/
theorem vote_keeps_saved (opened : List Nat) (b : Brain) (p : Nat) (h : Saved b) :
    Saved (vote opened b p) := by
  unfold vote
  split
  · intro q hq
    cases List.mem_cons.mp hq with
    | inl e => cases e; exact List.Mem.head _
    | inr old => exact List.mem_cons_of_mem _ (h q old)
  · exact h

/-- P-SOCIAL-06: so does a join. -/
theorem join_keeps_saved (groups : List Nat) (b : Brain) (g : Nat) (h : Saved b) :
    Saved (join groups b g) := by
  unfold join
  split
  · intro q hq
    cases List.mem_cons.mp hq with
    | inl e => cases e
    | inr old => exact h q old
  · exact h

/-- P-SOCIAL-05: one choice queues at most one act. -/
theorem at_most_one_act (opened groups : List Nat) (b : Brain) (x : Nat) :
    (vote opened b x).queued.length ≤ b.queued.length + 1 ∧
      (join groups b x).queued.length ≤ b.queued.length + 1 := by
  unfold vote join
  constructor <;> split <;> simp

/-- P-SOCIAL-05: a Group asked once is not asked again. -/
theorem asked_once (groups : List Nat) (b : Brain) (g : Nat) (h : g ∈ b.joined) :
    join groups b g = b := by
  unfold join
  split
  · next offered =>
    have : g ∉ b.joined := by simpa [offeredGroups] using (List.mem_filter.mp offered).2
    exact absurd h this
  · rfl

/-- A tick starts a cycle only when none runs. -/
def start (running : Nat) (due : Bool) : Nat :=
  if running = 0 ∧ due = true then running + 1 else running

/-- P-SOCIAL-05: never two cycles. -/
theorem never_two (running : Nat) (due : Bool) (h : running ≤ 1) : start running due ≤ 1 := by
  unfold start
  split
  · omega
  · exact h

end SocialCycle

#print axioms SocialCycle.no_second_commit
#print axioms SocialCycle.vote_keeps_saved
#print axioms SocialCycle.join_keeps_saved
#print axioms SocialCycle.at_most_one_act
#print axioms SocialCycle.asked_once
#print axioms SocialCycle.never_two
