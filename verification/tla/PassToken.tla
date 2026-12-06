------------------------------ MODULE PassToken ------------------------------
(* Visitor passes as opaque ids (D-PQC-05, 2026-12-06): P-PASS-01, P-PASS-02, P-PASS-03.
   grid/src/immigration/pass.ts: issuePass, verifyPass, revokePass.

   A token is a pair (pass id, secret); the row for the id keeps the hash of the token (modelled as
   the secret itself: SHA-256 collision and preimage resistance are assumed). Anyone may present any
   pair at any time. `handed` is a ghost: the secret the Grid really handed out for each id. Pass p1
   starts as a pass issued before D-PQC-05: a row with no hash.

   Able to fail: SkipHash = TRUE (the id alone opens the pass), SkipRevoke = TRUE and SkipExpiry =
   TRUE each break PassSound; WrongDid = TRUE (a DID other than the
   row's) breaks NamesRow. *)
EXTENDS Naturals

CONSTANTS Pids, Secrets, Dids, MaxTime, Ttl, SkipHash, SkipRevoke, SkipExpiry, WrongDid,
          None, NoHash, Refused, Legacy   \* model values; Legacy is the pre-D-PQC-05 pass id

VARIABLES row,     \* pid -> [h, did, exp, revoked] or None   (immigration_passes)
          handed,  \* ghost: pid -> the secret handed out, or None
          used,    \* secrets already handed out (32 random bytes never repeat)
          out,     \* ghost: pass ids revoked (what was asked, whatever the row says)
          now,
          last     \* the read made in this step: [p, s, r] (r a DID or Refused), None after any other step

vars == <<row, handed, used, out, now, last>>

Row == [h : Secrets \cup {NoHash}, did : Dids, exp : 0..(MaxTime + Ttl), revoked : BOOLEAN]

TypeOK ==
    /\ row \in [Pids -> Row \cup {None}]
    /\ handed \in [Pids -> Secrets \cup {None}]
    /\ used \subseteq Secrets
    /\ out \subseteq Pids
    /\ now \in 0..MaxTime
    /\ last \in [p : Pids, s : Secrets, r : Dids \cup {Refused}] \cup {None}

Init ==
    /\ row = [p \in Pids |-> IF p = Legacy
                             THEN [h |-> NoHash, did |-> CHOOSE d \in Dids : TRUE, exp |-> Ttl, revoked |-> FALSE]
                             ELSE None]
    /\ handed = [p \in Pids |-> None]
    /\ used = {}
    /\ out = {}
    /\ now = 0
    /\ last = None

Issue(p, s, d) ==
    /\ row[p] = None /\ s \notin used
    /\ row' = [row EXCEPT ![p] = [h |-> s, did |-> d, exp |-> now + Ttl, revoked |-> FALSE]]
    /\ handed' = [handed EXCEPT ![p] = s]
    /\ used' = used \cup {s}
    /\ last' = None
    /\ UNCHANGED <<out, now>>

Revoke(p) ==
    /\ row[p] # None
    /\ row' = IF SkipRevoke THEN row ELSE [row EXCEPT ![p].revoked = TRUE]
    /\ out' = out \cup {p}
    /\ last' = None
    /\ UNCHANGED <<handed, used, now>>

Verify(p, s) ==
    LET r == row[p]
        ok == /\ r # None
              /\ (SkipHash \/ r.h = s)
              /\ ~r.revoked
              /\ (SkipExpiry \/ now < r.exp)
        did == IF WrongDid THEN CHOOSE d \in Dids : d # r.did ELSE r.did
    IN /\ last' = [p |-> p, s |-> s, r |-> IF ok THEN did ELSE Refused]
       /\ UNCHANGED <<row, handed, used, out, now>>

Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ last' = None
    /\ UNCHANGED <<row, handed, used, out>>

Next ==
    \/ \E p \in Pids, s \in Secrets, d \in Dids : Issue(p, s, d)
    \/ \E p \in Pids : Revoke(p)
    \/ \E p \in Pids, s \in Secrets : Verify(p, s)
    \/ Tick

Spec == Init /\ [][Next]_vars

Accepted == last # None /\ last.r # Refused

(* P-PASS-01: only the exact token the Grid handed out for that id opens it, while the pass is live
   (so the pre-D-PQC-05 pass, whose token was never handed out under this scheme, never opens). *)
PassSound ==
    Accepted =>
        /\ handed[last.p] = last.s
        /\ last.p \notin out
        /\ now < row[last.p].exp

(* P-PASS-02: an accepted pass names its row's DID. *)
NamesRow == Accepted => last.r = row[last.p].did

(* P-PASS-03: a revoked pass is refused at once ... *)
RevokeEnds == last # None /\ last.p \in out => last.r = Refused

(* ... and revoking never touches another pass's row. *)
RevokeLocal == [][\A p \in Pids : (row[p] # None /\ row'[p] # row[p]) =>
                    (row'[p].revoked /\ row'[p].h = row[p].h /\ row'[p].did = row[p].did /\ row'[p].exp = row[p].exp)
                    \/ row[p] = None]_vars

=============================================================================
