-------------------------- MODULE PolisCosponsor --------------------------
EXTENDS Naturals
CONSTANT MaxAttempts, MaxRevision
VARIABLES role, open, revision, paused, decision, phase, fresh, absent,
          attempts, committed, exact, supportedSend, currentSend
vars == <<role,open,revision,paused,decision,phase,fresh,absent,attempts,committed,exact,supportedSend,currentSend>>
Init == /\ role=TRUE /\ open=TRUE /\ revision=0 /\ paused=FALSE
        /\ decision="none" /\ phase="none" /\ fresh=FALSE /\ absent=FALSE
        /\ attempts=0 /\ committed=FALSE /\ exact=FALSE /\ supportedSend=TRUE /\ currentSend=TRUE
Decide == /\ role /\ open /\ ~paused /\ decision="none"
          /\ decision' \in {"support","decline","abstain"}
          /\ phase'=IF decision'="support" THEN "ready" ELSE decision'
          /\ UNCHANGED <<role,open,revision,paused,fresh,absent,attempts,committed,exact,supportedSend,currentSend>>
Change == /\ revision<MaxRevision /\ revision'=revision+1 /\ paused'=~paused /\ fresh'=FALSE
          /\ UNCHANGED <<role,open,decision,phase,absent,attempts,committed,exact,supportedSend,currentSend>>
Role == /\ role'=~role /\ fresh'=FALSE
        /\ UNCHANGED <<open,revision,paused,decision,phase,absent,attempts,committed,exact,supportedSend,currentSend>>
Close == /\ open /\ open'=FALSE /\ fresh'=FALSE
         /\ UNCHANGED <<role,revision,paused,decision,phase,absent,attempts,committed,exact,supportedSend,currentSend>>
Fresh == /\ role /\ open /\ ~paused /\ phase \in {"ready","pending"} /\ fresh'=TRUE
         /\ UNCHANGED <<role,open,revision,paused,decision,phase,absent,attempts,committed,exact,supportedSend,currentSend>>
Reserve == /\ phase="ready" /\ fresh /\ phase'="pending"
           /\ UNCHANGED <<role,open,revision,paused,decision,fresh,absent,attempts,committed,exact,supportedSend,currentSend>>
Dispatch == /\ phase="pending" /\ decision="support" /\ role /\ open /\ ~paused /\ fresh
            /\ attempts<MaxAttempts /\ (attempts=0 \/ absent)
            /\ attempts'=attempts+1 /\ committed' \in {committed,TRUE}
            /\ fresh'=FALSE /\ absent'=FALSE /\ supportedSend'=(decision="support")
            /\ currentSend'=(role /\ open /\ ~paused)
            /\ UNCHANGED <<role,open,revision,paused,decision,phase,exact>>
Absent == /\ phase="pending" /\ ~committed /\ absent'=TRUE /\ fresh'=FALSE
          /\ UNCHANGED <<role,open,revision,paused,decision,phase,attempts,committed,exact,supportedSend,currentSend>>
Hold == /\ phase="pending" /\ phase'="held" /\ fresh'=FALSE /\ absent'=FALSE
        /\ UNCHANGED <<role,open,revision,paused,decision,attempts,committed,exact,supportedSend,currentSend>>
Observe == /\ phase \in {"pending","held"} /\ committed /\ exact' \in BOOLEAN
           /\ UNCHANGED <<role,open,revision,paused,decision,phase,fresh,absent,attempts,committed,supportedSend,currentSend>>
Complete == /\ phase \in {"pending","held"} /\ committed /\ exact /\ phase'="complete"
            /\ UNCHANGED <<role,open,revision,paused,decision,fresh,absent,attempts,committed,exact,supportedSend,currentSend>>
Expire == /\ phase="ready" /\ ~open /\ phase'="expired"
          /\ UNCHANGED <<role,open,revision,paused,decision,fresh,absent,attempts,committed,exact,supportedSend,currentSend>>
Next == Decide \/ Change \/ Role \/ Close \/ Fresh \/ Reserve \/ Dispatch \/ Absent \/ Hold \/ Observe \/ Complete \/ Expire
Spec == Init /\ [][Next]_vars
\* P-POLISCOS-01: independent support alone can authorize a current dispatch.
Authority == supportedSend /\ (attempts>0 => decision="support")
\* P-POLISCOS-02: only exact immutable proof recovers an attempt.
Receipt == (phase="complete" => committed /\ exact)
\* P-POLISCOS-03: committed work cannot be replayed on mere absence; current scoped CAS and durable phase.
Persistent == currentSend /\ (absent => ~committed) /\ (attempts>0 => phase \in {"pending","held","complete"})
=============================================================================
