/-
Steward Console `/grid/replay` tier gate and route-exit auto-downgrade
(Phase 13 REPLAY-05 / D-13-05, D-13-07 / T-10-09, T-13-05-01).
P-REPLAYTIER-01, P-REPLAYTIER-02.

  dashboard/src/app/grid/replay/replay-tier.ts
  dashboard/src/app/grid/replay/replay-client.tsx
  dashboard/src/app/grid/replay/page.tsx
-/

namespace ReplayTier

inductive HumanAgencyTier where
  | H1 | H2 | H3 | H4 | H5
  deriving DecidableEq, Repr

/-- `effectiveReplayTier`: explicit prop override wins when provided; otherwise live store tier. -/
def effectiveReplayTier (propTier : Option HumanAgencyTier) (storeTier : HumanAgencyTier) : HumanAgencyTier :=
  match propTier with
  | some t => t
  | none => storeTier

/-- `isReplayAllowed`: scrubber and replay panels open iff tier is H3, H4, or H5. -/
def isReplayAllowed (t : HumanAgencyTier) : Bool :=
  match t with
  | .H3 | .H4 | .H5 => true
  | .H1 | .H2 => false

/-- `isReplayExportAllowed`: audit-slice export opens iff tier is H5. -/
def isReplayExportAllowed (t : HumanAgencyTier) : Bool :=
  match t with
  | .H5 => true
  | _ => false

structure ReplayState where
  mounted : Bool
  propTier : Option HumanAgencyTier
  storeTier : HumanAgencyTier
  deriving DecidableEq, Repr

inductive ExitKind where
  | unmount | pagehide
  deriving DecidableEq, Repr

def mountReplay (s : ReplayState) (ov : Option HumanAgencyTier) : ReplayState :=
  { s with mounted := true, propTier := ov }

def setStoreTier (s : ReplayState) (t : HumanAgencyTier) : ReplayState :=
  { s with storeTier := t }

/-- Both React unmount cleanup and window `pagehide` reset `agencyStore` to `H1`. -/
def exitReplay (s : ReplayState) (_kind : ExitKind) : ReplayState :=
  { s with mounted := false, propTier := none, storeTier := .H1 }

/-- P-REPLAYTIER-01: without a prop override, the surface follows the live `agencyStore` tier. -/
theorem effectiveTier_live (st : HumanAgencyTier) :
    effectiveReplayTier none st = st := rfl

/-- P-REPLAYTIER-01: an explicit `operatorTier` prop overrides the store snapshot. -/
theorem effectiveTier_override (ov st : HumanAgencyTier) :
    effectiveReplayTier (some ov) st = ov := rfl

/-- P-REPLAYTIER-01: replay panels render iff effective tier is H3, H4, or H5. -/
theorem replayAllowed_iff_h3_plus (t : HumanAgencyTier) :
    isReplayAllowed t = true ↔ (t = .H3 ∨ t = .H4 ∨ t = .H5) := by
  cases t <;> simp [isReplayAllowed]

/-- P-REPLAYTIER-01: export is allowed iff effective tier is H5, which always implies replay is allowed. -/
theorem exportAllowed_iff_h5 (t : HumanAgencyTier) :
    isReplayExportAllowed t = true ∧ isReplayAllowed t = true ↔ t = .H5 := by
  cases t <;> simp [isReplayExportAllowed, isReplayAllowed]

/-- P-REPLAYTIER-01: elevating the live store on a prop-less `/grid/replay` page opens the gate immediately. -/
theorem live_elevation_opens_gate (s : ReplayState) (t : HumanAgencyTier)
    (hNoProp : s.propTier = none) (hHigh : t = .H3 ∨ t = .H4 ∨ t = .H5) :
    let s' := setStoreTier s t
    isReplayAllowed (effectiveReplayTier s'.propTier s'.storeTier) = true := by
  rcases hHigh with rfl | rfl | rfl <;> simp [setStoreTier, effectiveReplayTier, hNoProp, isReplayAllowed]

/-- P-REPLAYTIER-02: exiting by either React unmount or browser `pagehide` resets `storeTier` to `H1`
and closes the live gate. -/
theorem exit_resets_store_and_closes_gate (s : ReplayState) (k : ExitKind) :
    let s' := exitReplay s k
    s'.mounted = false ∧ s'.storeTier = .H1 ∧
      isReplayAllowed (effectiveReplayTier s'.propTier s'.storeTier) = false := by
  cases k <;> simp [exitReplay, effectiveReplayTier, isReplayAllowed]

#print axioms effectiveTier_live
#print axioms effectiveTier_override
#print axioms replayAllowed_iff_h3_plus
#print axioms exportAllowed_iff_h5
#print axioms live_elevation_opens_gate
#print axioms exit_resets_store_and_closes_gate

end ReplayTier
