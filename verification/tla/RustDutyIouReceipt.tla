------------------------------ MODULE RustDutyIouReceipt ------------------------------
EXTENDS Naturals
\* P-RUSTDUTY-04: one persisted private binding; a scoped observation may omit the IOU,
\* but only an exact immutable receipt matching debtor, IOU, creditor and amount recovers it.
VARIABLES persisted, sent, absent, observed, exact, recovered
vars == <<persisted,sent,absent,observed,exact,recovered>>
Init == /\ persisted=FALSE /\ sent=FALSE /\ absent=FALSE /\ observed=FALSE /\ exact=FALSE /\ recovered=FALSE
Reserve == /\ ~persisted /\ ~sent /\ persisted'=TRUE /\ UNCHANGED <<sent,absent,observed,exact,recovered>>
Dispatch == /\ persisted /\ ~sent /\ sent'=TRUE /\ UNCHANGED <<persisted,absent,observed,exact,recovered>>
FreshRead == /\ persisted /\ ~recovered /\ absent' \in BOOLEAN /\ UNCHANGED <<persisted,sent,observed,exact,recovered>>
Receipt == /\ persisted /\ ~recovered /\ absent /\ observed'=TRUE /\ exact' \in BOOLEAN
           /\ UNCHANGED <<persisted,sent,absent,recovered>>
Reconcile == /\ persisted /\ observed /\ exact /\ ~recovered /\ recovered'=TRUE /\ persisted'=FALSE
             /\ UNCHANGED <<sent,absent,observed,exact>>
Next == Reserve \/ Dispatch \/ FreshRead \/ Receipt \/ Reconcile \/ (recovered /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
TypeOK == /\ persisted \in BOOLEAN /\ sent \in BOOLEAN /\ absent \in BOOLEAN /\ observed \in BOOLEAN /\ exact \in BOOLEAN /\ recovered \in BOOLEAN
ExactRecovery == recovered => observed /\ exact
PendingUntilReceipt == (sent /\ ~recovered) => persisted
=============================================================================
