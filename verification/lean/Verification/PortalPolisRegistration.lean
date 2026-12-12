/-
Constitutional Portal -> Polis two-gate Nous registration statechart
(D-V3-33 / D-V3-36 / D-V3-39 / Phase 54).
P-REGFLOW-01, P-REGFLOW-02, P-REGFLOW-03.

  grid/src/portal-workflows/nous-registration-store.ts
  grid/src/civic-registry/nous-charter-review.ts
  grid/src/api/routes/portal-nous-registration.ts
-/

namespace PortalPolisRegistration

inductive RegStatus where
  | requested
  | polisPending
  | approved
  | rejected
  deriving DecidableEq, Repr

inductive RejectReason where
  | prescreenOperatorInvalid
  | prescreenSybil
  | prescreenOathInvalid
  | charterIncompatible
  | gridNotAccepting
  | other
  deriving DecidableEq, Repr

structure CharterInput where
  targetsThisGrid : Bool
  sponsorIsActiveCitizen : Bool
  sponsorFrozen : Bool
  sponsorBanned : Bool
  nousAlreadyCitizen : Bool
  deriving DecidableEq, Repr

inductive CharterVerdict where
  | approved
  | rejected (reason : RejectReason)
  deriving DecidableEq, Repr

/-- Exact mirror of `reviewNousRegistration` in `grid/src/civic-registry/nous-charter-review.ts`. -/
def reviewNousRegistration (inp : CharterInput) : CharterVerdict :=
  if !inp.targetsThisGrid then
    .rejected .gridNotAccepting
  else if !inp.sponsorIsActiveCitizen || inp.sponsorFrozen || inp.sponsorBanned then
    .rejected .charterIncompatible
  else if inp.nousAlreadyCitizen then
    .rejected .charterIncompatible
  else
    .approved

structure Filing where
  nousId : Nat
  registrantId : Nat
  status : RegStatus
  prescreenedBy : Option Nat
  polisEvaluated : Bool
  residenceAssigned : Bool
  deriving DecidableEq, Repr

inductive StepOutcome where
  | ok (updated : Filing)
  | badState
  | selfReviewForbidden
  deriving DecidableEq, Repr

/-- `NousRegistrationStore.preScreen` gated by separation-of-duties reviewer check. -/
def preScreenStep (f : Filing) (reviewerId : Nat) (pass : Bool) : StepOutcome :=
  if reviewerId == f.registrantId then
    .selfReviewForbidden
  else
    match f.status with
    | .requested =>
        if pass then
          .ok { f with status := .polisPending, prescreenedBy := some reviewerId }
        else
          .ok { f with status := .rejected, prescreenedBy := some reviewerId }
    | _ => .badState

/-- `NousRegistrationStore.polisReview` driven by `reviewNousRegistration`. -/
def polisReviewStep (f : Filing) (inp : CharterInput) : StepOutcome :=
  match f.status with
  | .polisPending =>
      match reviewNousRegistration inp with
      | .approved =>
          .ok { f with status := .approved, polisEvaluated := true, residenceAssigned := true }
      | .rejected _ =>
          .ok { f with status := .rejected, polisEvaluated := true }
  | _ => .badState

def isLiveStatus : RegStatus → Bool
  | .rejected => false
  | _ => true

def hasLiveForNous (filings : List Filing) (nousId : Nat) : Bool :=
  filings.any (fun f => decide (f.nousId = nousId) && isLiveStatus f.status)

def canOpenFiling (filings : List Filing) (nousId : Nat) : Bool :=
  !hasLiveForNous filings nousId

/-- P-REGFLOW-01: `reviewNousRegistration` approves iff all five charter conditions hold. -/
theorem charter_approved_iff (inp : CharterInput) :
    reviewNousRegistration inp = .approved ↔
      (inp.targetsThisGrid = true ∧
       inp.sponsorIsActiveCitizen = true ∧
       inp.sponsorFrozen = false ∧
       inp.sponsorBanned = false ∧
       inp.nousAlreadyCitizen = false) := by
  rcases inp with ⟨t, a, fr, ba, al⟩
  cases t <;> cases a <;> cases fr <;> cases ba <;> cases al <;>
    simp [reviewNousRegistration]

/-- P-REGFLOW-01: `preScreenStep` can transition only from `.requested`. -/
theorem preScreen_only_from_requested (f f' : Filing) (rev : Nat) (pass : Bool)
    (hOk : preScreenStep f rev pass = .ok f') :
    f.status = .requested := by
  unfold preScreenStep at hOk
  by_cases hSelf : (rev == f.registrantId) = true
  · simp [hSelf] at hOk
  · simp [hSelf] at hOk
    cases hSt : f.status <;> simp [hSt] at hOk
    rfl

/-- P-REGFLOW-01: `polisReviewStep` can transition only from `.polisPending`. -/
theorem polisReview_only_from_polisPending (f f' : Filing) (inp : CharterInput)
    (hOk : polisReviewStep f inp = .ok f') :
    f.status = .polisPending := by
  unfold polisReviewStep at hOk
  cases hSt : f.status <;> simp [hSt] at hOk
  rfl

/-- P-REGFLOW-01: `.approved` and `.rejected` are absorbing — neither `preScreenStep` nor
`polisReviewStep` can ever produce `.ok` from a terminal filing. -/
theorem terminal_states_absorbing (f : Filing) (rev : Nat) (pass : Bool) (inp : CharterInput)
    (hTerm : f.status = .approved ∨ f.status = .rejected) :
    (∀ f', preScreenStep f rev pass ≠ .ok f') ∧
    (∀ f', polisReviewStep f inp ≠ .ok f') := by
  refine ⟨?_, ?_⟩
  · intro f' hPre
    have hReq := preScreen_only_from_requested f f' rev pass hPre
    rcases hTerm with hA | hR <;> rw [hReq] at * <;> contradiction
  · intro f' hPol
    have hPen := polisReview_only_from_polisPending f f' inp hPol
    rcases hTerm with hA | hR <;> rw [hPen] at * <;> contradiction

/-- P-REGFLOW-01: Reaching `.approved` from a fresh `.requested` filing via `preScreenStep`
then `polisReviewStep` requires `pass = true`, a non-self reviewer, all five charter checks,
and assigns a residence. -/
theorem approved_requires_prescreen_and_charter
    (f0 f1 f2 : Filing) (rev : Nat) (pass : Bool) (inp : CharterInput)
    (hInit : f0.status = .requested)
    (hPre : preScreenStep f0 rev pass = .ok f1)
    (hPol : polisReviewStep f1 inp = .ok f2)
    (hApp : f2.status = .approved) :
    pass = true ∧
    rev ≠ f0.registrantId ∧
    reviewNousRegistration inp = .approved ∧
    f2.prescreenedBy = some rev ∧
    f2.polisEvaluated = true ∧
    f2.residenceAssigned = true := by
  unfold preScreenStep at hPre
  by_cases hSelf : rev = f0.registrantId
  · subst hSelf
    simp at hPre
  · have hNeqB : (rev == f0.registrantId) = false := beq_false_of_ne hSelf
    simp [hNeqB, hInit] at hPre
    cases pass with
    | false =>
        simp at hPre
        subst hPre
        unfold polisReviewStep at hPol
        simp at hPol
    | true =>
        simp at hPre
        subst hPre
        unfold polisReviewStep at hPol
        simp at hPol
        cases hVerdict : reviewNousRegistration inp with
        | rejected r =>
            simp [hVerdict] at hPol
            subst hPol
            simp at hApp
        | approved =>
            simp [hVerdict] at hPol
            subst hPol
            exact ⟨rfl, hSelf, rfl, rfl, rfl, rfl⟩

/-- P-REGFLOW-02: Opening a filing is refused whenever a live filing already exists for `nousId`. -/
theorem canOpenFiling_false_when_live_exists (filings : List Filing) (f : Filing)
    (hMem : f ∈ filings) (hLive : isLiveStatus f.status = true) :
    canOpenFiling filings f.nousId = false := by
  unfold canOpenFiling hasLiveForNous
  suffices hAny : (filings.any (fun x => decide (x.nousId = f.nousId) && isLiveStatus x.status)) = true by
    simp [hAny]
  rw [List.any_eq_true]
  exact ⟨f, hMem, by simp [hLive]⟩

/-- P-REGFLOW-02: Once every prior filing for `nousId` is `.rejected`, a new filing may open. -/
theorem canOpenFiling_true_after_all_rejected (filings : List Filing) (nousId : Nat)
    (hAllRej : ∀ f ∈ filings, f.nousId = nousId → f.status = .rejected) :
    canOpenFiling filings nousId = true := by
  unfold canOpenFiling hasLiveForNous
  suffices hNone : (filings.any (fun x => decide (x.nousId = nousId) && isLiveStatus x.status)) = false by
    simp [hNone]
  rw [List.any_eq_false]
  intro f hMem
  by_cases hEq : f.nousId = nousId
  · have hRej := hAllRej f hMem hEq
    simp [hEq, hRej, isLiveStatus]
  · simp [hEq]

/-- P-REGFLOW-03: A reviewer cannot pre-screen their own filing (`selfReviewForbidden`). -/
theorem self_review_refused (f : Filing) (pass : Bool) :
    preScreenStep f f.registrantId pass = .selfReviewForbidden := by
  unfold preScreenStep
  simp

#print axioms charter_approved_iff
#print axioms preScreen_only_from_requested
#print axioms polisReview_only_from_polisPending
#print axioms terminal_states_absorbing
#print axioms approved_requires_prescreen_and_charter
#print axioms canOpenFiling_false_when_live_exists
#print axioms canOpenFiling_true_after_all_rejected
#print axioms self_review_refused

end PortalPolisRegistration
