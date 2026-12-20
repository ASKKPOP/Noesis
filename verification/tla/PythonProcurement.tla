----------------------- MODULE PythonProcurement -----------------------
EXTENDS Naturals

(* P-PYPROC-01: exact owner grant, current policy, own live projection and
   approved delivery payload are necessary for a new mutation.
   P-PYPROC-02: exact immutable evidence alone advances the reserved operation;
   same-key conditional retry has at most one transactional effect.
   P-PYPROC-03: built requires acknowledged own design and matching round. *)
VARIABLES action, phase, active, revision, grantRev, own, live, payload, exact,
          predecessor, sameRound, attempts, effect, authorized, completed, receiptUsed, builtAuthorized
vars == <<action, phase, active, revision, grantRev, own, live, payload, exact,
          predecessor, sameRound, attempts, effect, authorized, completed, receiptUsed, builtAuthorized>>
Init == /\ action \in {"bid","take","design"}
        /\ phase = "ready" /\ active = TRUE /\ revision = 0 /\ grantRev = 0
        /\ own \in BOOLEAN /\ live \in BOOLEAN /\ payload \in BOOLEAN /\ exact \in BOOLEAN
        /\ predecessor = FALSE /\ sameRound \in BOOLEAN /\ attempts = 0 /\ effect = 0
        /\ authorized = TRUE /\ completed = FALSE /\ receiptUsed = FALSE /\ builtAuthorized = TRUE

Pause == /\ revision = 0 /\ active' = FALSE /\ revision' = 1
         /\ UNCHANGED <<action,phase,grantRev,own,live,payload,exact,predecessor,sameRound,
                         attempts,effect,authorized,completed,receiptUsed,builtAuthorized>>
Resume == /\ revision = 1 /\ active' = TRUE /\ revision' = 2
          /\ UNCHANGED <<action,phase,grantRev,own,live,payload,exact,predecessor,sameRound,
                          attempts,effect,authorized,completed,receiptUsed,builtAuthorized>>
Reauthorize == /\ active /\ phase = "ready" /\ ~predecessor /\ grantRev' = revision
               /\ UNCHANGED <<action,phase,active,revision,own,live,payload,exact,predecessor,sameRound,
                               attempts,effect,authorized,completed,receiptUsed,builtAuthorized>>
MaySend == phase \in {"ready","uncertain"} /\ active /\ own /\ live /\ payload
           /\ (grantRev = revision \/ predecessor) /\ (action = "built" => predecessor /\ sameRound)
(* A retry may race an earlier transaction after the miss. The unchanged
   operation key's unique receipt constraint rolls back a duplicate effect. *)
Send == /\ MaySend /\ attempts < 2
        /\ phase' \in {"uncertain","held"} /\ attempts' = attempts+1
        /\ effect' \in {effect, 1}
        /\ authorized' = MaySend /\ builtAuthorized' = (action = "built" => predecessor /\ sameRound)
        /\ UNCHANGED <<action,active,revision,grantRev,own,live,payload,exact,predecessor,sameRound,
                        completed,receiptUsed>>
Receipt == /\ phase \in {"uncertain","held"} /\ active /\ own /\ exact /\ effect = 1
           /\ receiptUsed' = exact /\ completed' = TRUE
           /\ IF action \in {"take","design"}
               THEN /\ action' = (IF action = "take" THEN "design" ELSE "built")
                    /\ phase' = "ready" /\ predecessor' = TRUE /\ attempts' = 0 /\ effect' = 0
                    /\ live' \in BOOLEAN /\ sameRound' \in BOOLEAN /\ exact' \in BOOLEAN
               ELSE /\ phase' = "done"
                    /\ UNCHANGED <<action,predecessor,attempts,effect,live,sameRound,exact>>
           /\ UNCHANGED <<active,revision,grantRev,own,payload,authorized,builtAuthorized>>
Restart == UNCHANGED vars
Next == Pause \/ Resume \/ Reauthorize \/ Send \/ Receipt \/ Restart
Spec == Init /\ [][Next]_vars

Authorized == authorized
ExactDurability == /\ (completed => receiptUsed) /\ effect \in 0..1
                   /\ (phase \in {"uncertain","held"} => attempts > 0)
                   /\ (phase = "done" => completed /\ effect = 1)
BuiltEvidence == /\ builtAuthorized /\ (action = "built" => predecessor)
=============================================================================
