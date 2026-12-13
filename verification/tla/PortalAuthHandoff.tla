------------------------- MODULE PortalAuthHandoff -------------------------
(* Portal /portal/auth?handoff=<id> explicit confirmation gate & system-host block
   (P-HANDOFF-01, P-HANDOFF-02).
   dashboard/src/lib/handoff.ts
   dashboard/src/lib/stores/handoff-store.ts
   dashboard/src/app/portal/auth/page.tsx

   P-HANDOFF-01: When an already-signed-in user visits /portal/auth?handoff=<id>,
     the store transitions checking -> confirm and NEVER auto-completes the hand-off
     without an explicit user confirmation (ExplicitUserConfirm). Cancelling aborts
     permanently. Completion fires at most once.
   P-HANDOFF-02: On system.<domain> (systemHost), hand-off is disabled completely so
     operators can never be phished via system.<domain>/portal/auth?handoff=<id>. *)
EXTENDS Naturals

CONSTANT MaxSteps

VARIABLES host, hasHandoffParam, signedInOnLoad, view, userConfirmed, completedCount, step

vars == <<host, hasHandoffParam, signedInOnLoad, view, userConfirmed, completedCount, step>>

HostKinds == {"portalHost", "systemHost"}
Views == {"unvisited", "none", "checking", "confirm", "cancelled", "signin", "completing", "done", "error"}

Init ==
    /\ host \in HostKinds
    /\ hasHandoffParam \in BOOLEAN
    /\ signedInOnLoad \in BOOLEAN
    /\ view = "unvisited"
    /\ userConfirmed = FALSE
    /\ completedCount = 0
    /\ step = 0

VisitWithHandoff ==
    /\ step < MaxSteps
    /\ view = "unvisited"
    /\ view' = IF host = "systemHost" \/ ~hasHandoffParam THEN "none" ELSE "checking"
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, userConfirmed, completedCount>>

ResolveSignedInCheck ==
    /\ step < MaxSteps
    /\ view = "checking"
    /\ view' = IF signedInOnLoad THEN "confirm" ELSE "signin"
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, userConfirmed, completedCount>>

ExplicitUserConfirm ==
    /\ step < MaxSteps
    /\ view = "confirm"
    /\ userConfirmed' = TRUE
    /\ view' = "completing"
    /\ completedCount' = completedCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad>>

UserCancel ==
    /\ step < MaxSteps
    /\ view = "confirm"
    /\ view' = "cancelled"
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, userConfirmed, completedCount>>

ActiveSignIn ==
    /\ step < MaxSteps
    /\ view = "signin"
    /\ view' = "completing"
    /\ completedCount' = completedCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, userConfirmed>>

CompleteHandoff ==
    /\ step < MaxSteps
    /\ view = "completing"
    /\ \E res \in {"done", "error"} : view' = res
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, userConfirmed, completedCount>>

SettledStep ==
    /\ step < MaxSteps
    /\ view \in {"none", "cancelled", "done", "error"}
    /\ step' = step + 1
    /\ UNCHANGED <<host, hasHandoffParam, signedInOnLoad, view, userConfirmed, completedCount>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ VisitWithHandoff
    \/ ResolveSignedInCheck
    \/ ExplicitUserConfirm
    \/ UserCancel
    \/ ActiveSignIn
    \/ CompleteHandoff
    \/ SettledStep
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ host \in HostKinds
    /\ hasHandoffParam \in BOOLEAN
    /\ signedInOnLoad \in BOOLEAN
    /\ view \in Views
    /\ userConfirmed \in BOOLEAN
    /\ completedCount \in 0..1
    /\ step \in 0..MaxSteps

\* P-HANDOFF-01: visiting with a handoff while already signed in NEVER completes without explicit user confirmation.
NoAutoCompleteWithoutConfirm ==
    (signedInOnLoad /\ completedCount > 0) => userConfirmed

\* P-HANDOFF-02: system.<domain> ignores ?handoff= and never completes a hand-off.
SystemHostNeverCompletesHandoff ==
    (host = "systemHost") => (completedCount = 0 /\ view \in {"unvisited", "none"})

\* Cancelled hand-offs never complete.
CancelledNeverCompletes ==
    (view = "cancelled") => (completedCount = 0 /\ ~userConfirmed)
=============================================================================
