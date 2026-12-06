------------------------------ MODULE HybridKem ------------------------------
(* Hybrid X25519 + ML-KEM-768 key agreement for whispers and the P2P SDP handoff (D-PQC-09,
   2026-12-06): P-KEMPQ-01, P-KEMPQ-02, P-KEMPQ-03, P-KEMPQ-04, P-KEMPQ-05.
   grid/src/api/brain-kem-key.ts (decideKemBind, whisperRelayVerdict, p2pRelayVerdict),
   grid/src/api/routes/brain-kem.ts (register-kem, the key directory, kemBoundFor),
   brain/src/noesis_brain/whisper/{sender,decrypt,keyring}.py, brain/src/noesis_brain/wire/p2p.py.

   One recipient Brain R. It holds its Ed25519 key, maybe an ML-DSA-44 token key bound at the Grid
   (pq, D-PQC-06) and the ML-KEM key Mine; an attacker holds every other ML-KEM key. At any moment
   Ed25519 and X25519 may fall (Break: a quantum computer): the attacker then forges any Ed25519
   signature and reads any classical-only blob. ML-KEM-768 and ML-DSA-44 are not broken.

   A bind names a key k, an Ed25519 signature (the Brain's, or forged) and an ML-DSA signature by
   the Brain's token key or none (the attacker cannot make one). The Grid binds once (decideKemBind
   + bindKemKey's `WHERE kem_public_key_jwk IS NULL`). Freshness and the answer table are the Lean
   model and the property tests; here every bind is in its window.

   A sender holds a snapshot of R's KEM key from the Grid's key directory (view; None = no key or not
   fetched — the directory answers 404 for a revoked Brain). An honest sender seals version 2 to the
   key it holds, else version 1. The relay refuses anything but version 2 to a Brain with a bound
   key (kemBoundFor ignores revocation, so a revoked Brain cannot be used to downgrade); a refused
   sender drops its snapshot and fetches again. The relay cannot see which key a blob was sealed to,
   so SealedToBound rests on bind-once. The attacker sends anything. R opens a version 2 blob only
   with Mine, and once its own bind was answered 200 (kemOn) it refuses version 1.
   The P2P handoff is the same picture: p2pRelayVerdict is the whisper rule with the NPv2 shape,
   and the P2P client sends nothing while the directory is unreadable.

   Able to fail (each alone): SkipRelay = TRUE (the relay ignores the bound key) breaks
   NoDowngradeRelayed and QuantumSafe; Rebind = TRUE (a bound key may be replaced) breaks BindOnce,
   SealedToBound and KemOnMeansMine; SkipPqSig = TRUE (the ML-DSA signature is not required once a
   token key is bound) breaks OnlyOwnerBinds; RecipientTakesV1 = TRUE (R opens version 1 after its
   bind) breaks NoDowngradeOpened. *)
EXTENDS Naturals

CONSTANTS Keys, Mine, None, SkipRelay, Rebind, SkipPqSig, RecipientTakesV1

VARIABLES bound,      \* the bound ML-KEM key, or None             (brain_tokens.kem_public_key_jwk)
          boundBy,    \* ghost: "brain" or "attacker"; None before
          revoked,    \* brain_tokens.revoked
          pq,         \* the Brain's ML-DSA-44 token key is bound (D-PQC-06)
          quantum,    \* Ed25519 and X25519 have fallen
          pqAtBreak,  \* ghost: pq was already bound when they fell
          brainBound, \* ghost: the Brain's own bind was accepted (stays TRUE)
          kemOn,      \* the Brain: its bind was answered 200, it seals and opens hybrid only
          view,       \* an honest sender's snapshot of R's KEM key
          inbox,      \* blobs the relay accepted for R
          last        \* this step's result, None after any other step

vars == <<bound, boundBy, revoked, pq, quantum, pqAtBreak, brainBound, kemOn, view, inbox, last>>

Msgs == [ver : {1, 2}, key : Keys \cup {None}, honest : BOOLEAN]

TypeOK ==
    /\ bound \in Keys \cup {None} /\ boundBy \in {"brain", "attacker", None}
    /\ revoked \in BOOLEAN /\ pq \in BOOLEAN /\ quantum \in BOOLEAN /\ pqAtBreak \in BOOLEAN
    /\ brainBound \in BOOLEAN /\ kemOn \in BOOLEAN
    /\ view \in Keys \cup {None}
    /\ inbox \subseteq Msgs
    /\ last \in [kind : {"bind", "relay", "open"}, ok : BOOLEAN, m : Msgs \cup {None}] \cup {None}

Init ==
    /\ bound = None /\ boundBy = None /\ revoked = FALSE /\ pq = FALSE /\ quantum = FALSE
    /\ pqAtBreak = FALSE /\ brainBound = FALSE /\ kemOn = FALSE /\ view = None /\ inbox = {}
    /\ last = None

(* register-pq succeeded (D-PQC-06; BrainPqKey.tla is that step). *)
PqBind ==
    /\ ~pq /\ ~revoked /\ pq' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, boundBy, revoked, quantum, pqAtBreak, brainBound, kemOn, view, inbox>>

(* register-kem. The Brain sends only its own key Mine, with its ML-DSA signature once pq is bound
   (it binds the KEM key after its token key, __main__.py / main.rs); the attacker signs with a
   forged Ed25519 signature and no ML-DSA one. *)
Bind(k, forged) ==
    /\ forged \/ k = Mine
    /\ LET pqSig == ~forged /\ pq
           ok    == /\ ~revoked /\ (~forged \/ quantum)
                    /\ (~pq \/ pqSig \/ SkipPqSig)
                    /\ (bound = None \/ bound = k \/ Rebind)
           new   == ok /\ bound # k
       IN /\ bound' = IF ok THEN k ELSE bound
          /\ boundBy' = IF new THEN (IF forged THEN "attacker" ELSE "brain") ELSE boundBy
          /\ brainBound' = (brainBound \/ (ok /\ ~forged))
          \* a refusal does not stop the Brain: it stays classical (bind_kem_key -> False)
          /\ kemOn' = IF forged THEN kemOn ELSE ok
          /\ last' = [kind |-> "bind", ok |-> ok, m |-> None]
    /\ UNCHANGED <<revoked, pq, quantum, pqAtBreak, view, inbox>>

(* GET /api/v1/brain/keys/:did — 404 (no key in the view) for a revoked Brain. *)
Fetch ==
    /\ view' = (IF revoked THEN None ELSE bound) /\ last' = None
    /\ UNCHANGED <<bound, boundBy, revoked, pq, quantum, pqAtBreak, brainBound, kemOn, inbox>>

Relay(msg) ==
    LET ok == bound = None \/ msg.ver = 2 \/ SkipRelay
    IN /\ inbox' = IF ok THEN inbox \cup {msg} ELSE inbox
       /\ last' = [kind |-> "relay", ok |-> ok, m |-> msg]

(* An honest sender: version 2 to the key it holds, else version 1; refused, it drops the snapshot. *)
SendHonest ==
    LET msg == IF view = None THEN [ver |-> 1, key |-> None, honest |-> TRUE]
                              ELSE [ver |-> 2, key |-> view, honest |-> TRUE]
    IN /\ Relay(msg)
       /\ view' = IF bound = None \/ msg.ver = 2 \/ SkipRelay THEN view ELSE None
       /\ UNCHANGED <<bound, boundBy, revoked, pq, quantum, pqAtBreak, brainBound, kemOn>>

SendAttacker(ver, key) ==
    /\ (ver = 1) = (key = None)
    /\ Relay([ver |-> ver, key |-> key, honest |-> FALSE])
    /\ UNCHANGED <<bound, boundBy, revoked, pq, quantum, pqAtBreak, brainBound, kemOn, view>>

(* R opens a blob: version 2 only with its own key once kemOn; version 1 only while classical. *)
Open(msg) ==
    /\ msg \in inbox
    /\ LET ok == IF msg.ver = 2 THEN kemOn /\ msg.key = Mine ELSE (~kemOn \/ RecipientTakesV1)
       IN last' = [kind |-> "open", ok |-> ok, m |-> msg]
    /\ UNCHANGED <<bound, boundBy, revoked, pq, quantum, pqAtBreak, brainBound, kemOn, view, inbox>>

Revoke ==
    /\ revoked' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, boundBy, pq, quantum, pqAtBreak, brainBound, kemOn, view, inbox>>

Break ==
    /\ ~quantum /\ quantum' = TRUE /\ pqAtBreak' = pq /\ last' = None
    /\ UNCHANGED <<bound, boundBy, revoked, pq, brainBound, kemOn, view, inbox>>

Next ==
    \/ PqBind
    \/ \E k \in Keys, f \in BOOLEAN : Bind(k, f)
    \/ Fetch
    \/ SendHonest
    \/ \E v \in {1, 2}, k \in Keys \cup {None} : SendAttacker(v, k)
    \/ \E msg \in inbox : Open(msg)
    \/ Revoke
    \/ Break

Spec == Init /\ [][Next]_vars

RelayOk == last # None /\ last.kind = "relay" /\ last.ok
OpenOk  == last # None /\ last.kind = "open" /\ last.ok

(* P-KEMPQ-04: to a Brain with a bound KEM key the relay passes only hybrid blobs ... *)
NoDowngradeRelayed == RelayOk /\ bound # None => last.m.ver = 2

(* ... an honest sender's hybrid blob is sealed to the bound key, stale snapshots included ... *)
SealedToBound == RelayOk /\ last.m.honest /\ last.m.ver = 2 => last.m.key = bound

(* ... and the Brain, once its bind was answered, opens nothing classical. *)
NoDowngradeOpened == OpenOk /\ kemOn => last.m.ver = 2

(* The point of it: once the Brain has bound its key, every honest blob relayed to it is sealed to
   its own ML-KEM key, so it stays secret after X25519 falls (harvest now, decrypt later). *)
QuantumSafe == RelayOk /\ last.m.honest /\ brainBound => last.m.ver = 2 /\ last.m.key = Mine

(* P-KEMPQ-03: the key is bound once ... *)
BindOnce == [][bound # None => bound' = bound]_vars

(* ... only by the Brain, unless Ed25519 fell before the Brain's ML-DSA token key was bound (the
   honest limit: such a Brain may find an attacker's key bound; it then stays classical and hybrid
   senders seal to the attacker — never once its token key or its KEM key came first). *)
OnlyOwnerBinds == bound # None /\ (~quantum \/ pqAtBreak) => boundBy = "brain"

(* P-KEMPQ-02: the Brain goes hybrid only with its own key bound (its answer table is the Lean model). *)
KemOnMeansMine == kemOn => bound = Mine

(* P-KEMPQ-05: a Brain with no KEM key keeps today's behaviour: everything is relayed to it and it
   opens version 1 ... *)
OldBrainsWork ==
    /\ (last # None /\ last.kind = "relay" /\ bound = None => last.ok)
    /\ (last # None /\ last.kind = "open" /\ last.m.ver = 1 /\ ~kemOn => last.ok)

(* P-KEMPQ-01: R opens a hybrid blob only with Mine (Open); P-KEMPQ-02: a hybrid Brain reads every
   honest hybrid blob. An honest version 1 blob relayed before the
   bind and opened after it is refused (the in-flight limit, written in PROPERTIES.md). *)
HonestOpens == last # None /\ last.kind = "open" /\ last.m.honest /\ last.m.ver = 2 /\ kemOn => last.ok

=============================================================================
