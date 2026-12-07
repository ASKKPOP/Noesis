/-
  P-SYSGRID-01..04 — the Grid · Genesis pages of the administration site.

  Tier gate (dashboard/src/lib/grid-actions.ts, `canAct`): an action is offered when the signed-in
  system user's tier is 1..5 and at least the tier its Grid route requires. The routes' own checks
  (grid/src/api/operator/*.ts) are modelled separately as `serverAccepts`: the operator gate lets in a
  grant of tier 1..5, then each handler refuses `tier < N` with 403 tier_too_low.

  Console redirect (dashboard/src/lib/console-redirect.ts, `consoleRedirect`, and the nginx map
  `$console_to_system`): a /console path is classified by its first segment.
-/
namespace SystemGrid

inductive Action where
  | clock | visibility | memoryQuery | replayExport
  deriving DecidableEq, Repr

/-- `ACTION_MIN_TIER`. -/
def minTier : Action → Nat
  | .clock => 3
  | .visibility => 5
  | .memoryQuery => 2
  | .replayExport => 5

/-- `canAct`: a whole tier 1..5, at or above the action's tier. -/
def canAct (tier : Nat) (a : Action) : Prop :=
  1 ≤ tier ∧ tier ≤ 5 ∧ minTier a ≤ tier

instance (t : Nat) (a : Action) : Decidable (canAct t a) := by unfold canAct; infer_instance

/-- The operator gate (operator_only: a grant of tier 1..5). -/
def operatorGate (tier : Nat) : Prop := 1 ≤ tier ∧ tier ≤ 5

/-- Each route's own refusal, in its branch order: `if (tier < N) → 403`. -/
def routeRefuses (tier : Nat) : Action → Prop
  | .clock => tier < 3            -- clock-pause-resume.ts
  | .visibility => tier < 5       -- grid-visibility.ts
  | .memoryQuery => tier < 2      -- memory-query.ts
  | .replayExport => tier < 5     -- export-replay.ts

def serverAccepts (tier : Nat) (a : Action) : Prop := operatorGate tier ∧ ¬ routeRefuses tier a

/-- P-SYSGRID-01: the page offers an action exactly when the Grid would accept it for that tier. -/
theorem offered_iff_accepted (t : Nat) (a : Action) : canAct t a ↔ serverAccepts t a := by
  cases a <;> simp [canAct, serverAccepts, operatorGate, routeRefuses, minTier] <;> omega

/-- P-SYSGRID-01: outside 1..5 nothing is offered (a missing or forged tier offers nothing). -/
theorem nothing_outside_tiers (t : Nat) (a : Action) (h : t = 0 ∨ 5 < t) : ¬ canAct t a := by
  unfold canAct; omega

/-- P-SYSGRID-01: an H1 observer is offered no action at all. -/
theorem observer_offered_nothing (a : Action) : ¬ canAct 1 a := by
  cases a <;> decide

/-- P-SYSGRID-02: a higher tier never loses an action a lower one has. -/
theorem monotone (t t' : Nat) (a : Action) (h : t ≤ t') (h5 : t' ≤ 5) : canAct t a → canAct t' a := by
  unfold canAct; omega

/-- P-SYSGRID-02: H5 is offered every action. -/
theorem sovereign_offered_all (a : Action) : canAct 5 a := by
  cases a <;> decide

-- ── Console redirect ────────────────────────────────────────────────────────────────────────────

/-- A path's kind: outside /console, /console itself, or /console/<first>/… by its first segment. -/
inductive Section where
  | nous | audit | replay | humans | governance | economy | other
  deriving DecidableEq, Repr

inductive PathKind where
  | outside
  | consoleRoot
  | consoleSub (first : Section)
  deriving DecidableEq, Repr

/-- The admin pages a redirect may land on: the Grid · Genesis section of the menu. -/
inductive GridPage where
  | status | nous | people | polis | economy | audit
  deriving DecidableEq, Repr

/-- `CONSOLE_SECTIONS`, with `other` → `CONSOLE_HOME`. -/
def sectionPage : Section → GridPage
  | .nous => .nous
  | .audit => .audit
  | .replay => .audit
  | .humans => .people
  | .governance => .polis
  | .economy => .economy
  | .other => .status

/-- `consoleRedirect`. -/
def redirect : PathKind → Option GridPage
  | .outside => none
  | .consoleRoot => some .status
  | .consoleSub s => some (sectionPage s)

/-- P-SYSGRID-03: a path is redirected exactly when it is a /console path. -/
theorem redirected_iff_console (k : PathKind) : (redirect k).isSome ↔ k ≠ .outside := by
  cases k <;> simp [redirect]

/-- P-SYSGRID-03: a section the console no longer has a page for goes to Status & clock, and only
    the console's own root does so among the rest. -/
theorem unknown_to_status (k : PathKind) : redirect k = some .status ↔ (k = .consoleRoot ∨ k = .consoleSub .other) := by
  cases k with
  | outside => simp [redirect]
  | consoleRoot => simp [redirect]
  | consoleSub s => cases s <;> simp [redirect, sectionPage]

/-- P-SYSGRID-03: each known section keeps its meaning (people for humans, polis for governance…). -/
theorem known_sections :
    redirect (.consoleSub .nous) = some .nous ∧ redirect (.consoleSub .audit) = some .audit ∧
    redirect (.consoleSub .replay) = some .audit ∧ redirect (.consoleSub .humans) = some .people ∧
    redirect (.consoleSub .governance) = some .polis ∧ redirect (.consoleSub .economy) = some .economy := by
  decide

/-- The nginx map: regexes tried in order, the first match wins, else the default. -/
def nginxMap (rules : List (Section × GridPage)) (default : GridPage) (s : Section) : GridPage :=
  match rules.find? (fun r => r.1 = s) with
  | some r => r.2
  | none => default

/-- The template's map, in its order. -/
def templateRules : List (Section × GridPage) :=
  [(.nous, .nous), (.audit, .audit), (.replay, .audit), (.humans, .people), (.governance, .polis), (.economy, .economy)]

/-- P-SYSGRID-04: the nginx map sends every /console/ path where `consoleRedirect` does. -/
theorem nginx_agrees (s : Section) : some (nginxMap templateRules .status s) = redirect (.consoleSub s) := by
  cases s <;> rfl

end SystemGrid
