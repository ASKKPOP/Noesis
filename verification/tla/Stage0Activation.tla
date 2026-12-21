---- MODULE Stage0Activation ----
EXTENDS Naturals
(* P-GOALACT-01. Each local transition is checked against the installation mark
   while the same database lock excludes revision changes. *)
CONSTANT MaxRevision, Digests, Engines
VARIABLES revision, digest, seals, available, performed, usedRevision, usedDigest
vars == <<revision,digest,seals,available,performed,usedRevision,usedDigest>>
Init == /\ revision = 0 /\ digest = 0 /\ available = TRUE
        /\ seals = [engine \in Engines |-> <<0,0>>]
        /\ performed = FALSE /\ usedRevision = 0 /\ usedDigest = 0
Accept == \E engine \in Engines, r \in 1..MaxRevision, d \in Digests:
    /\ available /\ (r > revision \/ (r = revision /\ digest = d))
    /\ revision' = r /\ digest' = d
    /\ seals' = [seals EXCEPT ![engine] = <<r,d>>]
    /\ performed' = FALSE /\ UNCHANGED <<available,usedRevision,usedDigest>>
Use == \E e \in Engines:
    /\ performed' = (available /\ revision > 0 /\ seals[e] = <<revision,digest>>)
    /\ usedRevision' = seals[e][1] /\ usedDigest' = seals[e][2]
    /\ UNCHANGED <<revision,digest,seals,available>>
Lose == /\ available /\ available' = FALSE /\ performed' = FALSE
        /\ UNCHANGED <<revision,digest,seals,usedRevision,usedDigest>>
Next == Accept \/ Use \/ Lose
Spec == Init /\ [][Next]_vars
TypeOK == /\ revision \in 0..MaxRevision /\ digest \in Digests \cup {0}
          /\ seals \in [Engines -> (0..MaxRevision) \X (Digests \cup {0})]
          /\ available \in BOOLEAN /\ performed \in BOOLEAN
          /\ usedRevision \in 0..MaxRevision /\ usedDigest \in Digests \cup {0}
ExactCurrent == performed => (available /\ revision > 0 /\ usedRevision = revision /\ usedDigest = digest)
====
