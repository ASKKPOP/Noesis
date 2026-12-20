------------------------ MODULE RustProcurementReadiness ------------------------
EXTENDS Naturals, FiniteSets
CONSTANT MaxRevision, MaxAttempts
Stages == 1..3
VARIABLES revision, grantRevision, approved, paused, stage, state, attempts, committed,
          matched, exact, absent, fresh, sentCurrent
vars == <<revision,grantRevision,approved,paused,stage,state,attempts,committed,matched,exact,absent,fresh,sentCurrent>>
Init == /\ revision=0 /\ grantRevision=0 /\ approved=FALSE /\ paused=FALSE
        /\ stage=1 /\ state="ready" /\ attempts=[s \in Stages |-> 0] /\ committed={} /\ matched={}
        /\ exact=FALSE /\ absent=FALSE /\ fresh=FALSE /\ sentCurrent=TRUE
Current == approved /\ ~paused /\ IF stage=1 THEN grantRevision=revision ELSE stage-1 \in matched
Grant == /\ ~approved /\ ~paused /\ approved'=TRUE /\ grantRevision'=revision
         /\ UNCHANGED <<revision,paused,stage,state,attempts,committed,matched,exact,absent,fresh,sentCurrent>>
Change == /\ revision<MaxRevision /\ revision'=revision+1 /\ paused'=~paused /\ fresh'=FALSE
          /\ UNCHANGED <<grantRevision,approved,stage,state,attempts,committed,matched,exact,absent,sentCurrent>>
Fresh == /\ Current /\ state \in {"ready","pending"} /\ fresh'=TRUE
         /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,state,attempts,committed,matched,exact,absent,sentCurrent>>
Reserve == /\ Current /\ state="ready" /\ fresh
           /\ (stage=1 \/ stage-1 \in matched) /\ state'="pending"
           /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,attempts,committed,matched,exact,absent,fresh,sentCurrent>>
Dispatch == /\ state="pending" /\ attempts[stage]<MaxAttempts /\ Current /\ fresh
            /\ (attempts[stage]=0 \/ absent)
            /\ attempts'=[attempts EXCEPT ![stage]=@+1]
            /\ committed' \in {committed, committed \cup {stage}}
            /\ fresh'=FALSE /\ absent'=FALSE /\ sentCurrent'=Current
            /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,state,matched,exact>>
Absent == /\ state="pending" /\ stage \notin committed /\ absent'=TRUE /\ fresh'=FALSE
          /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,state,attempts,committed,matched,exact,sentCurrent>>
Hold == /\ state="pending" /\ state'="held" /\ fresh'=FALSE /\ absent'=FALSE
        /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,attempts,committed,matched,exact,sentCurrent>>
Observe == /\ state \in {"pending","held"} /\ stage \in committed /\ exact' \in BOOLEAN
           /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,state,attempts,committed,matched,absent,fresh,sentCurrent>>
Complete == /\ state \in {"pending","held"} /\ stage \in committed /\ exact
            /\ matched'=matched \cup {stage} /\ state'="complete"
            /\ UNCHANGED <<revision,grantRevision,approved,paused,stage,attempts,committed,exact,absent,fresh,sentCurrent>>
Child == /\ state="complete" /\ stage \in matched /\ stage<3
         /\ stage'=stage+1 /\ state'="ready" /\ exact'=FALSE /\ absent'=FALSE /\ fresh'=FALSE
         /\ UNCHANGED <<revision,grantRevision,approved,paused,attempts,committed,matched,sentCurrent>>
Next == Grant \/ Change \/ Fresh \/ Reserve \/ Dispatch \/ Absent \/ Hold \/ Observe \/ Complete \/ Child \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
\* P-RUSTPROC-01: explicit current approval and its receipt chain for new work.
Authority == /\ ((\E s \in Stages: attempts[s]>0) => approved)
             /\ \A s \in Stages: attempts[s]>0 => (s=1 \/ s-1 \in matched)
\* P-RUSTPROC-02: no blind retry after committed receipt; dispatched work remains pending/held or complete.
Persistent == /\ matched \subseteq committed
              /\ (attempts[stage]>0 => state \in {"pending","held","complete"})
              /\ (absent => stage \notin committed)
              /\ \A s \in Stages: attempts[s]>0 /\ s<stage => s \in matched
\* P-RUSTPROC-03: current revision at dispatch and exact receipt before recovery.
ExactAndCurrent == /\ sentCurrent /\ (state="complete" => stage \in matched /\ exact)
=============================================================================
