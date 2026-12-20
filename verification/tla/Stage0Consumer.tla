---- MODULE Stage0Consumer ----
EXTENDS Naturals
(* P-GOALCONSUMER-01, P-GOALCONSUMER-02.
   One installation database serialized by an immediate SQLite transaction.
   Missing or corrupt storage remains unavailable; restart/engine switch retains the mark. *)
CONSTANT MaxRevision, Digests, Engines
VARIABLES fresh, available, revision, digest, prevRevision, prevDigest, accepted,
          engine, signatureOK, evidenceOK, localOK, gridOK
vars == <<fresh,available,revision,digest,prevRevision,prevDigest,accepted,engine,signatureOK,evidenceOK,localOK,gridOK>>
Init == /\ fresh = TRUE /\ available = FALSE /\ revision = 0 /\ digest = 0
        /\ prevRevision = 0 /\ prevDigest = 0 /\ accepted = FALSE /\ engine \in Engines
        /\ signatureOK = FALSE /\ evidenceOK = FALSE /\ localOK = FALSE /\ gridOK = FALSE
Initialize == /\ fresh /\ ~available /\ fresh' = FALSE /\ available' = TRUE
              /\ UNCHANGED <<revision,digest,prevRevision,prevDigest,accepted,engine,signatureOK,evidenceOK,localOK,gridOK>>
Lose == /\ available /\ available' = FALSE /\ accepted' = FALSE
        /\ prevRevision' = revision /\ prevDigest' = digest
        /\ UNCHANGED <<fresh,revision,digest,engine,signatureOK,evidenceOK,localOK,gridOK>>
Restart == /\ engine' \in Engines /\ accepted' = FALSE /\ prevRevision' = revision /\ prevDigest' = digest
           /\ UNCHANGED <<fresh,available,revision,digest,signatureOK,evidenceOK,localOK,gridOK>>
Permit(r,d,s,e,l,g) == available /\ s /\ e /\ l /\ g /\ (r > revision \/ (r = revision /\ d = digest))
Attempt == \E r \in 1..MaxRevision, d \in Digests, s,e,l,g \in BOOLEAN, runtime \in Engines:
    /\ accepted' = Permit(r,d,s,e,l,g)
    /\ prevRevision' = revision /\ prevDigest' = digest
    /\ revision' = IF accepted' THEN r ELSE revision
    /\ digest' = IF accepted' THEN d ELSE digest
    /\ signatureOK' = s /\ evidenceOK' = e /\ localOK' = l /\ gridOK' = g /\ engine' = runtime
    /\ UNCHANGED <<fresh,available>>
Next == Initialize \/ Lose \/ Restart \/ Attempt
Spec == Init /\ [][Next]_vars
ExactPair == accepted => (available /\ signatureOK /\ evidenceOK /\ localOK /\ gridOK)
Monotonic == /\ revision >= prevRevision /\ (revision = prevRevision => digest = prevDigest)
             /\ (~accepted => revision = prevRevision)
NoReset == ~available => ~accepted
====
