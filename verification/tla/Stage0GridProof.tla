---- MODULE Stage0GridProof ----
EXTENDS Naturals
(* P-GRIDPROOF-01: a protected container-local file can be prepared only from
   exact signed OCI image evidence. P-GRIDPROOF-02: a current authenticated
   caller and a fresh exact challenge/pair are required at read and acceptance. *)
CONSTANT Containers, Challenges
VARIABLES live, file, protected, role, phase, auth, challenge, served, returnedChallenge, accepted,
          checkedManifest, checkedConfig, checkedRepo, checkedSignature, checkedPair
vars==<<live,file,protected,role,phase,auth,challenge,served,returnedChallenge,accepted,
 checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Init== /\ live \in Containers /\ file=0 /\ protected=FALSE /\ role=FALSE /\ phase="idle"
       /\ auth=FALSE /\ challenge=0 /\ served=FALSE /\ returnedChallenge=0 /\ accepted=FALSE
       /\ checkedManifest=FALSE /\ checkedConfig=FALSE /\ checkedRepo=FALSE /\ checkedSignature=FALSE /\ checkedPair=FALSE
Prepare== /\ ~served /\ phase="idle"
          /\ \E m,c,r,s \in BOOLEAN:
              /\ checkedManifest'=m /\ checkedConfig'=c /\ checkedRepo'=r /\ checkedSignature'=s
              /\ file'=IF m /\ c /\ r /\ s THEN live ELSE 0
              /\ protected'=(m /\ c /\ r /\ s)
          /\ UNCHANGED <<live,role,phase,auth,challenge,served,returnedChallenge,accepted,checkedPair>>
Replace== /\ live' \in Containers \ {live} /\ file'=0 /\ protected'=FALSE /\ served'=FALSE /\ accepted'=FALSE /\ phase'="idle"
          /\ UNCHANGED <<role,auth,challenge,returnedChallenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Lose== /\ file'=0 /\ protected'=FALSE /\ served'=FALSE /\ accepted'=FALSE
       /\ UNCHANGED <<live,role,phase,auth,challenge,returnedChallenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Role== /\ role'=~role /\ served'=FALSE /\ accepted'=FALSE
       /\ UNCHANGED <<live,file,protected,phase,auth,challenge,returnedChallenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Start== /\ phase="idle" /\ auth' \in BOOLEAN /\ challenge' \in Challenges /\ phase'="pending"
        /\ served'=FALSE /\ accepted'=FALSE /\ UNCHANGED <<live,file,protected,role,returnedChallenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Finish== /\ phase="pending" /\ phase'="idle"
         /\ served'=(auth /\ role /\ file=live /\ protected)
         /\ returnedChallenge'=IF served' THEN challenge ELSE 0
         /\ accepted'=FALSE
         /\ UNCHANGED <<live,file,protected,role,auth,challenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature,checkedPair>>
Consume== /\ phase="idle" /\ \E p \in BOOLEAN: /\ checkedPair'=p /\ accepted'=(served /\ p /\ returnedChallenge=challenge)
          /\ UNCHANGED <<live,file,protected,role,phase,auth,challenge,served,returnedChallenge,checkedManifest,checkedConfig,checkedRepo,checkedSignature>>
Next== Prepare \/ Replace \/ Lose \/ Role \/ Start \/ Finish \/ Consume
Spec== Init /\ [][Next]_vars
Measured== protected => (file=live /\ checkedManifest /\ checkedConfig /\ checkedRepo /\ checkedSignature)
Authenticated== served => (auth /\ role /\ protected /\ returnedChallenge=challenge)
ExactConsumer== accepted => (served /\ checkedPair /\ returnedChallenge=challenge)
====
