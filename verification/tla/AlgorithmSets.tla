--------------------------- MODULE AlgorithmSets ---------------------------
(* D-PQC-10 (2026-12-06), post-quantum plan P4, the ecosystem watch.
   grid/src/crypto/ecosystem.ts   ECOSYSTEM_ALGS, checkEcosystemSet, ecosystemAccepts
   grid/src/crypto/suite.ts       verifyEcosystemJwt (Google's ID token; google-signin.ts)
   grid/src/crypto/ethereum.ts    recoverEthereumSigner, verifySiwe (account link, SIWE)
   dashboard/src/lib/ecosystem-algorithms.ts + auth.ts   the same rule for Auth.js (P-ALGSET-04)

   An ecosystem (Google here; Apple and Ethereum have the same shape) signs tokens with the
   algorithm it chooses and publishes keys for them. Over time it may move to a post-quantum
   algorithm (publish an ML-DSA key, sign with it) and later retire the old key. An attacker may
   present any token: one with no signature ("none"), one "signed" with HMAC using the public key
   as the secret (alg confusion), one naming an algorithm nobody knows; it cannot sign under the
   ecosystem's private keys. The verifier accepts a token when its algorithm is in its set and the
   signature checks under a published key of that algorithm.

   Algorithms are abstracted: "MLDSA" stands for ML-DSA-44/65/87 (all in the set alike), "ES256"
   for a known asymmetric algorithm outside the set, "X" for an unknown name.

   Mode = "code" is the code. The "able to fail" runs: Mode = "any" (the verifier lets the token
   pick its algorithm, as jose does with no `algorithms` option) breaks AcceptOnlyAllowed and
   NoForgery; Mode = "pinned" (one algorithm, RS256) breaks SetWellFormed and NoOutage. *)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxTokens, Mode

Algs == {"RS256", "MLDSA", "ES256", "HS256", "none", "X"}
Forbidden == {"HS256", "none"}
Known == {"RS256", "MLDSA", "ES256"}            \* asymmetric algorithms the family knows
Today == "RS256"
PqMove == "MLDSA"
CodeSet == {"RS256", "MLDSA"}                    \* ECOSYSTEM_ALGS['google-id-token'], abstracted

\* The verifier's set (P-ALGSET-02): the configured list, or in "pinned" a single algorithm.
Configured == IF Mode = "pinned" THEN {Today} ELSE CodeSet

\* ecosystemAccepts + the library's `algorithms` option: the set the token is checked against.
\* "any" models a verifier that takes the token's own `alg`.
AcceptSet(alg) == IF Mode = "any" THEN {alg} ELSE Configured
Allowed(alg) == alg \in AcceptSet(alg) /\ (Mode = "any" \/ alg \notin Forbidden)

Tokens == [alg : Algs, by : {"eco", "attacker"}]

VARIABLES ecoAlg, published, presented, accepted, n

vars == <<ecoAlg, published, presented, accepted, n>>

\* The signature checks: an honest token under a published key of its algorithm; an attacker's
\* token only where no private key is needed (none, HMAC with the public key, an unknown scheme).
SigValid(t) == \/ t.by = "eco" /\ t.alg \in published
               \/ t.by = "attacker" /\ t.alg \in Forbidden \cup {"X"}

Verify(t) == Allowed(t.alg) /\ SigValid(t)

TypeOK == /\ ecoAlg \in Known
          /\ published \subseteq Known
          /\ presented \subseteq Tokens
          /\ accepted \subseteq presented
          /\ n \in 0..MaxTokens

Init == /\ ecoAlg = Today
        /\ published = {Today}
        /\ presented = {}
        /\ accepted = {}
        /\ n = 0

\* The ecosystem signs a token with its current algorithm (googleTokenVerifier gets it).
PresentHonest == /\ n < MaxTokens
                 /\ LET t == [alg |-> ecoAlg, by |-> "eco"]
                    IN /\ presented' = presented \cup {t}
                       /\ accepted' = IF Verify(t) THEN accepted \cup {t} ELSE accepted
                 /\ n' = n + 1
                 /\ UNCHANGED <<ecoAlg, published>>

\* An attacker presents any token it can make.
PresentForged(a) == /\ n < MaxTokens
                    /\ LET t == [alg |-> a, by |-> "attacker"]
                       IN /\ presented' = presented \cup {t}
                          /\ accepted' = IF Verify(t) THEN accepted \cup {t} ELSE accepted
                    /\ n' = n + 1
                    /\ UNCHANGED <<ecoAlg, published>>

\* The ecosystem moves to post-quantum: publishes the key, then signs with it.
Adopt == /\ ecoAlg = Today
         /\ published' = published \cup {PqMove}
         /\ ecoAlg' = PqMove
         /\ UNCHANGED <<presented, accepted, n>>

\* The ecosystem retires its classical key after the move.
Retire == /\ ecoAlg = PqMove
          /\ Today \in published
          /\ published' = published \ {Today}
          /\ UNCHANGED <<ecoAlg, presented, accepted, n>>

Next == \/ PresentHonest
        \/ \E a \in Algs : PresentForged(a)
        \/ Adopt
        \/ Retire

Spec == Init /\ [][Next]_vars

\* P-ALGSET-01 / P-ALGSET-04: only an algorithm of the set, never none / HMAC, is accepted.
AcceptOnlyAllowed == \A t \in accepted : t.alg \in CodeSet /\ t.alg \notin Forbidden

\* P-ALGSET-01: nothing the attacker made is accepted (no alg confusion, no unsigned token).
NoForgery == \A t \in accepted : t.by = "eco"

\* P-ALGSET-02: the set is bounded, never one, never none / HMAC, only known algorithms.
SetWellFormed == /\ Cardinality(Configured) >= 2
                 /\ Configured \subseteq Known
                 /\ Configured \cap Forbidden = {}

\* P-ALGSET-03: every honest token presented is accepted, before and after the ecosystem's move
\* (today's algorithm kept; the post-quantum one already in the set: no outage, no code change).
NoOutage == \A t \in presented : t.by = "eco" => t \in accepted

ASSUME Today \in CodeSet /\ PqMove \in CodeSet
=============================================================================
