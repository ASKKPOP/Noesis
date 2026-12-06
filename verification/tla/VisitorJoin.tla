---------------------------- MODULE VisitorJoin ----------------------------
(* A visitor's Nous joins Genesis (operator 2026-12-05).  P-NFILE-01..03.   *)
(* One Nous, one filer.                                                     *)
(*   grid/src/api/routes/portal-nous-registration.ts  filing + pre-screen   *)
(*   grid/src/api/routes/registry.ts                  Civic-DID issuance    *)
(*   grid/src/integration/first-act-place.ts          place on first act    *)
(*                                                                          *)
(* RegistryGuard = TRUE models the old filing check (the Nous had to be in  *)
(* the Grid registry already); the fix is RegistryGuard = FALSE.            *)
EXTENDS Naturals

CONSTANTS RegistryGuard

Records == {"none", "active", "suspended", "exiled", "deleted"}

VARIABLES rec0,       \* the registry record when the visitor starts
          rec,        \* the registry record now
          owned,      \* the filer owns the Nous (nous_sponsors)
          citizen,    \* the filer holds an active Civic-DID
          founding,   \* the Nous is sophia | hermes | themis
          operator,   \* the filer is on the operator allowlist
          filed, approved, rejected, civic, placed, refused,
          spawns      \* nous.spawned entries

vars == <<rec0, rec, owned, citizen, founding, operator, filed, approved, rejected, civic, placed, refused, spawns>>

Init == /\ rec0 \in Records /\ rec = rec0
        /\ owned \in BOOLEAN /\ citizen \in BOOLEAN /\ founding \in BOOLEAN /\ operator \in BOOLEAN
        /\ filed = FALSE /\ approved = FALSE /\ rejected = FALSE
        /\ civic = FALSE /\ placed = FALSE /\ refused = FALSE /\ spawns = 0

File == /\ ~filed /\ ~civic
        /\ owned /\ citizen
        /\ founding => operator
        /\ RegistryGuard => rec # "none"
        /\ filed' = TRUE
        /\ UNCHANGED <<rec0, rec, owned, citizen, founding, operator, approved, rejected, civic, placed, refused, spawns>>

\* The pre-screen pass, then the charter rules (which approve a clean filing).
Pass   == /\ filed /\ ~approved /\ ~rejected /\ approved' = TRUE
          /\ UNCHANGED <<rec0, rec, owned, citizen, founding, operator, filed, rejected, civic, placed, refused, spawns>>
Reject == /\ filed /\ ~approved /\ ~rejected /\ rejected' = TRUE
          /\ UNCHANGED <<rec0, rec, owned, citizen, founding, operator, filed, approved, civic, placed, refused, spawns>>

\* The Brain's signed oath, redeemable only after approval.
Issue == /\ approved /\ ~civic /\ civic' = TRUE
         /\ UNCHANGED <<rec0, rec, owned, citizen, founding, operator, filed, approved, rejected, placed, refused, spawns>>

\* placeDecision: no record -> spawn; active -> runner; otherwise refuse.
FirstAct == /\ civic /\ ~placed /\ ~refused
            /\ CASE rec = "none"   -> rec' = "active" /\ spawns' = spawns + 1 /\ placed' = TRUE /\ UNCHANGED refused
                 [] rec = "active" -> placed' = TRUE /\ UNCHANGED <<rec, spawns, refused>>
                 [] OTHER          -> refused' = TRUE /\ UNCHANGED <<rec, spawns, placed>>
            /\ UNCHANGED <<rec0, owned, citizen, founding, operator, filed, approved, rejected, civic>>

Next == File \/ Pass \/ Reject \/ Issue \/ FirstAct

Spec == Init /\ [][Next]_vars /\ WF_vars(File) /\ WF_vars(Issue) /\ WF_vars(FirstAct) /\ WF_vars(Pass \/ Reject)

TypeOK == /\ rec0 \in Records /\ rec \in Records
          /\ {owned, citizen, founding, operator, filed, approved, rejected, civic, placed, refused} \subseteq BOOLEAN
          /\ spawns \in 0..1

\* P-NFILE-01 (safety side): only the filer's own Nous, filed by a citizen; D-V3-33: no Civic-DID without an approved filing.
FiledByOwnerCitizen == filed => (owned /\ citizen)
CivicOnlyViaApproval == /\ (civic => approved) /\ (approved => filed) /\ ~(approved /\ rejected)
\* P-NFILE-02
FoundingNeedsOperator == (filed /\ founding) => operator
\* P-NFILE-03 (safety side): a place only for a citizen Nous, at most one registration.
PlacedOnlyCitizen == placed => (civic /\ rec = "active")
AtMostOneSpawn == spawns <= 1 /\ (spawns = 1 => rec0 = "none")

\* P-NFILE-01/03 (liveness): a visitor who may file, whose Nous is new or active, ends placed or rejected.
VisitorGetsAnswer == (owned /\ citizen /\ ~founding /\ rec0 \in {"none", "active"})
                        ~> (placed \/ rejected)
=============================================================================
