---------------- MODULE GoalTypeBBondEligibility ----------------
EXTENDS Naturals

CONSTANT Bond, InitialTreasury, InitialSponsor
VARIABLES evidence, mature, held, disposition, treasury, sponsor, receipt, initTreasury, actor
vars == <<evidence, mature, held, disposition, treasury, sponsor, receipt, initTreasury, actor>>

Init == /\ evidence \in {"met", "unmet", "unverified"}
        /\ mature \in BOOLEAN
        /\ held = Bond
        /\ disposition = "pending"
        /\ initTreasury \in InitialTreasury
        /\ treasury = initTreasury
        /\ sponsor = InitialSponsor
        /\ receipt = 0
        /\ actor = "none"

\* The locked row and trusted evidence are read in the same transaction.
\* Request flags are arbitrary and are never consulted by Refund.
Refund(caller, flag) ==
    /\ caller \in {"sponsor", "government"}
    /\ flag \in {"omitted", "true", "false"}
    /\ evidence = "met"
    /\ mature
    /\ held = Bond
    /\ treasury >= Bond
    /\ held' = 0
    /\ disposition' = "refunded"
    /\ treasury' = treasury - Bond
    /\ sponsor' = sponsor + Bond
    /\ receipt' = receipt + 1
    /\ actor' = caller
    /\ UNCHANGED <<evidence, mature, initTreasury>>

Slash == /\ held = Bond
         /\ held' = 0
         /\ disposition' = "slashed"
         /\ UNCHANGED <<evidence, mature, treasury, sponsor, receipt, initTreasury, actor>>

Next == Slash \/ \E caller \in {"sponsor", "government", "other", "visitor", "anon"},
                   flag \in {"omitted", "true", "false"} : Refund(caller, flag)
Spec == Init /\ [][Next]_vars

\* P-GOALBOND-01: trusted evidence and maturity are necessary for every refund.
Eligibility == disposition = "refunded" => evidence = "met" /\ mature /\ actor \in {"sponsor", "government"}
\* P-GOALBOND-02: one disposition, at most one receipt, conservative settlement.
AtomicSettlement ==
    /\ receipt \in 0..1
    /\ (disposition = "refunded" <=> receipt = 1)
    /\ (disposition = "pending" <=> held = Bond)
    /\ sponsor = InitialSponsor + receipt * Bond
    /\ treasury + sponsor = initTreasury + InitialSponsor
    /\ treasury >= 0
=================================================================
