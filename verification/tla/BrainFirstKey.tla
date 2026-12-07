----------------------------- MODULE BrainFirstKey -----------------------------
(* The first Brain key of a Nous whose Civic-DID names none (D-SEC-13, 2026-12-06): P-FIRSTKEY-01,
   -02, -03. grid/src/api/portal/brain-first-key.ts (decideFirstKeyAllow, the allow-first-key
   route), grid/src/api/routes/brain-token.ts (decideFirstRegistration, the register route),
   brain-token-store.ts (allowFirstKey, insertFirstKey, bindPqKey, bindKemKey), brain-bearer-key.ts
   (brainBearerKeyring, decidePqBind), brain-kem-key.ts (decideKemBind, the register-kem route).

   One Nous, its Civic-DID active and naming no Brain key; its DID is public, so anyone may call
   the register route for it. The owner holds the Ed25519 keys OwnEd and the ML-DSA keys OwnPq (two
   Brains, say); the attacker holds AttEd and AttPq. At any moment Ed25519 may fall (Break), after
   which the attacker forges any Ed25519 signature; ML-DSA is not broken. A tier-5 Portal
   administrator allows a first key (Allow) from a key code the owner gave them: the administrator
   is honest and names only the owner's keys (the trust this design rests on; AdminNamesAny drops
   it); a code may carry an ML-DSA thumbprint or not (a key-only code of an older Brain). The first
   registration takes only the allowed key, pins the code's thumbprint and uses the allowance up; a
   pinned row opens no token, binds only its pin, and takes no ML-KEM key (register-kem, D-PQC-09)
   before its pin is bound. The owner sends only its own ML-KEM keys OwnKem; the attacker AttKem.

   Able to fail: OpenFirst = TRUE (the first registration takes any key, as before D-SEC-13) breaks
   OnlyAllowedKey and ClassicalSafe; AnyKey = TRUE (an allowance lets any key register) breaks
   OnlyAllowedKey and FirstTakesAllowance; AdminNamesAny = TRUE breaks OnlyAllowedKey; NoPin = TRUE
   (the first row is not pinned) breaks PinSafe and FirstTakesAllowance; IgnorePin = TRUE (a bind
   ignores the pin) breaks PinSafe; EdOpensPinned = TRUE (a pinned row still opens Ed25519 tokens)
   breaks PinSafe; KeepAllowance = TRUE (the allowance is not used up) breaks AllowanceGone and
   FirstTakesAllowance; KemIgnoresPin = TRUE (register-kem ignores a waiting pin) breaks PinSafe
   (each alone). *)
EXTENDS Naturals

CONSTANTS OwnEd, OwnPq, AttEd, AttPq, OwnKem, AttKem, None,
          OpenFirst, AnyKey, AdminNamesAny, NoPin, IgnorePin, EdOpensPinned, KeepAllowance, KemIgnoresPin

Ed == OwnEd \cup AttEd
Pq == OwnPq \cup AttPq
Kem == OwnKem \cup AttKem
Codes == [x : Ed, kid : Pq \cup {None}]

VARIABLES allowance, \* the first key allowed, or None                  (brain_first_key_allowances)
          rowEd,     \* the token row's Ed25519 key, or None (no row)    (brain_tokens.public_key_jwk)
          bound,     \* the bound ML-DSA key, or None                    (pq_public_key_jwk)
          pin,       \* the pinned thumbprint, or None                   (pq_rebind_kid, no key bound)
          kem,       \* the bound ML-KEM key, or None                   (kem_public_key_jwk)
          revoked,   \* brain_tokens.revoked
          quantum,   \* Ed25519 has fallen
          pinned,    \* ghost: the first key was allowed with a code carrying a thumbprint
          last       \* this step's answer: [suite, owner, ok], None after any other step

vars == <<allowance, rowEd, bound, pin, kem, revoked, quantum, pinned, last>>

TypeOK ==
    /\ allowance \in Codes \cup {None}
    /\ rowEd \in Ed \cup {None} /\ bound \in Pq \cup {None} /\ pin \in Pq \cup {None}
    /\ kem \in Kem \cup {None}
    /\ revoked \in BOOLEAN /\ quantum \in BOOLEAN /\ pinned \in BOOLEAN
    /\ last \in [suite : {"ed", "pq"}, owner : BOOLEAN, ok : BOOLEAN] \cup {None}

Init ==
    /\ allowance = None /\ rowEd = None /\ bound = None /\ pin = None /\ kem = None
    /\ revoked = FALSE /\ quantum = FALSE /\ pinned = FALSE /\ last = None

(* P-FIRSTKEY-01: the administrator allows code c while the Nous has no Brain token. *)
Allow(c) ==
    /\ (c.x \in OwnEd /\ c.kid \in OwnPq \cup {None}) \/ AdminNamesAny
    /\ rowEd = None
    /\ allowance' = c /\ last' = None
    /\ UNCHANGED <<rowEd, bound, pin, kem, revoked, quantum, pinned>>

(* P-FIRSTKEY-02: a registration with Ed25519 key x, signed by its holder (the owner for OwnEd, the
   attacker for AttEd) or forged by the attacker once Ed25519 has fallen. A row that exists takes
   nothing new (D-SEC-05); the first row takes only the allowed key. *)
Register(x, byOwner) ==
    /\ IF byOwner THEN x \in OwnEd ELSE (x \in AttEd \/ quantum)
    /\ rowEd = None
    /\ \/ OpenFirst
       \/ allowance # None /\ (allowance.x = x \/ AnyKey)
    /\ rowEd' = x /\ bound' = None /\ kem' = None
    /\ pin' = IF NoPin \/ OpenFirst \/ allowance = None THEN None ELSE allowance.kid
    /\ pinned' = (~OpenFirst /\ allowance # None /\ allowance.kid # None)
    /\ allowance' = IF KeepAllowance THEN allowance ELSE None
    /\ last' = None
    /\ UNCHANGED <<revoked, quantum>>

(* register-pq: key k, its ML-DSA half signed by k's holder (the owner for OwnPq, the attacker for
   AttPq), its Ed25519 half by the row's key's holder or forged once Ed25519 has fallen. *)
Bind(k, byOwner) ==
    /\ IF byOwner THEN k \in OwnPq ELSE k \in AttPq
    /\ LET edOk == IF byOwner THEN rowEd \in OwnEd ELSE (rowEd \in AttEd \/ quantum)
           ok   == rowEd # None /\ ~revoked /\ edOk /\ bound = None /\ (pin = None \/ pin = k \/ IgnorePin)
       IN /\ bound' = IF ok THEN k ELSE bound
          /\ pin' = IF ok THEN None ELSE pin
          /\ last' = None
    /\ UNCHANGED <<allowance, rowEd, kem, revoked, quantum, pinned>>

(* Bearer tokens. Ed25519: signed with the row's key by its holder, or forged once Ed25519 has fallen.
   ML-DSA: signed by s's holder. Keyring: the bound key if any, none while a pin waits, else Ed25519. *)
TokenEd(byOwner) ==
    /\ LET valid == IF byOwner THEN rowEd \in OwnEd ELSE (rowEd \in AttEd \/ quantum)
           ok    == rowEd # None /\ ~revoked /\ bound = None /\ (pin = None \/ EdOpensPinned) /\ valid
       IN last' = [suite |-> "ed", owner |-> byOwner, ok |-> ok]
    /\ UNCHANGED <<allowance, rowEd, bound, pin, kem, revoked, quantum, pinned>>

TokenPq(s) ==
    /\ LET ok == rowEd # None /\ ~revoked /\ bound = s
       IN last' = [suite |-> "pq", owner |-> s \in OwnPq, ok |-> ok]
    /\ UNCHANGED <<allowance, rowEd, bound, pin, kem, revoked, quantum, pinned>>

(* register-kem (D-PQC-09): ML-KEM key m (the owner sends its own, the attacker its own). The
   Ed25519 signature by the row's key's holder or forged once Ed25519 has fallen; the ML-DSA one by
   the bound key's holder, once a key is bound; no key while a pin waits (D-SEC-13); bound once. *)
BindKem(m, byOwner) ==
    /\ IF byOwner THEN m \in OwnKem ELSE m \in AttKem
    /\ LET edOk == IF byOwner THEN rowEd \in OwnEd ELSE (rowEd \in AttEd \/ quantum)
           pqOk == bound = None \/ (IF byOwner THEN bound \in OwnPq ELSE bound \in AttPq)
           ok   == rowEd # None /\ ~revoked /\ edOk /\ pqOk /\ kem = None
                   /\ (bound # None \/ pin = None \/ KemIgnoresPin)
       IN /\ kem' = IF ok THEN m ELSE kem
          /\ last' = None
    /\ UNCHANGED <<allowance, rowEd, bound, pin, revoked, quantum, pinned>>

Revoke ==
    /\ rowEd # None
    /\ revoked' = TRUE /\ last' = None
    /\ UNCHANGED <<allowance, rowEd, bound, pin, kem, quantum, pinned>>

Break ==
    /\ quantum' = TRUE /\ last' = None
    /\ UNCHANGED <<allowance, rowEd, bound, pin, kem, revoked, pinned>>

Next ==
    \/ \E c \in Codes : Allow(c)
    \/ \E x \in Ed, o \in BOOLEAN : Register(x, o)
    \/ \E k \in Pq, o \in BOOLEAN : Bind(k, o)
    \/ \E o \in BOOLEAN : TokenEd(o)
    \/ \E s \in Pq : TokenPq(s)
    \/ \E m \in Kem, o \in BOOLEAN : BindKem(m, o)
    \/ Revoke
    \/ Break

Spec == Init /\ [][Next]_vars

TokenOk == last # None /\ last.ok

(* P-FIRSTKEY-02: the row's key is the owner's (one the administrator allowed), whoever came first. *)
OnlyAllowedKey == rowEd # None => rowEd \in OwnEd

(* Without a quantum break, only the owner's ML-DSA and ML-KEM keys are bound and only its tokens open. *)
ClassicalSafe == ~quantum => (bound # None => bound \in OwnPq) /\ (kem # None => kem \in OwnKem) /\ (TokenOk => last.owner)

(* P-FIRSTKEY-03: a row created with a pin binds only the owner's ML-DSA and ML-KEM keys, and every
   token it accepts is the owner's, whenever Ed25519 falls. *)
PinSafe == pinned => (bound # None => bound \in OwnPq) /\ (kem # None => kem \in OwnKem) /\ (TokenOk => last.owner)

(* P-BRAINPQ-01, unchanged: once a key is bound, no Ed25519 token opens anything. *)
NoDowngrade == TokenOk /\ bound # None => last.suite = "pq"

(* P-FIRSTKEY-02: once a row exists no allowance stands (it was used up, and none is taken after). *)
AllowanceGone == rowEd # None => allowance = None

(* A revoked Brain opens nothing. *)
RevokedRefused == TokenOk => ~revoked

(* P-FIRSTKEY-02: the first row takes exactly the allowed key, its pin, and uses the allowance up. *)
FirstTakesAllowance ==
    [][rowEd = None /\ rowEd' # None =>
        allowance # None /\ rowEd' = allowance.x /\ pin' = allowance.kid /\ allowance' = None]_vars

=============================================================================
