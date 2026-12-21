---------------------------- MODULE ConfiguredCivicEvidence ----------------------------
EXTENDS Naturals
VARIABLES stage, receipts, authority, evidence, assigned, selected, sentence, conviction, balance, treasury, policeFreeze, independentFreeze, frozen
vars == <<stage, receipts, authority, evidence, assigned, selected, sentence, conviction, balance, treasury, policeFreeze, independentFreeze, frozen>>
Kinds == {"warning","fine","freeze","exile"}
Init == /\ stage = 0 /\ receipts = {} /\ authority = TRUE /\ evidence = FALSE
        /\ assigned = FALSE /\ selected = FALSE /\ sentence = "warning" /\ conviction = FALSE
        /\ balance = 2 /\ treasury = 0 /\ policeFreeze = FALSE /\ independentFreeze = FALSE /\ frozen = FALSE
Complaint(active,visible,law,exact,commit) ==
    /\ stage = 0 /\ active /\ visible /\ law /\ exact
    /\ stage' = IF commit THEN 1 ELSE stage
    /\ receipts' = IF commit THEN {1} ELSE receipts
    /\ evidence' = commit /\ authority' = (~commit \/ (active /\ visible /\ law /\ exact))
    /\ UNCHANGED <<assigned,selected,sentence,conviction,balance,treasury,policeFreeze,independentFreeze,frozen>>
Assign == /\ stage = 1 /\ ~assigned /\ assigned' = TRUE /\ UNCHANGED <<stage,receipts,authority,evidence,selected,sentence,conviction,balance,treasury,policeFreeze,independentFreeze,frozen>>
Charge(active,officer,exact,law,k,commit) ==
    /\ stage = 1 /\ active /\ officer /\ assigned /\ evidence /\ exact /\ law
    /\ stage' = (IF commit THEN 2 ELSE stage) /\ receipts' = IF commit THEN receipts \cup {2} ELSE receipts
    /\ sentence' = IF commit THEN k ELSE sentence
    /\ authority' = authority /\ UNCHANGED <<evidence,assigned,selected,conviction,balance,treasury,policeFreeze,independentFreeze,frozen>>
Select == /\ stage = 2 /\ ~selected /\ selected' = TRUE /\ UNCHANGED <<stage,receipts,authority,evidence,assigned,sentence,conviction,balance,treasury,policeFreeze,independentFreeze,frozen>>
Vote(active,juror,exact,before,commit) ==
    /\ stage = 2 /\ active /\ juror /\ selected /\ exact /\ before
    /\ stage' = (IF commit THEN 3 ELSE stage) /\ receipts' = IF commit THEN receipts \cup {3} ELSE receipts
    /\ UNCHANGED <<authority,evidence,assigned,selected,sentence,conviction,balance,treasury,policeFreeze,independentFreeze,frozen>>
Convict == /\ stage = 3 /\ ~conviction /\ conviction' = TRUE /\ UNCHANGED <<stage,receipts,authority,evidence,assigned,selected,sentence,balance,treasury,policeFreeze,independentFreeze,frozen>>
Execute(active,officer,exact,k,commit) ==
    /\ stage = 3 /\ active /\ officer /\ exact /\ conviction /\ k = sentence
    /\ stage' = (IF commit THEN 4 ELSE stage) /\ receipts' = IF commit THEN receipts \cup {4} ELSE receipts
    /\ balance' = IF commit /\ k = "fine" THEN balance-1 ELSE balance
    /\ treasury' = IF commit /\ k = "fine" THEN treasury+1 ELSE treasury
    /\ policeFreeze' = (policeFreeze \/ (commit /\ k = "freeze"))
    /\ frozen' = (policeFreeze \/ (commit /\ k = "freeze") \/ independentFreeze)
    /\ UNCHANGED <<authority,evidence,assigned,selected,sentence,conviction,independentFreeze>>
PresenceFreeze == /\ ~independentFreeze /\ independentFreeze' = TRUE /\ frozen' = TRUE /\ UNCHANGED <<stage,receipts,authority,evidence,assigned,selected,sentence,conviction,balance,treasury,policeFreeze>>
Expire == /\ policeFreeze /\ policeFreeze' = FALSE /\ frozen' = independentFreeze /\ UNCHANGED <<stage,receipts,authority,evidence,assigned,selected,sentence,conviction,balance,treasury,independentFreeze>>
Next == (\E active,visible,law,exact,commit \in BOOLEAN: Complaint(active,visible,law,exact,commit))
    \/ Assign \/ (\E active,officer,exact,law,commit \in BOOLEAN, k \in Kinds: Charge(active,officer,exact,law,k,commit))
    \/ Select \/ (\E active,juror,exact,before,commit \in BOOLEAN: Vote(active,juror,exact,before,commit))
    \/ Convict \/ (\E active,officer,exact,commit \in BOOLEAN, k \in Kinds: Execute(active,officer,exact,k,commit))
    \/ PresenceFreeze \/ Expire \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == /\ stage \in 0..4 /\ receipts \subseteq 1..4 /\ sentence \in Kinds /\ balance \in 0..2 /\ treasury \in 0..2
          /\ authority \in BOOLEAN /\ evidence \in BOOLEAN /\ assigned \in BOOLEAN /\ selected \in BOOLEAN /\ conviction \in BOOLEAN
          /\ policeFreeze \in BOOLEAN /\ independentFreeze \in BOOLEAN /\ frozen \in BOOLEAN
(* P-CIVICEVIDENCE-01 P-PYCIVICEVIDENCE-01 P-RSCIVICEVIDENCE-01 *)
Authorized == (stage >= 1 => authority /\ evidence)
(* P-CIVICEVIDENCE-02 P-PYCIVICEVIDENCE-02 P-RSCIVICEVIDENCE-02 *)
ScopedAtomic == /\ receipts = 1..stage /\ (stage >= 2 => assigned) /\ (stage >= 3 => selected)
(* P-CIVICEVIDENCE-03 *)
Sentenced == /\ (stage = 4 => conviction) /\ balance+treasury=2 /\ (treasury > 0 => stage=4 /\ sentence="fine")
             /\ frozen = (policeFreeze \/ independentFreeze)
=============================================================================
