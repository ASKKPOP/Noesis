---------------------------- MODULE ReplayTier ----------------------------
(* Steward Console /grid/replay tier gate and route-exit auto-downgrade
   (Phase 13 REPLAY-05 / D-13-05, D-13-07 / T-10-09, T-13-05-01).
   dashboard/src/app/grid/replay/replay-tier.ts
   dashboard/src/app/grid/replay/replay-client.tsx
   dashboard/src/app/grid/replay/page.tsx

   P-REPLAYTIER-01: the replay surface resolves its active tier from an explicit
     operatorTier prop when provided and from the live agencyStore snapshot
     otherwise; replay panels render iff the resolved tier is in {H3, H4, H5},
     and Export is enabled iff the resolved tier is H5.
   P-REPLAYTIER-02: leaving a mounted /grid/replay surface — whether by React
     unmount (client route exit) or browser pagehide (hard navigation) — resets
     agencyStore to H1 so an elevated tier never leaks onto another route. *)
EXTENDS Naturals

CONSTANT MaxSteps

VARIABLES mounted, propOverride, storeTier, lastExit, steps

vars == <<mounted, propOverride, storeTier, lastExit, steps>>

AllTiers == {"H1", "H2", "H3", "H4", "H5"}
StoreTiers == {"H1", "H2", "H3", "H4"}
Overrides == {"none"} \cup AllTiers
HighTiers == {"H3", "H4", "H5"}

EffectiveTier(ov, st) == IF ov = "none" THEN st ELSE ov
PanelOpen(ov, st) == EffectiveTier(ov, st) \in HighTiers
ExportOpen(ov, st) == EffectiveTier(ov, st) = "H5"

Init ==
    /\ mounted = FALSE
    /\ propOverride = "none"
    /\ storeTier = "H1"
    /\ lastExit = "none"
    /\ steps = 0

Busy == steps < MaxSteps

\* Mount /grid/replay (in production page.tsx passes ov = "none"; unit fixtures may pass an explicit tier).
MountReplay ==
    /\ Busy
    /\ ~mounted
    /\ \E ov \in Overrides :
        /\ mounted' = TRUE
        /\ propOverride' = ov
        /\ lastExit' = "none"
        /\ steps' = steps + 1
        /\ UNCHANGED storeTier

\* Operator elevates or changes tier in agencyStore (hydration whitelist allows H1..H4).
SetStoreTier ==
    /\ Busy
    /\ \E t \in StoreTiers :
        /\ storeTier' = t
        /\ lastExit' = "none"
        /\ steps' = steps + 1
        /\ UNCHANGED <<mounted, propOverride>>

\* Client-side route exit / component unmount: cleanup resets agencyStore to H1.
UnmountReplay ==
    /\ Busy
    /\ mounted
    /\ mounted' = FALSE
    /\ propOverride' = "none"
    /\ storeTier' = "H1"
    /\ lastExit' = "unmount"
    /\ steps' = steps + 1

\* Hard navigation (window pagehide -> next page hydrates from localStorage): listener resets storeTier to H1.
PageHideReplay ==
    /\ Busy
    /\ mounted
    /\ mounted' = FALSE
    /\ propOverride' = "none"
    /\ storeTier' = "H1"
    /\ lastExit' = "pagehide"
    /\ steps' = steps + 1

Next == MountReplay \/ SetStoreTier \/ UnmountReplay \/ PageHideReplay
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ mounted \in BOOLEAN
    /\ propOverride \in Overrides
    /\ storeTier \in StoreTiers
    /\ lastExit \in {"none", "unmount", "pagehide"}
    /\ steps \in 0..MaxSteps

\* P-REPLAYTIER-01: live page (propOverride = "none") opens panels iff storeTier is H3 or H4,
\* and an explicit propOverride opens panels iff propOverride is H3, H4, or H5.
GateMatchesEffectiveTier ==
    mounted =>
        /\ (propOverride = "none" => (PanelOpen(propOverride, storeTier) <=> storeTier \in {"H3", "H4"}))
        /\ (propOverride # "none" => (PanelOpen(propOverride, storeTier) <=> propOverride \in HighTiers))

\* P-REPLAYTIER-01: export is enabled only at H5, and never while panels are closed.
ExportOnlyH5 ==
    /\ (ExportOpen(propOverride, storeTier) <=> EffectiveTier(propOverride, storeTier) = "H5")
    /\ (ExportOpen(propOverride, storeTier) => PanelOpen(propOverride, storeTier))

\* P-REPLAYTIER-02: immediately after either unmount or pagehide exit, mounted is FALSE and storeTier is H1.
ExitResetsToH1 ==
    lastExit \in {"unmount", "pagehide"} => (~mounted /\ storeTier = "H1")
=============================================================================
