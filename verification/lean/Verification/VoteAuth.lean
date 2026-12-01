/-
Model of who may write to governance over HTTP (`grid/src/api/governance/_validation.ts`:
`resolveGovernanceActor`, `ballotWindowOpen`; `grid/src/api/governance/routes.ts`).

A request has a caller — the credential the policy hook verified, or none — and a body that may
claim any voter and any tick. A DID is a `Nat`; `reg d` says the Grid's registry knows `d` as a
Nous that is not deleted (and that the DID is well formed). Nothing is bounded.

P-VOTEAUTH-01: the actor is the caller's own DID; the body is not an input.
P-VOTEAUTH-02: there is an actor only for a civic-member credential of a registered Nous.
P-VOTEAUTH-03: a ballot is taken only while the proposal is open and the Grid tick is not past the
               deadline, and the tick recorded is the Grid tick.
-/

namespace VoteAuth

inductive Tier where
  | civicMember | visitor | humanVisitor | government | other
  deriving DecidableEq

/-- `req.didContext`: the tier and the existence DID behind the credential, when there is one. -/
structure Caller where
  tier : Tier
  operatorDid : Option Nat

/-- What the request body claims. Present so the theorems can say it is ignored. -/
structure Body where
  claimedDid : Option Nat
  claimedTick : Nat

/-- `resolveGovernanceActor`: the caller's own DID, only for a civic member the registry knows. -/
def resolve (reg : Nat → Bool) (c : Option Caller) (_b : Body) : Option Nat :=
  match c with
  | some ⟨.civicMember, some d⟩ => if reg d then some d else none
  | _ => none

/-- P-VOTEAUTH-01: the body never changes who the actor is. -/
theorem resolve_ignores_body (reg : Nat → Bool) (c : Option Caller) (b₁ b₂ : Body) :
    resolve reg c b₁ = resolve reg c b₂ := rfl

/-- P-VOTEAUTH-01 / P-VOTEAUTH-02: an actor is the caller's own DID, the caller is a civic member,
and the registry knows that DID. -/
theorem resolve_some (reg : Nat → Bool) (c : Option Caller) (b : Body) (d : Nat)
    (h : resolve reg c b = some d) :
    ∃ c', c = some c' ∧ c'.tier = .civicMember ∧ c'.operatorDid = some d ∧ reg d = true := by
  unfold resolve at h
  split at h
  · rename_i d'
    by_cases hr : reg d' = true
    · simp [hr] at h
      subst h
      exact ⟨⟨.civicMember, some d'⟩, rfl, rfl, rfl, hr⟩
    · simp [hr] at h
  · simp at h

/-- P-VOTEAUTH-02: with no credential there is no actor, whatever the body claims. -/
theorem nobody_refused (reg : Nat → Bool) (b : Body) : resolve reg none b = none := rfl

/-- P-VOTEAUTH-02: a credential that is not a civic member's gives no actor. -/
theorem non_member_refused (reg : Nat → Bool) (c : Caller) (b : Body) (h : c.tier ≠ .civicMember) :
    resolve reg (some c) b = none := by
  obtain ⟨t, o⟩ := c
  cases t <;> first | exact absurd rfl h | rfl

/-- P-VOTEAUTH-02: a DID the registry does not know gives no actor. -/
theorem unregistered_refused (reg : Nat → Bool) (t : Tier) (d : Nat) (b : Body) (h : reg d = false) :
    resolve reg (some ⟨t, some d⟩) b = none := by
  cases t <;> simp [resolve, h]

/-- A registered civic member is the actor. -/
theorem member_resolves (reg : Nat → Bool) (d : Nat) (b : Body) (h : reg d = true) :
    resolve reg (some ⟨.civicMember, some d⟩) b = some d := by
  simp [resolve, h]

/-- `ballotWindowOpen`. -/
def windowOpen (isOpen : Bool) (deadline tick : Nat) : Bool :=
  isOpen && decide (tick ≤ deadline)

/-- P-VOTEAUTH-03: the window is open exactly when the proposal is open and the tick is not past
the deadline. -/
theorem window_iff (isOpen : Bool) (deadline tick : Nat) :
    windowOpen isOpen deadline tick = true ↔ isOpen = true ∧ tick ≤ deadline := by
  simp [windowOpen]

/-! ## Ballots over a sequence of commit requests -/

/-- One proposal: whether it is open, its deadline, and the tick recorded on each voter's ballot. -/
structure S where
  isOpen : Bool
  deadline : Nat
  ballots : Nat → Option Nat

/-- The commit route: `g` is the Grid tick, `c` the caller, `b` the body. -/
def commit (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b : Body) : S :=
  match resolve reg c b with
  | some d =>
    if windowOpen s.isOpen s.deadline g && (s.ballots d).isNone
    then { s with ballots := fun v => if v = d then some g else s.ballots v }
    else s
  | none => s

/-- Every ballot belongs to a registered Nous and carries a tick not past the deadline. -/
def Inv (reg : Nat → Bool) (s : S) : Prop :=
  ∀ v t, s.ballots v = some t → reg v = true ∧ t ≤ s.deadline

/-- P-VOTEAUTH-01: the body never changes what a commit does. -/
theorem commit_ignores_body (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b₁ b₂ : Body) :
    commit reg s g c b₁ = commit reg s g c b₂ := rfl

/-- P-VOTEAUTH-02 / P-VOTEAUTH-03: a commit keeps the invariant. -/
theorem commit_inv (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b : Body)
    (hi : Inv reg s) : Inv reg (commit reg s g c b) := by
  unfold commit
  cases hres : resolve reg c b with
  | none => exact hi
  | some d =>
    obtain ⟨_, _, _, _, hreg⟩ := resolve_some reg c b d hres
    by_cases hw : (windowOpen s.isOpen s.deadline g && (s.ballots d).isNone) = true
    · simp only [hw, if_true]
      intro v t hv
      simp only at hv
      by_cases hvd : v = d
      · simp [hvd] at hv
        subst hv
        have hw' : windowOpen s.isOpen s.deadline g = true := by
          cases hx : windowOpen s.isOpen s.deadline g
          · simp [hx] at hw
          · rfl
        exact ⟨hvd ▸ hreg, ((window_iff _ _ _).mp hw').2⟩
      · simp [hvd] at hv
        exact hi v t hv
    · simp only [hw]
      exact hi

/-- P-VOTEAUTH-01: a commit changes only the caller's own ballot, and records the Grid tick. -/
theorem commit_changes_only_caller (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b : Body)
    (v : Nat) (h : (commit reg s g c b).ballots v ≠ s.ballots v) :
    (∃ c', c = some c' ∧ c'.operatorDid = some v) ∧ (commit reg s g c b).ballots v = some g := by
  unfold commit at h ⊢
  cases hres : resolve reg c b with
  | none => simp [hres] at h
  | some d =>
    obtain ⟨c', hc, _, hop, _⟩ := resolve_some reg c b d hres
    simp only [hres] at h ⊢
    by_cases hw : (windowOpen s.isOpen s.deadline g && (s.ballots d).isNone) = true
    · simp only [hw, if_true] at h ⊢
      by_cases hvd : v = d
      · subst hvd
        exact ⟨⟨c', hc, hop⟩, by simp⟩
      · simp [hvd] at h
    · simp [hw] at h

/-- P-VOTEAUTH-03: when the window is closed, a commit changes nothing. -/
theorem closed_commit_changes_nothing (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b : Body)
    (h : windowOpen s.isOpen s.deadline g = false) : commit reg s g c b = s := by
  unfold commit
  cases resolve reg c b with
  | none => rfl
  | some d => simp [h]

/-- P-VOTEAUTH-02: a request with no actor changes nothing. -/
theorem refused_commit_changes_nothing (reg : Nat → Bool) (s : S) (g : Nat) (c : Option Caller) (b : Body)
    (h : resolve reg c b = none) : commit reg s g c b = s := by
  unfold commit
  simp [h]

end VoteAuth

#print axioms VoteAuth.resolve_ignores_body
#print axioms VoteAuth.resolve_some
#print axioms VoteAuth.nobody_refused
#print axioms VoteAuth.non_member_refused
#print axioms VoteAuth.unregistered_refused
#print axioms VoteAuth.member_resolves
#print axioms VoteAuth.window_iff
#print axioms VoteAuth.commit_ignores_body
#print axioms VoteAuth.commit_inv
#print axioms VoteAuth.commit_changes_only_caller
#print axioms VoteAuth.closed_commit_changes_nothing
#print axioms VoteAuth.refused_commit_changes_nothing
