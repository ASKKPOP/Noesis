---------------------------- MODULE PortalSession ----------------------------
(* Portal sessions as opaque ids (D-PQC-04, 2026-12-06): P-SESSION-01, P-SESSION-02, P-SESSION-03.
   grid/src/api/portal/session-store.ts: createSession, readSession, revokeSession.

   The Grid hands out random tokens and keeps, per token (by its SHA-256), the claims and the end
   time. Anyone may present any token at any time. `issued` is a ghost: what the Grid really
   handed out, kept even after the row is gone. The hash is modelled as the identity on tokens
   (SHA-256 collision resistance is assumed, not checked); a fresh token is one never handed out
   before (32 random bytes).

   Able to fail: SkipExpiry = TRUE (read ignores the end time) breaks SessionSound;
   SkipRevoke = TRUE (sign-out only clears the browser cookie, the old behaviour) breaks
   RevokeEnds; WrongClaims = TRUE (read returns another session's claims) breaks ClaimsExact. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Tokens, Claims, MaxTime, MaxTtl, SkipExpiry, SkipRevoke, WrongClaims,
          None, Refused   \* model values: no row / a refused read

VARIABLES store,    \* token -> [c |-> claims, exp |-> time] or None  (portal_sessions)
          issued,   \* ghost: token -> [c, exp] or None, never deleted
          revoked,  \* ghost: tokens signed out
          now,
          last      \* the read made in this step: [t |-> token, r |-> claims or Refused]; None after any other step

vars == <<store, issued, revoked, now, last>>

Row == [c : Claims, exp : 0..(MaxTime + MaxTtl)]

TypeOK ==
    /\ store \in [Tokens -> Row \cup {None}]
    /\ issued \in [Tokens -> Row \cup {None}]
    /\ revoked \subseteq Tokens
    /\ now \in 0..MaxTime
    /\ last \in [t : Tokens, r : Claims \cup {Refused}] \cup {None}

Init ==
    /\ store = [t \in Tokens |-> None]
    /\ issued = [t \in Tokens |-> None]
    /\ revoked = {}
    /\ now = 0
    /\ last = None

Create(t, c, ttl) ==
    /\ issued[t] = None
    /\ store' = [store EXCEPT ![t] = [c |-> c, exp |-> now + ttl]]
    /\ issued' = [issued EXCEPT ![t] = [c |-> c, exp |-> now + ttl]]
    /\ last' = None
    /\ UNCHANGED <<revoked, now>>

Revoke(t) ==
    /\ store' = IF SkipRevoke THEN store ELSE [store EXCEPT ![t] = None]
    /\ revoked' = IF issued[t] # None THEN revoked \cup {t} ELSE revoked  \* an unknown token: nothing to end
    /\ last' = None
    /\ UNCHANGED <<issued, now>>

Other(t) == CHOOSE u \in Tokens : u # t

Read(t) ==
    LET row == store[t]
        live == row # None /\ (SkipExpiry \/ now < row.exp)
        claims == IF WrongClaims /\ store[Other(t)] # None THEN store[Other(t)].c ELSE row.c
    IN /\ last' = [t |-> t, r |-> IF live THEN claims ELSE Refused]
       /\ store' = IF row # None /\ ~live THEN [store EXCEPT ![t] = None] ELSE store
       /\ UNCHANGED <<issued, revoked, now>>

Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ last' = None
    /\ UNCHANGED <<store, issued, revoked>>

Next ==
    \/ \E t \in Tokens, c \in Claims, ttl \in 0..MaxTtl : Create(t, c, ttl)
    \/ \E t \in Tokens : Revoke(t) \/ Read(t)
    \/ Tick

Spec == Init /\ [][Next]_vars

(* P-SESSION-01: a token is accepted only if this Grid handed it out, it has not ended, and it was
   not signed out. *)
SessionSound ==
    last # None /\ last.r # Refused =>
        /\ issued[last.t] # None
        /\ now < issued[last.t].exp
        /\ last.t \notin revoked

(* P-SESSION-02: what is read back is exactly what was stored for that token. *)
ClaimsExact ==
    last # None /\ last.r # Refused => last.r = issued[last.t].c

(* P-SESSION-03: a signed-out token is refused at once ... *)
RevokeEnds ==
    last # None /\ last.t \in revoked => last.r = Refused

(* ... and signing out one session leaves every other live session in place. *)
OthersKept ==
    \A t \in Tokens :
        (issued[t] # None /\ t \notin revoked /\ now < issued[t].exp) => store[t] = issued[t]

=============================================================================
