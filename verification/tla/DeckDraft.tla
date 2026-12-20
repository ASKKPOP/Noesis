-------------------------- MODULE DeckDraft --------------------------
EXTENDS Integers
CONSTANT MaxAttempts, MaxRevision
VARIABLES scoped, revision, paused, independent, approval, phase, fresh, absent, attempts, committed, exact, sentAuthority
vars == <<scoped,revision,paused,independent,approval,phase,fresh,absent,attempts,committed,exact,sentAuthority>>
Init == /\ scoped=TRUE /\ revision=0 /\ paused=FALSE /\ independent=FALSE /\ approval=-1
        /\ phase="none" /\ fresh=FALSE /\ absent=FALSE /\ attempts=0 /\ committed=FALSE /\ exact=FALSE /\ sentAuthority=TRUE
Decide == /\ scoped /\ ~paused /\ phase="none" /\ independent'=TRUE /\ phase'="review"
          /\ UNCHANGED <<scoped,revision,paused,approval,fresh,absent,attempts,committed,exact,sentAuthority>>
Approve == /\ independent /\ ~paused /\ phase \in {"review","approved"} /\ approval'=revision /\ phase'="approved"
           /\ UNCHANGED <<scoped,revision,paused,independent,fresh,absent,attempts,committed,exact,sentAuthority>>
Decline == /\ phase \in {"review","approved"} /\ phase'="declined" /\ fresh'=FALSE
           /\ UNCHANGED <<scoped,revision,paused,independent,approval,absent,attempts,committed,exact,sentAuthority>>
Change == /\ revision<MaxRevision /\ revision'=revision+1 /\ paused'=~paused /\ fresh'=FALSE
          /\ UNCHANGED <<scoped,independent,approval,phase,absent,attempts,committed,exact,sentAuthority>>
Scope == /\ scoped'=~scoped /\ fresh'=FALSE
         /\ UNCHANGED <<revision,paused,independent,approval,phase,absent,attempts,committed,exact,sentAuthority>>
Current == independent /\ approval=revision /\ ~paused /\ scoped
Fresh == /\ Current /\ phase \in {"approved","pending"} /\ fresh'=TRUE
         /\ UNCHANGED <<scoped,revision,paused,independent,approval,phase,absent,attempts,committed,exact,sentAuthority>>
Reserve == /\ Current /\ phase="approved" /\ fresh /\ phase'="pending"
           /\ UNCHANGED <<scoped,revision,paused,independent,approval,fresh,absent,attempts,committed,exact,sentAuthority>>
Send == /\ Current /\ phase="pending" /\ fresh /\ attempts<MaxAttempts /\ (attempts=0 \/ absent)
        /\ attempts'=attempts+1 /\ committed' \in {committed,TRUE}
        /\ fresh'=FALSE /\ absent'=FALSE /\ sentAuthority'=Current
        /\ UNCHANGED <<scoped,revision,paused,independent,approval,phase,exact>>
Absent == /\ phase="pending" /\ ~committed /\ absent'=TRUE /\ fresh'=FALSE
          /\ UNCHANGED <<scoped,revision,paused,independent,approval,phase,attempts,committed,exact,sentAuthority>>
Hold == /\ phase="pending" /\ phase'="held" /\ absent'=FALSE /\ fresh'=FALSE
        /\ UNCHANGED <<scoped,revision,paused,independent,approval,attempts,committed,exact,sentAuthority>>
Observe == /\ phase \in {"pending","held"} /\ committed /\ exact' \in BOOLEAN
           /\ UNCHANGED <<scoped,revision,paused,independent,approval,phase,fresh,absent,attempts,committed,sentAuthority>>
Complete == /\ phase \in {"pending","held"} /\ committed /\ exact /\ phase'="complete"
            /\ UNCHANGED <<scoped,revision,paused,independent,approval,fresh,absent,attempts,committed,exact,sentAuthority>>
Expire == /\ phase="approved" /\ ~scoped /\ phase'="expired"
          /\ UNCHANGED <<scoped,revision,paused,independent,approval,fresh,absent,attempts,committed,exact,sentAuthority>>
Next == Decide \/ Approve \/ Decline \/ Change \/ Scope \/ Fresh \/ Reserve \/ Send \/ Absent \/ Hold \/ Observe \/ Complete \/ Expire
Spec == Init /\ [][Next]_vars
\* P-DECKDRAFT-01: only an independently chosen lawful candidate can reach dispatch.
Independent == (attempts>0 => independent)
\* P-DECKDRAFT-02: present approval and candidate authority at dispatch.
Disclosure == sentAuthority /\ (attempts>0 => approval>=0)
\* P-DECKDRAFT-03: immutable proof and durable reservation, no blind retry.
Persistent == (phase="complete" => committed /\ exact) /\ (absent => ~committed) /\ (attempts>0 => phase \in {"pending","held","complete"})
=============================================================================
