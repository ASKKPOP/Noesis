---- MODULE Stage0ReleaseAttestation ----
EXTENDS Naturals, FiniteSets
(* P-GOALATTEST-01, P-GOALATTEST-02, P-GOALATTEST-03. Abstract bounded runtime/executor-case inventory,
   signature and exact build pairing. The real producer has 68 x 11 cases.
   Only trusted fixture collection enters evidence; forged input cannot. *)
CONSTANT Rows, Cases, MaxRevision, Digests
AllEvidence == Rows \X Cases
VARIABLES evidence, prepared, signed, revision, digest, priorRevision, priorDigest,
          active, proofSignature, proofComplete, proofPair
vars == <<evidence,prepared,signed,revision,digest,priorRevision,priorDigest,
          active,proofSignature,proofComplete,proofPair>>
Init == /\ evidence = {} /\ prepared = FALSE /\ signed = FALSE
        /\ revision = 0 /\ digest = 0 /\ priorRevision = 0 /\ priorDigest = 0
        /\ active = FALSE /\ proofSignature = FALSE /\ proofComplete = FALSE /\ proofPair = FALSE
Collect == /\ ~prepared /\ \E item \in AllEvidence \ evidence: evidence' = evidence \cup {item}
           /\ UNCHANGED <<prepared,signed,revision,digest,priorRevision,priorDigest,active,proofSignature,proofComplete,proofPair>>
Prepare == /\ ~prepared /\ evidence = AllEvidence /\ prepared' = TRUE
           /\ UNCHANGED <<evidence,signed,revision,digest,priorRevision,priorDigest,active,proofSignature,proofComplete,proofPair>>
Sign == /\ prepared /\ ~signed /\ signed' = TRUE
        /\ UNCHANGED <<evidence,prepared,revision,digest,priorRevision,priorDigest,active,proofSignature,proofComplete,proofPair>>
Accept(r,d,s,c,p) == s /\ c /\ p /\ (r > revision \/ (r = revision /\ d = digest))
Receive == \E r \in 1..MaxRevision, d \in Digests, s,c,p \in BOOLEAN:
    /\ priorRevision' = revision /\ priorDigest' = digest
    /\ active' = Accept(r,d,s,c,p)
    /\ revision' = IF active' THEN r ELSE revision
    /\ digest' = IF active' THEN d ELSE digest
    /\ proofSignature' = s /\ proofComplete' = c /\ proofPair' = p
    /\ UNCHANGED <<evidence,prepared,signed>>
Next == Collect \/ Prepare \/ Sign \/ Receive
Spec == Init /\ [][Next]_vars
FullVerified == /\ (prepared => evidence = AllEvidence) /\ (signed => prepared)
BoundActivation == active => (proofSignature /\ proofComplete /\ proofPair)
MonotonicRevision == /\ revision >= priorRevision
                     /\ (revision = priorRevision => digest = priorDigest)
                     /\ (~active => revision = priorRevision)
====
