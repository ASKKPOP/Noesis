--------------------------- MODULE CredentialReissue ---------------------------
(* Re-issuing credentials made before D-PQC-03 with the hybrid proof set (D-PQC-11, 2026-12-06):
   P-REISSUE-01, -02, -03.
   grid/src/civic-registry/reissue.ts (decideReissue, reissueCredentials), the stores' replaceProof
   (civic-did-store.ts, business-did-store.ts) and its call at every start (grid/src/main.ts).

   Rows of one registry. Good rows hold a credential whose one classical proof signs exactly the
   stored body; Bad rows hold one whose proof is unreadable or signs another body; Late rows are
   issued while the Grid runs, already with the proof set. A row is in force while it is active and
   not frozen. Two workers (two Grid processes, or one started twice) each start a run: one read of
   every row (singleProofRows) and the pure decision on what was read (decideReissue), then one
   conditional write per chosen row (replaceProof: `$.proof` only, while the row is in force and
   still holds the credential read). A worker may crash anywhere in a run and start again; it may
   also be restarted after a run ends. The environment revokes, freezes, unfreezes and issues at any
   time. Signatures are ideal: "set_orig" is a proof set over the bytes the old proof signed,
   "set_other" one over any other bytes. Whether the Grid signs with a post-quantum suite is Lean's
   and the property tests' (CredentialReissue.lean, reissue.property.test.ts).

   Able to fail (each alone): NoInForceGuard (decision and write ignore status and freeze) breaks
   OutOfForceKept; NoCas (the write does not compare the credential) breaks AtMostOnce; RewriteBody
   (the write rebuilds the body) breaks BodyKept and OnlyProof; ReSign (the new proof signs a
   re-serialisation, not the old bytes) breaks ProofOverOriginal; SkipBadCheck (a body the old proof
   did not sign is re-signed) breaks BadUntouched; SkipAll (the decision chooses nothing) breaks
   RunComplete. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Good, Bad, Late, Workers, MaxCrashes, MaxRestarts,
          NoInForceGuard, NoCas, RewriteBody, ReSign, SkipBadCheck, SkipAll

Rows == Good \cup Bad \cup Late

VARIABLES present,    \* the row exists
          status,     \* "active" or "revoked" (a Business-DID "dissolved" is the same here)
          frozen,     \* a Civic-DID freeze
          body,       \* the credential without its proof: "orig", or "rebuilt" if a write changed it
          proof,      \* "old" (one classical proof), "set_orig", "set_other"
          writes,     \* ghost: re-issue writes to the row
          wroteOut,   \* ghost: a re-issue write landed while the row was not in force
          pc,         \* per worker: "idle" (not started, or crashed), "work", "done"
          todo,       \* per worker: the rows the run chose and has not yet written or lost
          elig,       \* ghost, per worker: the rows eligible when its run read them
          touched,    \* ghost, per worker: the rows the environment changed during its run
          restarts,   \* per worker: starts after a finished run
          crashes,    \* crashes so far, all workers
          incomplete  \* ghost: some run ended leaving a row it read as eligible, and nobody touched, unwritten

vars == <<present, status, frozen, body, proof, writes, wroteOut, pc, todo, elig, touched,
          restarts, crashes, incomplete>>

InForce(r) == present[r] /\ status[r] = "active" /\ ~frozen[r]

\* What the run's read and decision pick (decideReissue on the read row).
Chosen == IF SkipAll THEN {} ELSE
    {r \in Rows : present[r] /\ proof[r] = "old" /\ (NoInForceGuard \/ InForce(r))
                  /\ (SkipBadCheck \/ r \notin Bad)}

\* What should be picked: in force, one classical proof, and that proof signs the stored body.
Eligible == {r \in Rows : present[r] /\ proof[r] = "old" /\ InForce(r) /\ r \notin Bad}

\* replaceProof's WHERE: in force, and the credential is still the one read (proof and body).
Cas(r) == /\ present[r]
          /\ NoInForceGuard \/ InForce(r)
          /\ NoCas \/ (proof[r] = "old" /\ body[r] = "orig")

TypeOK ==
    /\ present \in [Rows -> BOOLEAN] /\ frozen \in [Rows -> BOOLEAN] /\ wroteOut \in [Rows -> BOOLEAN]
    /\ status \in [Rows -> {"active", "revoked"}]
    /\ body \in [Rows -> {"orig", "rebuilt"}]
    /\ proof \in [Rows -> {"old", "set_orig", "set_other"}]
    /\ writes \in [Rows -> Nat]
    /\ pc \in [Workers -> {"idle", "work", "done"}]
    /\ todo \in [Workers -> SUBSET Rows] /\ elig \in [Workers -> SUBSET Rows]
    /\ touched \in [Workers -> SUBSET Rows]
    /\ restarts \in [Workers -> 0..MaxRestarts] /\ crashes \in 0..MaxCrashes
    /\ incomplete \in BOOLEAN

Init ==
    /\ present = [r \in Rows |-> r \notin Late]
    \* Every status and freeze for the rows already there; a late row starts as issuance makes it.
    /\ status \in {f \in [Rows -> {"active", "revoked"}] : \A r \in Late : f[r] = "active"}
    /\ frozen \in {f \in [Rows -> BOOLEAN] : \A r \in Late : ~f[r]}
    /\ body = [r \in Rows |-> "orig"]
    /\ proof = [r \in Rows |-> IF r \in Late THEN "set_orig" ELSE "old"]
    /\ writes = [r \in Rows |-> 0] /\ wroteOut = [r \in Rows |-> FALSE]
    /\ pc = [w \in Workers |-> "idle"]
    /\ todo = [w \in Workers |-> {}] /\ elig = [w \in Workers |-> {}]
    /\ touched = [w \in Workers |-> {}]
    /\ restarts = [w \in Workers |-> 0] /\ crashes = 0 /\ incomplete = FALSE

(* A start (main.ts): read every row and decide. From "idle" (first start, or after a crash) or
   again after a finished run. *)
Start(w) ==
    /\ \/ pc[w] = "idle"
       \/ pc[w] = "done" /\ restarts[w] < MaxRestarts /\ restarts' = [restarts EXCEPT ![w] = @ + 1]
    /\ pc[w] = "idle" => UNCHANGED restarts
    /\ pc' = [pc EXCEPT ![w] = "work"]
    /\ todo' = [todo EXCEPT ![w] = Chosen]
    /\ elig' = [elig EXCEPT ![w] = Eligible]
    /\ touched' = [touched EXCEPT ![w] = {}]
    /\ UNCHANGED <<present, status, frozen, body, proof, writes, wroteOut, crashes, incomplete>>

(* One chosen row: the conditional write of the new proof, or nothing if the row changed. *)
Work(w, r) ==
    /\ pc[w] = "work" /\ r \in todo[w]
    /\ todo' = [todo EXCEPT ![w] = @ \ {r}]
    /\ IF Cas(r)
         THEN /\ proof' = [proof EXCEPT ![r] = IF ReSign THEN "set_other" ELSE "set_orig"]
              /\ body' = IF RewriteBody THEN [body EXCEPT ![r] = "rebuilt"] ELSE body
              /\ writes' = [writes EXCEPT ![r] = @ + 1]
              /\ wroteOut' = [wroteOut EXCEPT ![r] = @ \/ ~InForce(r)]
         ELSE UNCHANGED <<proof, body, writes, wroteOut>>
    /\ UNCHANGED <<present, status, frozen, pc, elig, touched, restarts, crashes, incomplete>>

Finish(w) ==
    /\ pc[w] = "work" /\ todo[w] = {}
    /\ pc' = [pc EXCEPT ![w] = "done"]
    /\ incomplete' = (incomplete \/ \E r \in elig[w] \ touched[w] : proof[r] = "old")
    /\ elig' = [elig EXCEPT ![w] = {}] /\ touched' = [touched EXCEPT ![w] = {}]
    /\ UNCHANGED <<present, status, frozen, body, proof, writes, wroteOut, todo, restarts, crashes>>

Crash(w) ==
    /\ pc[w] = "work" /\ crashes < MaxCrashes
    /\ crashes' = crashes + 1
    /\ pc' = [pc EXCEPT ![w] = "idle"]
    /\ todo' = [todo EXCEPT ![w] = {}] /\ elig' = [elig EXCEPT ![w] = {}]
    /\ touched' = [touched EXCEPT ![w] = {}]
    /\ UNCHANGED <<present, status, frozen, body, proof, writes, wroteOut, restarts, incomplete>>

WorkerStep(w) == Start(w) \/ (\E r \in Rows : Work(w, r)) \/ Finish(w) \/ Crash(w)

\* The environment: every change marks the row for the runs under way.
Touch(r) == touched' = [w \in Workers |-> IF pc[w] = "work" THEN touched[w] \cup {r} ELSE touched[w]]
EnvSame == UNCHANGED <<body, proof, writes, wroteOut, pc, todo, elig, restarts, crashes, incomplete>>

Revoke(r) == /\ present[r] /\ status[r] = "active" /\ status' = [status EXCEPT ![r] = "revoked"]
             /\ Touch(r) /\ UNCHANGED <<present, frozen>> /\ EnvSame
Freeze(r) == /\ present[r] /\ ~frozen[r] /\ frozen' = [frozen EXCEPT ![r] = TRUE]
             /\ Touch(r) /\ UNCHANGED <<present, status>> /\ EnvSame
Unfreeze(r) == /\ present[r] /\ frozen[r] /\ frozen' = [frozen EXCEPT ![r] = FALSE]
               /\ Touch(r) /\ UNCHANGED <<present, status>> /\ EnvSame
\* Issuance now: a new row with the proof set (the issuance routes; never the re-issue).
Issue(r) == /\ r \in Late /\ ~present[r]
            /\ present' = [present EXCEPT ![r] = TRUE]
            /\ status' = [status EXCEPT ![r] = "active"] /\ frozen' = [frozen EXCEPT ![r] = FALSE]
            /\ Touch(r)
            /\ UNCHANGED <<body, proof, writes, wroteOut, pc, todo, elig, restarts, crashes, incomplete>>

Env == \E r \in Rows : Revoke(r) \/ Freeze(r) \/ Unfreeze(r) \/ Issue(r)

Next == (\E w \in Workers : WorkerStep(w)) \/ Env

Spec == /\ Init /\ [][Next]_vars
        /\ \A w \in Workers : /\ WF_vars(Start(w))
                              /\ WF_vars(\E r \in Rows : Work(w, r))
                              /\ WF_vars(Finish(w))

(* P-REISSUE-01: only the proof changes, and the new proof signs the bytes the old one signed. *)
BodyKept == \A r \in Rows : body[r] = "orig"
ProofOverOriginal == \A r \in Rows : proof[r] # "set_other"
BadUntouched == \A r \in Bad : proof[r] = "old" /\ writes[r] = 0
LateUntouched == \A r \in Late : writes[r] = 0
OnlyProof == [][\A w \in Workers : WorkerStep(w) => UNCHANGED <<present, status, frozen, body>>]_vars

(* P-REISSUE-02: a row not in force is never written, also when the change lands mid-run. *)
OutOfForceKept == \A r \in Rows : ~wroteOut[r]

(* P-REISSUE-03: at most once per row, through crashes, restarts and two runs at once; a run
   leaves every row it read as eligible re-issued unless the environment changed that row; and
   every run ends. *)
AtMostOnce == \A r \in Rows : writes[r] <= 1
RunComplete == ~incomplete
EventuallyDone == <>[](\A w \in Workers : pc[w] = "done")
================================================================================
