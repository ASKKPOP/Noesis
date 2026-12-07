------------------------------ MODULE BrainPqKey ------------------------------
(* A Brain's ML-DSA-44 bearer-token key (D-PQC-06, 2026-12-05): P-BRAINPQ-01, -02, -03.
   grid/src/api/brain-bearer-key.ts (brainBearerKeyring, decidePqBind) and the register-pq route.

   One registered Brain. It holds its Ed25519 key and the ML-DSA key Mine; an attacker holds the
   other ML-DSA keys. At any moment Ed25519 may fall (Break: a quantum computer), after which the
   attacker forges any Ed25519 signature. ML-DSA is not broken. A bind names a key k and carries an
   Ed25519 signature (the Brain's, or a forgery) and a signature by some ML-DSA key (or none); a
   token is Ed25519 (the Brain's or forged) or ML-DSA (by some key). Freshness is checked in the
   Lean model and the property tests; here every bind is in its window.

   The Brain's side (enrollment.bind_pq_key, grid.rs bind_pq_key): it signs tokens with Ed25519
   (mode "ed") until its own bind is answered 200, then only with ML-DSA (mode "pq"); a refusal
   stops it (mode "stopped", exit 78). A busy Grid is a stutter here; 404, 401 "did_required" (a Grid before
   D-PQC-06 answers an unknown route with its DID gate) and the answer table are
   the Lean model and the property tests.

   Able to fail: Downgrade = TRUE (the Ed25519 key still opens tokens once a key is bound) breaks
   NoDowngrade and QuantumSafe; Rebind = TRUE (a bound key may be replaced) breaks BindOnce,
   QuantumSafe and BrainAgrees; SkipPq = TRUE (the ML-DSA signature is not checked) breaks Possession; SkipRevoke =
   TRUE breaks RevokedRefused; BrainIgnoresRefusal = TRUE (the Brain switches to ML-DSA whatever the
   answer) breaks BrainAgrees (each alone). *)
EXTENDS Naturals

CONSTANTS Keys, Mine, NoSig, None, Downgrade, Rebind, SkipPq, SkipRevoke, BrainIgnoresRefusal

VARIABLES bound,     \* the bound ML-DSA key, or None            (brain_tokens.pq_public_key_jwk)
          revoked,   \* brain_tokens.revoked
          quantum,   \* Ed25519 has fallen
          boundBy,   \* ghost: "brain" or "attacker" — whose request bound the key; None before
          boundHeld, \* ghost: the binding request was signed by the key it bound
          brainBound,\* ghost: the Brain has bound its key (stays TRUE)
          mode,      \* the Brain: "ed", "pq" (signs tokens with Mine) or "stopped"
          last       \* this step's answer: [kind, suite, brain, ok], None after any other step

vars == <<bound, revoked, quantum, boundBy, boundHeld, brainBound, mode, last>>

TypeOK ==
    /\ bound \in Keys \cup {None}
    /\ revoked \in BOOLEAN /\ quantum \in BOOLEAN /\ boundHeld \in BOOLEAN /\ brainBound \in BOOLEAN
    /\ boundBy \in {"brain", "attacker", None}
    /\ mode \in {"ed", "pq", "stopped"}
    /\ last \in [kind : {"bind", "token"}, suite : {"ed", "pq"}, brain : BOOLEAN, ok : BOOLEAN] \cup {None}

Init ==
    /\ bound = None /\ revoked = FALSE /\ quantum = FALSE
    /\ boundBy = None /\ boundHeld = FALSE /\ brainBound = FALSE /\ mode = "ed" /\ last = None

(* A bind of key k. forged: the Ed25519 signature is the attacker's (valid only once Ed25519 has
   fallen); otherwise it is the Brain's, which signs only a binding of its own key Mine. pqBy: the
   ML-DSA key that signed the text (the attacker holds every key but Mine), or NoSig. *)
Bind(k, forged, pqBy) ==
    /\ forged \/ (k = Mine /\ pqBy = Mine /\ mode # "stopped")   \* what the Brain sends (again at each start)
    /\ ~forged \/ pqBy # Mine                        \* the attacker cannot sign with Mine
    /\ LET edOk == ~forged \/ quantum
           pqOk == SkipPq \/ pqBy = k
           ok   == /\ (SkipRevoke \/ ~revoked) /\ edOk /\ pqOk
                   /\ (bound = None \/ bound = k \/ Rebind)
           new  == ok /\ bound # k
       IN /\ bound' = IF ok THEN k ELSE bound
          /\ boundBy' = IF new THEN (IF forged THEN "attacker" ELSE "brain") ELSE boundBy
          /\ boundHeld' = IF new THEN pqBy = k ELSE boundHeld
          /\ brainBound' = (brainBound \/ (ok /\ ~forged))
          /\ mode' = IF forged THEN mode ELSE IF ok \/ BrainIgnoresRefusal THEN "pq" ELSE "stopped"
          /\ last' = [kind |-> "bind", suite |-> "pq", brain |-> ~forged, ok |-> ok]
    /\ UNCHANGED <<revoked, quantum>>

(* A bearer token. Ed25519: the Brain's, or forged (valid once Ed25519 has fallen). ML-DSA: signed
   by key s. The keyring: the bound ML-DSA key if any, else the Ed25519 key (brainBearerKeyring). *)
TokenEd(forged) ==
    /\ forged \/ mode = "ed"                        \* the Brain signs Ed25519 tokens only in mode "ed"
    /\ LET ok == (SkipRevoke \/ ~revoked) /\ (bound = None \/ Downgrade) /\ (~forged \/ quantum)
       IN /\ last' = [kind |-> "token", suite |-> "ed", brain |-> ~forged, ok |-> ok]
          /\ UNCHANGED <<bound, revoked, quantum, boundBy, boundHeld, brainBound, mode>>

TokenPq(s) ==
    /\ s # Mine \/ mode = "pq"                     \* and ML-DSA ones only in mode "pq"
    /\ LET ok == (SkipRevoke \/ ~revoked) /\ bound # None /\ s = bound
       IN /\ last' = [kind |-> "token", suite |-> "pq", brain |-> s = Mine, ok |-> ok]
          /\ UNCHANGED <<bound, revoked, quantum, boundBy, boundHeld, brainBound, mode>>

Revoke ==
    /\ revoked' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, quantum, boundBy, boundHeld, brainBound, mode>>

Break ==
    /\ quantum' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, revoked, boundBy, boundHeld, brainBound, mode>>

Next ==
    \/ \E k \in Keys, f \in BOOLEAN, p \in Keys \cup {NoSig} : Bind(k, f, p)
    \/ \E f \in BOOLEAN : TokenEd(f)
    \/ \E s \in Keys : TokenPq(s)
    \/ Revoke
    \/ Break

Spec == Init /\ [][Next]_vars

TokenOk == last # None /\ last.kind = "token" /\ last.ok

(* P-BRAINPQ-01: once an ML-DSA key is bound, no Ed25519 token opens anything. *)
NoDowngrade == TokenOk /\ bound # None => last.suite = "pq"

(* P-BRAINPQ-01, the point of it: once the Brain has bound its key, every accepted token is the
   Brain's, whenever Ed25519 falls and whatever is sent afterwards. *)
QuantumSafe == TokenOk /\ brainBound => last.brain

(* Without a quantum break only the Brain binds, and every accepted token is the Brain's. *)
ClassicalSafe == ~quantum => (bound # None => boundBy = "brain") /\ (TokenOk => last.brain)

(* P-BRAINPQ-02: a key is bound only by a request its holder signed ... *)
Possession == bound # None => boundHeld

(* ... and once bound, never replaced. *)
BindOnce == [][bound # None => bound' = bound]_vars

(* P-BRAINPQ-03, the Brain's side: it signs with ML-DSA only once its key is the bound one ... *)
BrainAgrees == mode = "pq" => bound = Mine

(* ... so its tokens work unless it is revoked, or an attacker who broke Ed25519 bound a key before
   the Brain did (the honest limit: the Brain is then locked out and stops, never impersonated). *)
BrainTokensWork == last # None /\ last.kind = "token" /\ last.brain => last.ok \/ revoked \/ boundBy = "attacker"

(* A revoked Brain binds nothing and opens nothing. *)
RevokedRefused == last # None /\ revoked => ~last.ok

=============================================================================
