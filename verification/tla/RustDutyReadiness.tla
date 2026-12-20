---------------------------- MODULE RustDutyReadiness ----------------------------
EXTENDS Integers
\* P-RUSTDUTY-01. Two joined-link classes, three automatic revisions, two modes,
\* optional paused start state, one reserved ballot at the network dispatch boundary.
\* P-RUSTDUTY-02 and P-RUSTDUTY-03. One owner-local alert, operations and states from fixed enums;
\* deadline either absent or an authenticated tick, and receipt/reconcile/expiry events.
VARIABLES revision, active, configured, joined, expected, pending, dispatched, authorized,
          alert, deadline, source, raw
vars == <<revision, active, configured, joined, expected, pending, dispatched, authorized,
          alert, deadline, source, raw>>
States == {"none","unavailable","uncertain","expired","recovered","paused","unfunded"}
Init == /\ revision \in 0..2 /\ active \in BOOLEAN /\ configured \in BOOLEAN /\ joined \in BOOLEAN
        /\ expected = 0 /\ pending = FALSE /\ dispatched = FALSE /\ authorized = TRUE
        /\ alert = "none" /\ deadline = -1 /\ source = "none" /\ raw = FALSE
CanSend == joined /\ configured /\ active /\ expected = revision
Reserve == /\ configured /\ active /\ joined /\ ~pending /\ ~dispatched
           /\ expected' = revision /\ pending' = TRUE
           /\ UNCHANGED <<revision,active,configured,joined,dispatched,authorized,alert,deadline,source,raw>>
Change == /\ revision < 2 /\ revision' = revision+1
          /\ active' \in BOOLEAN /\ configured' \in BOOLEAN /\ joined' \in BOOLEAN
          /\ UNCHANGED <<expected,pending,dispatched,authorized,alert,deadline,source,raw>>
Dispatch == /\ pending /\ ~dispatched /\ CanSend /\ dispatched' = TRUE /\ authorized' = CanSend
            /\ UNCHANGED <<revision,active,configured,joined,expected,pending,alert,deadline,source,raw>>
Observe(d, e) == /\ d \in {-1,0,1,2}
                /\ e \in {"unavailable","uncertain","expired","paused","unfunded","exactReceipt","freshReconciliation"}
                /\ alert' = (IF e \in {"exactReceipt","freshReconciliation"} THEN "recovered" ELSE e)
                /\ deadline' = d /\ source' = e /\ raw' = FALSE
                /\ UNCHANGED <<revision,active,configured,joined,expected,pending,dispatched,authorized>>
Next == Reserve \/ Change \/ Dispatch \/ (\E d \in {-1,0,1,2}, e \in {"unavailable","uncertain","expired","paused","unfunded","exactReceipt","freshReconciliation"} : Observe(d,e))
Spec == Init /\ [][Next]_vars
TypeOK == /\ revision \in 0..2 /\ expected \in 0..2 /\ joined \in BOOLEAN /\ active \in BOOLEAN /\ configured \in BOOLEAN /\ pending \in BOOLEAN /\ dispatched \in BOOLEAN /\ authorized \in BOOLEAN /\ raw \in BOOLEAN /\ alert \in States /\ deadline \in {-1,0,1,2}
RevisionSafe == dispatched => authorized
PrivateProjection == ~raw /\ alert \in States /\ deadline \in {-1,0,1,2}
RecoveredHonest == alert = "recovered" => source \in {"exactReceipt","freshReconciliation"}
=============================================================================
