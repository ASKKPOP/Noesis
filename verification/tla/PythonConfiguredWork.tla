------------------------ MODULE PythonConfiguredWork -------------------------
EXTENDS Naturals

(* P-PYWORK-01: current role, exact scoped Work version and owner consent
   or a previously accepted approved assignment authorize a Work write.
   P-PYWORK-02: clock Build/Test/Verify require current bound boot/epoch,
   evidence, and the clock Build deadline. Battery/Space require exact public
   evidence. Deployment requires independent verification.
   P-PYWORK-03: exact immutable evidence acknowledges a reserved operation;
   same-key conditional retry never creates two effects. *)
Manual == {"create","answer","define","plan","approve","verify","notice"}
Auto == {"build","test","deploy","clock_deploy","battery_build","battery_test","space_build"}
Actions == Manual \cup Auto
VARIABLES action, active, revision, grantRevision, role, scope, consent, assigned,
          boot, evidence, deadline, verified, phase, attempts, effect, exact,
          authorized, evidenceOK, acknowledged
vars == <<action,active,revision,grantRevision,role,scope,consent,assigned,boot,
          evidence,deadline,verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Init == /\ action \in Actions /\ active = TRUE /\ revision = 0 /\ grantRevision = 0
        /\ role \in BOOLEAN /\ scope \in BOOLEAN /\ consent \in BOOLEAN /\ assigned \in BOOLEAN
        /\ boot \in BOOLEAN /\ evidence \in BOOLEAN /\ deadline \in BOOLEAN /\ verified \in BOOLEAN
        /\ phase = "ready" /\ attempts = 0 /\ effect = 0 /\ exact \in BOOLEAN
        /\ authorized = TRUE /\ evidenceOK = TRUE /\ acknowledged = FALSE
Authority == active /\ role /\ scope /\
             IF action \in Manual THEN consent /\ grantRevision = revision ELSE assigned
Proof == CASE action = "build" -> boot /\ evidence /\ deadline
           [] action \in {"test","verify"} -> boot /\ evidence
           [] action = "deploy" -> evidence /\ verified
           [] action = "clock_deploy" -> boot /\ evidence /\ verified
           [] action \in {"battery_build","battery_test","space_build"} -> evidence
           [] OTHER -> TRUE
Pause == /\ revision = 0 /\ active' = FALSE /\ revision' = 1
         /\ UNCHANGED <<action,grantRevision,role,scope,consent,assigned,boot,evidence,deadline,
                         verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Resume == /\ revision = 1 /\ active' = TRUE /\ revision' = 2
          /\ UNCHANGED <<action,grantRevision,role,scope,consent,assigned,boot,evidence,deadline,
                          verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Reauthorize == /\ active /\ phase = "ready" /\ action \in Manual /\ consent
               /\ grantRevision' = revision
               /\ UNCHANGED <<action,active,revision,role,scope,consent,assigned,boot,evidence,deadline,
                               verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Reboot == /\ boot /\ boot' = FALSE
          /\ UNCHANGED <<action,active,revision,grantRevision,role,scope,consent,assigned,evidence,deadline,
                          verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Expire == /\ deadline /\ deadline' = FALSE
          /\ UNCHANGED <<action,active,revision,grantRevision,role,scope,consent,assigned,boot,evidence,
                          verified,phase,attempts,effect,exact,authorized,evidenceOK,acknowledged>>
Send == /\ phase \in {"ready","uncertain"} /\ attempts < 2 /\ Authority /\ Proof
        /\ phase' \in {"uncertain","held"} /\ attempts' = attempts+1
        /\ effect' \in {effect,1} /\ authorized' = Authority /\ evidenceOK' = Proof
        /\ UNCHANGED <<action,active,revision,grantRevision,role,scope,consent,assigned,boot,evidence,deadline,
                        verified,exact,acknowledged>>
Receipt == /\ phase \in {"uncertain","held"} /\ exact /\ effect = 1
           /\ phase' = "done" /\ acknowledged' = exact
           /\ UNCHANGED <<action,active,revision,grantRevision,role,scope,consent,assigned,boot,evidence,deadline,
                           verified,attempts,effect,exact,authorized,evidenceOK>>
Restart == UNCHANGED vars
Next == Pause \/ Resume \/ Reauthorize \/ Reboot \/ Expire \/ Send \/ Receipt \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == action \in Actions /\ active \in BOOLEAN /\ revision \in 0..2 /\ grantRevision \in 0..2
          /\ phase \in {"ready","uncertain","held","done"} /\ attempts \in 0..2
          /\ effect \in 0..1 /\ exact \in BOOLEAN /\ acknowledged \in BOOLEAN
Authorized == authorized
Evidence == evidenceOK
ExactReceipt == /\ (acknowledged => exact /\ effect = 1) /\ (phase = "done" => acknowledged)
                /\ (phase \in {"uncertain","held"} => attempts > 0)
=============================================================================
