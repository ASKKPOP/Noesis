------------------------------ MODULE CivicOathPq ------------------------------
(* The Brain key code and the hybrid civic oath (D-PQC-07, 2026-12-06): P-OATHPQ-01, -02, -03.
   grid/src/api/civic-oath-pq.ts (parseBrainKeyCode, decideCivicOath), the Civic-DID request route
   (grid/src/api/routes/registry.ts) and POST /api/v1/brain/token/register.

   One Nous. Its Brain holds the Ed25519 key MyEd and the ML-DSA-44 key MyPq; an attacker holds the
   other keys of each suite. The sponsor files either the Brain's key code (MyEd's x and MyPq's
   thumbprint: filedKid = MyPq) or, from an older Brain, its Ed25519 key alone (filedKid = None);
   the Polis may approve at any time. At any moment Ed25519 may fall (Break), after which the
   attacker forges any Ed25519 signature. ML-DSA is not broken. A Civic-DID request carries the
   Ed25519 oath of a key x and, optionally, the hybrid oath (an ML-DSA key p, an Ed25519 signature
   and an ML-DSA signature over the text naming this Nous and p). The Brain's own request (P-OATHPQ-01)
   is MyEd's oath plus the hybrid oath of MyPq, both signed; anyone may replay it.

   Able to fail (each alone): AcceptEdOnly (an approval filed with a thumbprint issues on the
   Ed25519 oath alone) breaks NoDowngrade, ClassicalSafe and QuantumSafe; IgnoreKid (the hybrid oath
   of any ML-DSA key issues) breaks NoDowngrade, ClassicalSafe and QuantumSafe; SkipPqSig (the
   ML-DSA signature is not checked) breaks Possession and ClassicalSafe; UnboundRow (the token row
   is inserted without the key) breaks BoundAtIssuance and QuantumSafe; SkipKeyX (the filed x is not
   compared) breaks ClassicalSafe; BrainNoHybrid (the Brain sends the Ed25519 oath alone) breaks
   BrainAccepted. *)
EXTENDS Naturals

CONSTANTS EdKeys, PqKeys, MyEd, MyPq, None,
          AcceptEdOnly, IgnoreKid, SkipPqSig, UnboundRow, SkipKeyX, BrainNoHybrid

VARIABLES filedKid,   \* the thumbprint in the filed key code, or None (nous_registrations.brain_pq_kid)
          approved,   \* the registration is approved
          quantum,    \* Ed25519 has fallen
          issued,     \* the Civic-DID record [ed, pq] (pq: existence_pq_public_key_jwk), or None
          issuedBy,   \* ghost: "brain" (its own request, maybe replayed) or "attacker"; None before
          issuedHeld, \* ghost: the stored ML-DSA key signed the request that stored it (TRUE if none)
          row,        \* the Brain's token row [pq] (brain_tokens.pq_public_key_jwk), or None
          attackerIn, \* ghost: a bearer token the attacker made was accepted
          last        \* the answer to the Brain's own request: "issued", "wait", "conflict", "refused"; None after any other step

vars == <<filedKid, approved, quantum, issued, issuedBy, issuedHeld, row, attackerIn, last>>

Hybrid == [pq : PqKeys, edOk : BOOLEAN, pqOk : BOOLEAN]

TypeOK ==
    /\ filedKid \in {MyPq, None}
    /\ approved \in BOOLEAN /\ quantum \in BOOLEAN /\ issuedHeld \in BOOLEAN /\ attackerIn \in BOOLEAN
    /\ issued \in [ed : EdKeys, pq : PqKeys \cup {None}] \cup {None}
    /\ issuedBy \in {"brain", "attacker", None}
    /\ row \in [pq : PqKeys \cup {None}] \cup {None}
    /\ last \in {"issued", "wait", "conflict", "refused", None}

Init ==
    /\ filedKid \in {MyPq, None}
    /\ approved = FALSE /\ quantum = FALSE
    /\ issued = None /\ issuedBy = None /\ issuedHeld = TRUE
    /\ row = None /\ attackerIn = FALSE /\ last = None

Approve == /\ ~approved /\ approved' = TRUE /\ last' = None
           /\ UNCHANGED <<filedKid, quantum, issued, issuedBy, issuedHeld, row, attackerIn>>

Break == /\ ~quantum /\ quantum' = TRUE /\ last' = None
         /\ UNCHANGED <<filedKid, approved, issued, issuedBy, issuedHeld, row, attackerIn>>

(* decideCivicOath and the route around it: the outcome of a request. *)
Outcome(v1Ok, x, h) ==
    IF issued # None THEN "conflict"
    ELSE IF ~v1Ok THEN "refused"
    ELSE IF ~approved THEN "wait"
    ELSE IF x # MyEd /\ ~SkipKeyX THEN "refused"
    ELSE IF h # None /\ ~h.edOk THEN "refused"
    ELSE IF h # None /\ ~h.pqOk /\ ~SkipPqSig THEN "refused"
    ELSE IF filedKid # None /\ h = None /\ ~AcceptEdOnly THEN "refused"
    ELSE IF filedKid # None /\ h # None /\ h.pq # filedKid /\ ~IgnoreKid THEN "refused"
    ELSE "issued"

Deliver(who, v1Ok, x, h) ==
    LET o == Outcome(v1Ok, x, h) IN
    /\ IF o = "issued"
          THEN /\ issued' = [ed |-> x, pq |-> IF h = None THEN None ELSE h.pq]
               /\ issuedBy' = who
               /\ issuedHeld' = (h = None \/ h.pqOk)
          ELSE UNCHANGED <<issued, issuedBy, issuedHeld>>
    /\ last' = IF who = "brain" THEN o ELSE None
    /\ UNCHANGED <<filedKid, approved, quantum, row, attackerIn>>

(* The Brain's own request, sent (or replayed by anyone). *)
BrainRequest ==
    Deliver("brain", TRUE, MyEd,
            IF BrainNoHybrid THEN None ELSE [pq |-> MyPq, edOk |-> TRUE, pqOk |-> TRUE])

(* The attacker's: any Ed25519 key it holds (MyEd only once Ed25519 has fallen), any ML-DSA key,
   signatures it can make or garbage. *)
AttackerRequest ==
    \E x \in EdKeys, h \in Hybrid \cup {None}, v1Ok \in BOOLEAN :
        /\ v1Ok => (x # MyEd \/ quantum)
        /\ h # None => ((h.edOk => (x # MyEd \/ quantum)) /\ (h.pqOk => h.pq # MyPq))
        /\ Deliver("attacker", v1Ok, x, h)

(* /brain/token/register: the token row starts with the key stored with the Civic-DID. *)
RegisterToken ==
    /\ issued # None /\ row = None
    /\ row' = [pq |-> IF UnboundRow THEN None ELSE issued.pq]
    /\ last' = None
    /\ UNCHANGED <<filedKid, approved, quantum, issued, issuedBy, issuedHeld, attackerIn>>

(* A bearer token the attacker makes: Ed25519 for the issued key (forged once it has fallen) or
   ML-DSA by a key it holds. Accepted only as tryDid accepts it. *)
AttackerToken ==
    /\ row # None
    /\ \/ /\ quantum \/ issued.ed # MyEd
          /\ row.pq = None
          /\ attackerIn' = TRUE
       \/ \E p \in PqKeys \ {MyPq} : row.pq = p /\ attackerIn' = TRUE
    /\ last' = None
    /\ UNCHANGED <<filedKid, approved, quantum, issued, issuedBy, issuedHeld, row>>

Next == Approve \/ Break \/ BrainRequest \/ AttackerRequest \/ RegisterToken \/ AttackerToken

Spec == Init /\ [][Next]_vars

\* P-OATHPQ-02: an approval filed with a thumbprint is issued with that very ML-DSA key.
NoDowngrade == (issued # None /\ filedKid # None) => issued.pq = filedKid
\* P-OATHPQ-02: a stored ML-DSA key signed the request that stored it.
Possession == (issued # None /\ issued.pq # None) => issuedHeld
\* Only a broken Ed25519 key on an Ed25519-only filing lets the attacker obtain the Civic-DID.
ClassicalSafe == issuedBy = "attacker" => (quantum /\ filedKid = None)
\* P-OATHPQ-03: the token row starts with the key stored at issuance.
BoundAtIssuance == row # None => row.pq = issued.pq
\* A key-code filing stays closed to the attacker after Ed25519 falls.
QuantumSafe == filedKid # None => ~attackerIn
\* P-OATHPQ-01: the Brain's own request is never refused (it may wait, or meet its own replay).
BrainAccepted == last # "refused"

\* A Civic-DID, once issued, never changes.
IssueOnce == [][issued # None => issued' = issued]_vars
=============================================================================
