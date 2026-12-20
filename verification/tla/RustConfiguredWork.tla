------------------------ MODULE RustConfiguredWork ------------------------
EXTENDS Naturals
CONSTANT MaxRevision, MaxAttempts, MaxTick
VARIABLES revision, grantRev, paused, phase, auto, authorized, scopeOK, evidenceOK, clockWork,
          clockBound, observed, floor, absent, fresh, attempts, committed, exact, receiptTick,
          sentAuthority, sentEvidence
vars == <<revision,grantRev,paused,phase,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,absent,fresh,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Init == /\ revision=0 /\ grantRev=0 /\ paused=FALSE /\ phase="unassigned" /\ auto=FALSE /\ authorized=FALSE
        /\ scopeOK=FALSE /\ evidenceOK=FALSE /\ clockWork=FALSE /\ clockBound=FALSE /\ observed=0 /\ floor=0
        /\ absent=FALSE /\ fresh=FALSE /\ attempts=0 /\ committed=FALSE /\ exact=FALSE /\ receiptTick=0
        /\ sentAuthority=TRUE /\ sentEvidence=TRUE
Authority == authorized /\ ~paused /\ (auto \/ grantRev=revision) /\ scopeOK
Evidence == evidenceOK /\ (~clockWork \/ (clockBound /\ observed>=floor))
Grant == /\ phase="unassigned" /\ ~paused /\ auto' \in BOOLEAN /\ clockWork' \in BOOLEAN
         /\ authorized'=TRUE /\ grantRev'=revision /\ phase'="ready"
         /\ UNCHANGED <<revision,paused,scopeOK,evidenceOK,clockBound,observed,floor,absent,fresh,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Change == /\ revision<MaxRevision /\ revision'=revision+1 /\ paused'=~paused /\ fresh'=FALSE
          /\ UNCHANGED <<grantRev,phase,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,absent,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Absence == /\ phase \in {"ready","sent"} /\ ~committed /\ absent'=TRUE /\ fresh'=FALSE
           /\ UNCHANGED <<revision,grantRev,paused,phase,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Observe == /\ phase \in {"ready","sent"} /\ absent /\ scopeOK' \in BOOLEAN /\ evidenceOK' \in BOOLEAN
           /\ clockBound' \in BOOLEAN /\ observed' \in 0..MaxTick /\ fresh'=TRUE
           /\ UNCHANGED <<revision,grantRev,paused,phase,auto,authorized,clockWork,floor,absent,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Reserve == /\ phase="ready" /\ absent /\ fresh /\ Authority /\ Evidence /\ phase'="sent"
           /\ floor'=(IF clockWork THEN observed ELSE 0)
           /\ UNCHANGED <<revision,grantRev,paused,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,absent,fresh,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Dispatch == /\ phase="sent" /\ attempts<MaxAttempts /\ absent /\ fresh /\ Authority /\ Evidence
            /\ floor'=(IF clockWork THEN observed ELSE 0) /\ attempts'=attempts+1 /\ committed' \in {FALSE,TRUE}
            /\ sentAuthority'=Authority /\ sentEvidence'=Evidence /\ fresh'=FALSE /\ absent'=FALSE
            /\ UNCHANGED <<revision,grantRev,paused,phase,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,exact,receiptTick>>
Hold == /\ phase="sent" /\ attempts>0 /\ phase'="held" /\ fresh'=FALSE /\ absent'=FALSE
        /\ UNCHANGED <<revision,grantRev,paused,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Receipt == /\ phase \in {"sent","held"} /\ committed /\ exact' \in BOOLEAN /\ receiptTick' \in 0..MaxTick
           /\ UNCHANGED <<revision,grantRev,paused,phase,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,absent,fresh,attempts,committed,sentAuthority,sentEvidence>>
Complete == /\ phase \in {"sent","held"} /\ committed /\ exact /\ (~clockWork \/ receiptTick>=floor) /\ phase'="done"
            /\ UNCHANGED <<revision,grantRev,paused,auto,authorized,scopeOK,evidenceOK,clockWork,clockBound,observed,floor,absent,fresh,attempts,committed,exact,receiptTick,sentAuthority,sentEvidence>>
Next == Grant \/ Change \/ Absence \/ Observe \/ Reserve \/ Dispatch \/ Hold \/ Receipt \/ Complete \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
\* P-RUSTWORK-01: dispatch authority includes current mode and the reviewed assignment/version.
AuthorizedDispatch == attempts>0 => sentAuthority /\ authorized
\* P-RUSTWORK-02: only scoped public evidence and same-boot nonretrograde clock enable write/recovery.
PublicEvidence == /\ (attempts>0 => sentEvidence)
                  /\ (phase="done" /\ clockWork => receiptTick>=floor)
\* P-RUSTWORK-03: durable reservation before sending, same-key retry only after absence and fresh scope; exact receipt only recovery.
Durable == /\ (attempts>0 => phase \in {"sent","held","done"}) /\ (absent => ~committed)
           /\ (phase="done" => committed /\ exact)
=============================================================================
