----------------------------- MODULE HybridSig -----------------------------
(* D-PQC-03 (2026-12-06), post-quantum plan P2: hybrid signatures.
   grid/src/crypto/suite.ts          verifyProofSet (credentials), verifyHybridNode
   grid/src/civic/crew-inspector.ts  checkInspection (crew and Portal verdicts)

   The threat: a quantum forger can make a valid CLASSICAL signature (Ed25519, ES256) over any
   text, but no valid post-quantum (ML-DSA) one. Verdicts move money.

   Over time: the operator may configure the crew's ML-DSA key once (pqKey; never unset), and
   anyone may submit any verdict to either checker (crew route, Portal route): any text version,
   any inspector line, an honest or forged classical half, no / honest / forged post-quantum half.
   A post-quantum half that verifies is honest by the threat model. The checker's rule is the
   code's: with a post-quantum key, the v2 text of its own inspector with both halves valid;
   without one, the v1 text with the classical half only.

   Proof sets (credentials): every set of up to 3 proofs from a menu (a required suite or a foreign
   one, valid or not, over payload 1 or 2), against every well-formed required set, is checked at
   start-up (ASSUME) against the rule: accepted only with a valid proof of every required suite
   over the same payload.

   LegacyVerdict = TRUE is the classical-only checker (version and post-quantum half ignored);
   LegacySet = TRUE accepts a set when ANY proof is valid (the one-proof rule). Each is an "able to
   fail" run; this configuration checks the code. *)
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS MaxSubmits, LegacyVerdict, LegacySet

Inspectors == {"crew", "portal"}
Verdicts == [version : {1, 2}, as : Inspectors, cls : {"honest", "forged"}, pq : {"none", "honest", "forged"}]

\* Both classical halves verify (honest, or forged by the quantum forger); only an honest
\* post-quantum half verifies.
ClsOk(v) == v.cls \in {"honest", "forged"}
PqOk(v) == v.pq = "honest"

Check(key, checker, v) ==
    IF LegacyVerdict THEN v.as = checker /\ ClsOk(v)
    ELSE IF key THEN v.pq # "none" /\ v.version = 2 /\ v.as = checker /\ ClsOk(v) /\ PqOk(v)
    ELSE v.pq = "none" /\ v.version = 1 /\ v.as = checker /\ ClsOk(v)

VARIABLES pqKey, accepted, n
vars == <<pqKey, accepted, n>>

Init == pqKey = FALSE /\ accepted = {} /\ n = 0

ConfigurePQ == ~pqKey /\ pqKey' = TRUE /\ UNCHANGED <<accepted, n>>

Submit(checker, v) ==
    /\ n < MaxSubmits
    /\ n' = n + 1
    /\ accepted' = IF Check(pqKey, checker, v)
                   THEN accepted \cup {[v |-> v, checker |-> checker, pqKey |-> pqKey]}
                   ELSE accepted
    /\ UNCHANGED pqKey

Next == ConfigurePQ \/ \E c \in Inspectors, v \in Verdicts : Submit(c, v)
Spec == Init /\ [][Next]_vars

TypeOK == pqKey \in BOOLEAN /\ n \in 0..MaxSubmits
          /\ \A r \in accepted : r.v \in Verdicts /\ r.checker \in Inspectors /\ r.pqKey \in BOOLEAN

\* P-HYBRID-01: once the post-quantum key is configured, nothing the quantum forger can make alone
\* is accepted: every accepted verdict carries an honest post-quantum half.
NoQuantumForgery == \A r \in accepted : r.pqKey => r.v.pq = "honest"
\* P-HYBRID-02: the checker's keys pick the rule; a v1 (classical-only) verdict is never accepted
\* once the key is configured, and a post-quantum half is never accepted unchecked before.
NoDowngrade == \A r \in accepted : (r.pqKey => r.v.version = 2) /\ (~r.pqKey => r.v.pq = "none")
\* P-HYBRID-03: a verdict counts only for the inspector named in its signed text.
InspectorBound == \A r \in accepted : r.v.as = r.checker
\* The key, once configured, stays (an action property).
KeyStays == [][pqKey => pqKey']_vars

\* ---- proof sets (credentials) ----
Menu == [suite : {"C", "Q", "X"}, valid : BOOLEAN, payload : {1, 2}]
Reqs == {<<"C">>, <<"Q">>, <<"C", "Q">>, <<"Q", "C">>}
Sets == UNION {[1..k -> Menu] : k \in 0..3}
ReqSet(req) == {req[i] : i \in 1..Len(req)}

\* verifyProofSet: one proof per required suite (length), each naming a required suite not seen
\* before, valid, over the same payload, and every required suite seen.
VerifySet(req, ps) ==
    IF LegacySet THEN \E i \in DOMAIN ps : ps[i].valid /\ ps[i].suite \in ReqSet(req)
    ELSE /\ Len(req) > 0
         /\ DOMAIN ps = 1..Len(req)
         /\ \A i \in DOMAIN ps : ps[i].valid /\ ps[i].suite \in ReqSet(req)
         /\ \A i, j \in DOMAIN ps : i # j => ps[i].suite # ps[j].suite
         /\ \A i, j \in DOMAIN ps : ps[i].payload = ps[j].payload
         /\ \A s \in ReqSet(req) : \E i \in DOMAIN ps : ps[i].suite = s

\* P-HYBRID-01 on proof sets: accepted => a valid proof of every required suite over one payload.
ProofSetSound == \A req \in Reqs, ps \in Sets :
    VerifySet(req, ps) => \E m \in {1, 2} : \A s \in ReqSet(req) :
        \E i \in DOMAIN ps : ps[i].suite = s /\ ps[i].valid /\ ps[i].payload = m
\* ...and the honest set (one valid proof per suite, same payload) is accepted.
ProofSetComplete == \A req \in Reqs, m \in {1, 2} :
    VerifySet(req, [i \in 1..Len(req) |-> [suite |-> req[i], valid |-> TRUE, payload |-> m]])

ASSUME ProofSetSound
ASSUME ProofSetComplete
=============================================================================
