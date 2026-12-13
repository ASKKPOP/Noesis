/-
  P-HANDOFF-01..02 — Portal sign-in hand-off explicit confirmation gate and system-host block
  (dashboard/src/lib/handoff.ts, dashboard/src/lib/stores/handoff-store.ts).

  Model:
    - `resolveHandoffParam` returns `false` on `system.<domain>` (`systemHost = true`),
      and `hasValidParam` otherwise.
    - `StoreState` tracks `hasHandoff`, `view`, `completing`, `completedCount`, `userConfirmed`.
    - `step` mirrors `createHandoffStore`'s `subscribe` callback (`checkSignedIn`),
      `confirm()`, `cancel()`, `afterSignIn()`, and completion settlement (`settle`).
-/
namespace PortalAuthHandoff

inductive HandoffView where
  | none | checking | confirm | cancelled | signin | completing | done | error
  deriving DecidableEq, Repr

inductive HandoffEvent where
  | checkSignedIn (yes : Bool)
  | confirm
  | cancel
  | afterSignIn
  | settle (ok : Bool)
  deriving DecidableEq, Repr

/-- `resolveHandoffParam`: disabled on `system.<domain>`. -/
def resolveHandoffParam (hasValidParam : Bool) (systemHost : Bool) : Bool :=
  !systemHost && hasValidParam

structure StoreState where
  hasHandoff : Bool
  view : HandoffView
  completing : Bool
  completedCount : Nat
  userConfirmed : Bool
  deriving DecidableEq, Repr

def initStore (hasValidParam systemHost : Bool) : StoreState :=
  let h := resolveHandoffParam hasValidParam systemHost
  { hasHandoff := h
    view := if h then .checking else .none
    completing := false
    completedCount := 0
    userConfirmed := false }

def triggerComplete (s : StoreState) (confirmed : Bool) : StoreState :=
  if !s.hasHandoff || s.completing || s.view == .cancelled then s
  else
    { s with
      view := .completing
      completing := true
      completedCount := s.completedCount + 1
      userConfirmed := s.userConfirmed || confirmed }

def step (s : StoreState) (e : HandoffEvent) : StoreState :=
  match e with
  | .checkSignedIn yes =>
    if !s.hasHandoff || s.completing || s.view != .checking then s
    else { s with view := if yes then .confirm else .signin }
  | .confirm =>
    if !s.hasHandoff || s.view != .confirm || s.completing then s
    else triggerComplete s true
  | .cancel =>
    if !s.hasHandoff || s.view != .confirm || s.completing then s
    else { s with view := .cancelled }
  | .afterSignIn =>
    if !s.hasHandoff || s.view == .cancelled || s.view == .confirm then s
    else if s.completing then s
    else triggerComplete s false
  | .settle ok =>
    if s.view != .completing then s
    else { s with view := if ok then .done else .error }

def run (s : StoreState) : List HandoffEvent → StoreState
  | [] => s
  | e :: es => run (step s e) es

/-- P-HANDOFF-01a: loading `/portal/auth?handoff=H` while already signed in transitions to `.confirm`
    and never triggers `complete`. -/
theorem signedIn_on_load_transitions_to_confirm :
    let s := step (initStore true false) (.checkSignedIn true)
    s.view = .confirm ∧ s.completedCount = 0 ∧ s.completing = false := by
  decide

private theorem no_confirm_preserves_zero_from_confirm (s : StoreState) (es : List HandoffEvent)
    (hView : s.view = .confirm ∨ s.view = .cancelled)
    (hZero : s.completedCount = 0)
    (hComp : s.completing = false)
    (hNoConfirm : .confirm ∉ es) :
    (run s es).completedCount = 0 := by
  induction es generalizing s with
  | nil => exact hZero
  | cons e rest ih =>
    have hNe : e ≠ .confirm := fun h => hNoConfirm (List.mem_cons_self .. |> fun hm => h ▸ hm)
    have hRest : .confirm ∉ rest := fun h => hNoConfirm (List.mem_cons_of_mem e h)
    cases e with
    | confirm => exact absurd rfl hNe
    | checkSignedIn yes =>
      rcases hView with hv | hv <;>
        exact ih (step s (.checkSignedIn yes)) (by simp [step, hv]) (by simp [step, hv, hZero]) (by simp [step, hv, hComp]) hRest
    | cancel =>
      rcases hView with hv | hv
      · by_cases hh : s.hasHandoff = true
        · exact ih (step s .cancel) (Or.inr (by simp [step, hv, hh, hComp])) (by simp [step, hv, hh, hComp, hZero]) (by simp [step, hv, hh, hComp]) hRest
        · exact ih (step s .cancel) (Or.inl (by simp [step, hv, hh])) (by simp [step, hv, hh, hZero]) (by simp [step, hv, hh, hComp]) hRest
      · exact ih (step s .cancel) (Or.inr (by simp [step, hv])) (by simp [step, hv, hZero]) (by simp [step, hv, hComp]) hRest
    | afterSignIn =>
      rcases hView with hv | hv <;>
        exact ih (step s .afterSignIn) (by simp [step, hv]) (by simp [step, hv, hZero]) (by simp [step, hv, hComp]) hRest
    | settle ok =>
      rcases hView with hv | hv <;>
        exact ih (step s (.settle ok)) (by simp [step, hv]) (by simp [step, hv, hZero]) (by simp [step, hv, hComp]) hRest

/-- P-HANDOFF-01b: once an already-signed-in visit lands on `.confirm`, `complete` NEVER fires
    under any event sequence unless an explicit `.confirm` event occurs. -/
theorem complete_only_after_explicit_confirm (es : List HandoffEvent) (hNoConfirm : .confirm ∉ es) :
    (run (step (initStore true false) (.checkSignedIn true)) es).completedCount = 0 := by
  exact no_confirm_preserves_zero_from_confirm
    (step (initStore true false) (.checkSignedIn true)) es
    (Or.inl rfl) rfl rfl hNoConfirm

private theorem cancelled_stays_cancelled (s : StoreState) (es : List HandoffEvent)
    (hView : s.view = .cancelled) (hZero : s.completedCount = 0) :
    (run s es).view = .cancelled ∧ (run s es).completedCount = 0 := by
  induction es generalizing s with
  | nil => exact ⟨hView, hZero⟩
  | cons e rest ih =>
    cases e <;> exact ih (step s _) (by simp [step, hView]) (by simp [step, hView, hZero])

/-- P-HANDOFF-01c: cancelling from `.confirm` permanently prevents completion. -/
theorem cancelled_never_completes (es : List HandoffEvent) :
    let s := step (step (initStore true false) (.checkSignedIn true)) .cancel
    (run s es).view = .cancelled ∧ (run s es).completedCount = 0 := by
  exact cancelled_stays_cancelled _ es rfl rfl

/-- P-HANDOFF-02a: `systemHost = true` always disables hand-off parsing. -/
theorem systemHost_disables_param (hasValidParam : Bool) :
    resolveHandoffParam hasValidParam true = false := by
  simp [resolveHandoffParam]

private theorem no_handoff_stays_none (s : StoreState) (es : List HandoffEvent)
    (hH : s.hasHandoff = false) (hV : s.view = .none) (hZ : s.completedCount = 0) :
    (run s es).view = .none ∧ (run s es).completedCount = 0 := by
  induction es generalizing s with
  | nil => exact ⟨hV, hZ⟩
  | cons e rest ih =>
    cases e <;> exact ih (step s _) (by simp [step, hH, hV]) (by simp [step, hH, hV]) (by simp [step, hH, hV, hZ])

/-- P-HANDOFF-02b: on `system.<domain>` (`systemHost = true`), no event sequence ever leaves `.none`
    or completes a hand-off. -/
theorem systemHost_never_completes (hasValidParam : Bool) (es : List HandoffEvent) :
    (run (initStore hasValidParam true) es).view = .none ∧
    (run (initStore hasValidParam true) es).completedCount = 0 := by
  exact no_handoff_stays_none (initStore hasValidParam true) es
    (by simp [initStore, resolveHandoffParam])
    (by simp [initStore, resolveHandoffParam])
    (by simp [initStore])

end PortalAuthHandoff

#print axioms PortalAuthHandoff.signedIn_on_load_transitions_to_confirm
#print axioms PortalAuthHandoff.complete_only_after_explicit_confirm
#print axioms PortalAuthHandoff.cancelled_never_completes
#print axioms PortalAuthHandoff.systemHost_disables_param
#print axioms PortalAuthHandoff.systemHost_never_completes
