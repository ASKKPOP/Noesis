----------------------------- MODULE BrainPqRebind -----------------------------
(* Recovery for a Brain that lost its ML-DSA-44 token key (D-PQC-08, 2026-12-06): P-PQREBIND-01,
   -02, -03, with every guarantee of BrainPqKey (D-PQC-06) checked again around it.
   grid/src/api/portal/brain-pq-rebind.ts (decidePqRebindAllow, the allow-pq-rebind route),
   grid/src/api/brain-bearer-key.ts (decidePqBind, brainBearerKeyring), brain-token-store.ts
   (bindPqKey, allowPqRebind).

   One registered Brain. It makes its ML-DSA keys one after another (BrainKeys, in order): Lose
   destroys the current key (the file is gone; nobody holds it) and the Brain makes the next. The
   attacker holds AttKeys. At any moment Ed25519 may fall (Break), after which the attacker forges
   any Ed25519 signature; ML-DSA is not broken. A tier-5 Portal administrator may allow one key to
   replace the bound one (Allow): the administrator is honest and names only a key code the owner
   gave them, so one of the Brain's keys (the trust this design rests on; AdminNamesAny drops it).
   A bind replaces a bound key only if the allowance names that very key, and uses the allowance up.

   Able to fail: AnyKey = TRUE (a pending allowance lets any key in) breaks QuantumSafe and
   OnlyAllowedReplaces; AdminNamesAny = TRUE (the administrator may name an attacker's key) breaks
   QuantumSafe; KeepAllowance = TRUE (the allowance is not used up) breaks AllowanceUsedUp and AllowOnlyBound;
   Downgrade = TRUE (the Ed25519 key still opens tokens once a key is bound) breaks NoDowngrade
   and QuantumSafe; AllowUnbound = TRUE (an allowance on a Brain with no key bound, which a bind
   then ignores) breaks AllowOnlyBound (each alone). *)
EXTENDS Naturals, Sequences

CONSTANTS M1, M2, M3, AttKeys, NoSig, None, AnyKey, AdminNamesAny, KeepAllowance, Downgrade, AllowUnbound

BrainKeys == <<M1, M2, M3>>   \* the Brain's keys, in the order it makes them

Keys == {BrainKeys[i] : i \in 1..Len(BrainKeys)} \cup AttKeys
Mine == {BrainKeys[i] : i \in 1..Len(BrainKeys)}

VARIABLES bound,     \* the bound ML-DSA key, or None                  (pq_public_key_jwk)
          rebind,    \* the key the administrator allowed, or None     (pq_rebind_kid)
          revoked,   \* brain_tokens.revoked
          quantum,   \* Ed25519 has fallen
          cur,       \* the index of the Brain's current ML-DSA key (the earlier ones are lost)
          boundHeld, \* ghost: the request that bound the key was signed by that key
          brainBound,\* ghost: the Brain has bound one of its keys (stays TRUE)
          last       \* this step's answer: [kind, suite, brain, ok], None after any other step

vars == <<bound, rebind, revoked, quantum, cur, boundHeld, brainBound, last>>

Cur == BrainKeys[cur]

TypeOK ==
    /\ bound \in Keys \cup {None} /\ rebind \in Keys \cup {None}
    /\ revoked \in BOOLEAN /\ quantum \in BOOLEAN /\ boundHeld \in BOOLEAN /\ brainBound \in BOOLEAN
    /\ cur \in 1..Len(BrainKeys)
    /\ last \in [kind : {"bind", "allow", "token"}, suite : {"ed", "pq", "none"}, brain : BOOLEAN, ok : BOOLEAN] \cup {None}

Init ==
    /\ bound = None /\ rebind = None /\ revoked = FALSE /\ quantum = FALSE /\ cur = 1
    /\ boundHeld = FALSE /\ brainBound = FALSE /\ last = None

(* A bind of key k. forged: the Ed25519 signature is the attacker's (valid only once Ed25519 has
   fallen); otherwise it is the Brain's, which binds only its current key. pqBy: the ML-DSA key that
   signed the text (the Brain signs only with its current key, the attacker only with AttKeys). *)
Bind(k, forged, pqBy) ==
    /\ IF forged THEN pqBy \in AttKeys \cup {NoSig} ELSE (k = Cur /\ pqBy = Cur)
    /\ LET edOk == ~forged \/ quantum
           pqOk == pqBy = k
           repl == bound # None /\ bound # k /\ rebind # None /\ (rebind = k \/ AnyKey)
           ok   == ~revoked /\ edOk /\ pqOk /\ (bound = None \/ bound = k \/ repl)
           new  == ok /\ bound # k
       IN /\ bound' = IF ok THEN k ELSE bound
          /\ rebind' = IF new /\ ~KeepAllowance THEN None ELSE rebind
          /\ boundHeld' = IF new THEN pqBy = k ELSE boundHeld
          /\ brainBound' = (brainBound \/ (ok /\ ~forged))
          /\ last' = [kind |-> "bind", suite |-> "pq", brain |-> ~forged, ok |-> ok]
    /\ UNCHANGED <<revoked, quantum, cur>>

(* The administrator allows key k (P-PQREBIND-01): a live Brain with a key bound, another key. *)
Allow(k) ==
    /\ k \in Mine \/ (AdminNamesAny /\ k \in AttKeys)
    /\ LET ok == ~revoked /\ (bound # None \/ AllowUnbound) /\ k # bound
       IN /\ rebind' = IF ok THEN k ELSE rebind
          /\ last' = [kind |-> "allow", suite |-> "none", brain |-> TRUE, ok |-> ok]
    /\ UNCHANGED <<bound, revoked, quantum, cur, boundHeld, brainBound>>

(* The Brain loses its current key and makes the next one. *)
Lose ==
    /\ cur < Len(BrainKeys)
    /\ cur' = cur + 1 /\ last' = None
    /\ UNCHANGED <<bound, rebind, revoked, quantum, boundHeld, brainBound>>

(* Bearer tokens. Ed25519: the Brain's, or forged (valid once Ed25519 has fallen). ML-DSA: signed by
   the Brain's current key or an attacker's key (lost keys sign nothing). Keyring: the bound key if
   any, else the Ed25519 key (brainBearerKeyring). *)
TokenEd(forged) ==
    /\ LET ok == ~revoked /\ (bound = None \/ Downgrade) /\ (~forged \/ quantum)
       IN /\ last' = [kind |-> "token", suite |-> "ed", brain |-> ~forged, ok |-> ok]
          /\ UNCHANGED <<bound, rebind, revoked, quantum, cur, boundHeld, brainBound>>

TokenPq(s) ==
    /\ s = Cur \/ s \in AttKeys
    /\ LET ok == ~revoked /\ bound # None /\ s = bound
       IN /\ last' = [kind |-> "token", suite |-> "pq", brain |-> s \in Mine, ok |-> ok]
          /\ UNCHANGED <<bound, rebind, revoked, quantum, cur, boundHeld, brainBound>>

Revoke ==
    /\ revoked' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, rebind, quantum, cur, boundHeld, brainBound>>

Break ==
    /\ quantum' = TRUE /\ last' = None
    /\ UNCHANGED <<bound, rebind, revoked, cur, boundHeld, brainBound>>

Next ==
    \/ \E k \in Keys, f \in BOOLEAN, p \in Keys \cup {NoSig} : Bind(k, f, p)
    \/ \E k \in Keys : Allow(k)
    \/ Lose
    \/ \E f \in BOOLEAN : TokenEd(f)
    \/ \E s \in Keys : TokenPq(s)
    \/ Revoke
    \/ Break

Spec == Init /\ [][Next]_vars

TokenOk == last # None /\ last.kind = "token" /\ last.ok

(* P-BRAINPQ-01, unchanged by any rebind: once a key is bound, no Ed25519 token opens anything. *)
NoDowngrade == TokenOk /\ bound # None => last.suite = "pq"

(* P-PQREBIND-03: once the Brain has bound one of its keys, every accepted token is the Brain's,
   through every loss, allowance and rebind, whenever Ed25519 falls. *)
QuantumSafe == TokenOk /\ brainBound => last.brain

(* Without a quantum break only the Brain's keys are bound and only its tokens open. *)
ClassicalSafe == ~quantum => (bound # None => bound \in Mine) /\ (TokenOk => last.brain)

(* P-BRAINPQ-02: a key is bound only by a request its holder signed. *)
Possession == bound # None => boundHeld

(* P-PQREBIND-02: a bound key is replaced only by the key the allowance names ... *)
OnlyAllowedReplaces == [][bound # None /\ bound' # bound => bound' = rebind]_vars

(* ... and that allowance is used up by the replacement. *)
AllowanceUsedUp == [][bound # None /\ bound' # bound => rebind' = None]_vars

(* P-PQREBIND-01: an allowance stands only on a Brain with a key bound, and never names the bound key. *)
AllowOnlyBound == rebind # None => bound # None /\ rebind # bound

(* A revoked Brain binds nothing, is allowed nothing and opens nothing. *)
RevokedRefused == last # None /\ revoked => ~last.ok

=============================================================================
