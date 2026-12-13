import Verification.ProjectReview

namespace NousEia

structure Board where
  enabled : Bool
  nousMode : Bool
  active : Bool
  paired : Bool
  head : Nat
  window : Nat
  reviewHead : Nat
  deadline : Nat
  grant : Nat
  deriving DecidableEq

structure Submission where
  signed : Bool
  base : Nat
  run : Nat
  grant : Nat
  window : Nat
  same : Bool

-- P-NEIA-01
def eligible (b : Board) (s : Submission) (now : Nat) : Prop :=
  s.signed = true ∧ b.enabled = true ∧ b.nousMode = true ∧ b.active = true ∧
  b.paired = true ∧ s.grant = b.grant ∧ s.base = b.head ∧ s.run = b.deadline ∧ b.deadline ≤ now ∧
  b.window ≤ s.window

def commit (b : Board) (s : Submission) (now : Nat) : Option Board :=
  if s.signed ∧ b.enabled ∧ b.nousMode ∧ b.active ∧ b.paired ∧
      s.grant = b.grant ∧ s.base = b.head ∧ s.run = b.deadline ∧ b.deadline ≤ now ∧ b.window ≤ s.window then
    let newHead := if s.same then b.head else b.head + 1
    let next := b.deadline + (1 + (now - b.deadline) / ProjectReview.week) * ProjectReview.week
    some { b with head := newHead, window := s.window, reviewHead := newHead, deadline := next }
  else none

theorem only_current_authority (b : Board) (s : Submission) (now : Nat) (out : Board)
    (h : commit b s now = some out) : eligible b s now := by
  unfold commit at h
  split at h
  · assumption
  · contradiction

theorem atomic_revision_review (b : Board) (s : Submission) (now : Nat) (out : Board)
    (h : commit b s now = some out) :
    out.window = s.window ∧ out.reviewHead = out.head ∧
    out.head = (if s.same then b.head else b.head + 1) ∧
    now < out.deadline ∧ (out.deadline - b.deadline) % ProjectReview.week = 0 := by
  unfold commit at h
  split at h
  · have due : ProjectReview.dueReview (some b.deadline) true now =
        some (b.deadline + (1 + (now - b.deadline) / ProjectReview.week) * ProjectReview.week) := by
      rename_i guard
      simp [ProjectReview.dueReview, guard.2.2.2.2.2.2.2.2.1]
    have cadence := ProjectReview.first_future_week _ _ _ true due
    injection h with h
    subst out
    exact ⟨rfl, rfl, rfl, cadence.1, cadence.2.2.1⟩
  · contradiction

theorem replay_cannot_commit (b : Board) (s : Submission) (now later : Nat) (out : Board)
    (h : commit b s now = some out) : commit out s later = none := by
  have auth := only_current_authority b s now out h
  have advance := (atomic_revision_review b s now out h).2.2.2.1
  have oldRun : s.run ≤ now := by unfold eligible at auth; omega
  have unequal : s.run ≠ out.deadline := by omega
  simp [commit, unequal]

-- P-NEIA-02
structure Policy where
  automatic : Bool
  paused : Bool
  allowsPublicResearch : Bool
  epoch : Nat

def current (policy : Policy) (epoch : Nat) : Bool :=
  policy.automatic && !policy.paused && policy.allowsPublicResearch && decide (epoch = policy.epoch)

-- P-DIRECT-01. The origin is the already-configured Grid origin, before building either request.
structure Request where
  origin : String
  path : String
  method : String
  input : List String
  bearer : Bool
  followsRedirects : Bool

def fixedRead (origin : String) (policy : Policy) (epoch : Nat) (scheduled : Bool) : Option Request :=
  if scheduled && current policy epoch then
    some ⟨origin, "/api/v1/research/eia", "GET", [], false, false⟩
  else none

def canDispatch (policy : Policy) (epoch : Nat) (fetched alreadySent : Bool) : Bool :=
  fetched && !alreadySent && current policy epoch

def saveRequest (origin board : String) (policy : Policy) (epoch : Nat)
    (validEvidence alreadySent : Bool) : Option Request :=
  if canDispatch policy epoch validEvidence alreadySent then
    some ⟨origin, "/api/v1/project-boards/" ++ board ++ "/eia", "POST", [board], true, false⟩
  else none

theorem fixed_public_read (origin : String) (policy : Policy) (epoch : Nat) (scheduled : Bool)
    (out : Request) (h : fixedRead origin policy epoch scheduled = some out) :
    out = ⟨origin, "/api/v1/research/eia", "GET", [], false, false⟩ ∧
    scheduled = true ∧ current policy epoch = true := by
  unfold fixedRead at h
  split at h
  · rename_i allowed
    have valid : scheduled = true ∧ current policy epoch = true :=
      by simpa [Bool.and_eq_true] using allowed
    exact ⟨(Option.some.inj h).symm, valid⟩
  · contradiction

theorem dispatch_current_policy (policy : Policy) (epoch : Nat) (fetched alreadySent : Bool)
    (h : canDispatch policy epoch fetched alreadySent = true) :
    fetched = true ∧ alreadySent = false ∧ policy.automatic = true ∧
    policy.paused = false ∧ policy.allowsPublicResearch = true ∧ epoch = policy.epoch := by
  simpa [canDispatch, current, Bool.and_eq_true, and_assoc] using h

theorem changed_policy_blocks_dispatch (policy : Policy) (epoch : Nat) (fetched alreadySent : Bool)
    (h : epoch ≠ policy.epoch) : canDispatch policy epoch fetched alreadySent = false := by
  simp [canDispatch, current, h]

theorem save_same_grid (origin board : String) (policy : Policy) (epoch : Nat)
    (validEvidence alreadySent : Bool) (out : Request)
    (h : saveRequest origin board policy epoch validEvidence alreadySent = some out) :
    out = ⟨origin, "/api/v1/project-boards/" ++ board ++ "/eia", "POST", [board], true, false⟩ ∧
    validEvidence = true ∧ alreadySent = false ∧ current policy epoch = true := by
  unfold saveRequest at h
  split at h
  · rename_i allowed
    exact ⟨(Option.some.inj h).symm, by simpa [canDispatch, Bool.and_eq_true, and_assoc] using allowed⟩
  · contradiction

#print axioms only_current_authority
#print axioms atomic_revision_review
#print axioms replay_cannot_commit
#print axioms fixed_public_read
#print axioms dispatch_current_policy
#print axioms changed_policy_blocks_dispatch
#print axioms save_same_grid

end NousEia
