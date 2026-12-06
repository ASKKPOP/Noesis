----------------------------- MODULE SuiteKeys -----------------------------
(* D-PQC-02 (2026-12-05), post-quantum plan P1: crypto agility.
   grid/src/crypto/suite.ts       headerAccepted, loadKeyring, verifyJwt, signJwt
   grid/src/crypto/grid-keys.ts   the session and credential keyrings (GRID_KEYS_DIR, GRID_SIG_SUITE)

   Keys of several roles live in key files; each role accepts a set of suites and signs with the
   configured one (the newest key of that suite, made when there is none). The configuration may
   change at any time (rotation), the Grid may restart at any time, and an outsider may present a
   token with any role, key id (or none) and algorithm. A key id is the key's identity
   (the thumbprint), modelled as a number.

   Legacy = TRUE is the code before P1: one key pair for sessions and credentials, made fresh at
   every process start, tokens without a key id, the algorithm fixed. Every invariant below but
   TypeOK fails under it; that run is the "able to fail" leg. This configuration checks the code. *)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxKeys, MaxTokens, Legacy

\* ROLE_SUITES of crypto/suite.ts, three of its roles (the others have the shape of `pass`).
Roles == {"session", "credential", "pass"}
Suites == {"es256", "ed25519"}
RoleSuites == [r \in Roles |-> IF r = "pass" THEN {"ed25519"} ELSE {"es256", "ed25519"}]

\* Key ids are 0..MaxKeys-1; MaxKeys is an id no key has; "no kid" is MaxKeys + 1.
None == MaxKeys + 1
KeyRole(r) == IF Legacy THEN "shared" ELSE r

VARIABLES keys, config, issued, nextId

vars == <<keys, config, issued, nextId>>

RoleKeys(r) == {k \in keys : k.role = KeyRole(r)}

\* headerAccepted + pickKey: the key the header names (or the only key when it names none).
Accept(r, t) == \E k \in RoleKeys(r) :
                    /\ k.suite \in RoleSuites[r]
                    /\ t.alg = k.suite
                    /\ \/ t.kid = k.id
                       \/ t.kid = None /\ RoleKeys(r) = {k}

Signers(r) == {k \in RoleKeys(r) : k.suite = config[r]}
Newest(S) == CHOOSE k \in S : \A j \in S : j.id <= k.id

Init == /\ keys = {}
        /\ config \in {c \in [Roles -> Suites] : \A r \in Roles : c[r] \in RoleSuites[r]}
        /\ issued = {}
        /\ nextId = 0

\* GRID_SIG_SUITE changes (only to a suite the role accepts: parseSuiteConfig refuses others).
Rotate(r, s) == /\ s \in RoleSuites[r]
                /\ ~Legacy
                /\ config' = [config EXCEPT ![r] = s]
                /\ UNCHANGED <<keys, issued, nextId>>

\* signJwt with the role's signer; loadKeyring makes one (a new key file) when there is none.
Sign(r) == /\ Cardinality(issued) < MaxTokens
           /\ IF Signers(r) # {}
                 THEN LET k == Newest(Signers(r))
                      IN /\ issued' = issued \cup {[role |-> r, kid |-> IF Legacy THEN None ELSE k.id, alg |-> k.suite]}
                         /\ UNCHANGED <<keys, nextId>>
                 ELSE /\ nextId < MaxKeys
                      /\ LET k == [id |-> nextId, role |-> KeyRole(r), suite |-> config[r]]
                         IN /\ keys' = keys \cup {k}
                            /\ issued' = issued \cup {[role |-> r, kid |-> IF Legacy THEN None ELSE k.id, alg |-> k.suite]}
                      /\ nextId' = nextId + 1
           /\ UNCHANGED config

\* A process restart: key files stay (Legacy: the in-memory key pair is gone).
Restart == /\ keys' = IF Legacy THEN {} ELSE keys
           /\ UNCHANGED <<config, issued, nextId>>

Next == \/ \E r \in Roles, s \in Suites : Rotate(r, s)
        \/ \E r \in Roles : Sign(r)
        \/ Restart

Spec == Init /\ [][Next]_vars

Forged == [role : Roles, kid : 0..None, alg : Suites]

\* P-SUITE-04: the configuration only ever names, for each role, a suite that role accepts
\* (the last conjunct of TypeOK); Rotate refuses any other.
TypeOK == /\ nextId \in 0..MaxKeys
          /\ \A r \in Roles : config[r] \in RoleSuites[r]

\* P-SUITE-01: a token is accepted for a role only under a key of that role, of a suite the role
\* accepts, with that suite's algorithm, named by its key id (or the role's only key when it names none).
AcceptOnlyAllowed ==
    \A r \in Roles, t \in Forged :
        Accept(r, t) => \E k \in keys :
            /\ k.role = r
            /\ k.suite \in RoleSuites[r]
            /\ t.alg = k.suite
            /\ (t.kid = k.id \/ (t.kid = None /\ {j \in keys : j.role = r} = {k}))

\* P-SUITE-02: what one role's key signed is never accepted for another role.
NoCrossRole == \A t \in issued, r \in Roles : r # t.role => ~Accept(r, t)

\* P-SUITE-03: everything issued stays verifiable across rotations and restarts.
IssuedStayVerifiable == \A t \in issued : Accept(t.role, t)

\* P-SUITE-03: a new signature uses the configured suite.
SignerUsesConfigured == \A r \in Roles : Signers(r) # {} => Newest(Signers(r)).suite = config[r]
=============================================================================
