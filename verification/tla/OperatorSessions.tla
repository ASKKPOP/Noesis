---------------------------- MODULE OperatorSessions ----------------------------
(* D-SITE-03 a system user's own sign-in sessions (2026-12-06): P-SESS-01, -02, -03.
   grid/src/operator-services/sessions.ts (sessionViews, decideRevoke, othersOf),
   grid/src/api/portal/session-store.ts (listSessionsOf, revokeSessionHash, readSession),
   grid/src/api/operator/operator-services.ts (the sessions routes).

   Accounts sign in (each sign-in is a session slot with an end time); the clock moves; a request
   carries one session. Its account's live sessions are those it owns, not revoked, not ended. The
   caller may list them, revoke one by id (decideRevoke searches the caller's own live sessions
   only), or revoke all others (othersOf: every own live session but the request's own). A token
   whose session is revoked or ended reads as signed out.

   Able to fail: RevokeAny = TRUE (decideRevoke searches every live session) breaks OwnOnly;
   OthersIncludeCurrent = TRUE (othersOf keeps the current one in) breaks KeepsCurrent;
   ListAll = TRUE (the list is not filtered by account) breaks ListOwn; KeepRevoked = TRUE (a
   revoked session still reads) breaks SignedOut (each alone). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Accts, Slots, MaxTime, None, RevokeAny, OthersIncludeCurrent, ListAll, KeepRevoked

VARIABLES owner,   \* per slot: the account it signed in, or None (not used yet)
          ends,    \* per slot: its end time
          revoked, \* per slot
          now,
          killer,  \* ghost, per slot: the account whose request revoked it, or None
          lastOthers, \* ghost: [a, cur] of the last revoke-others, None after any other step
          events   \* operator.session_revoked entries appended

vars == <<owner, ends, revoked, now, killer, lastOthers, events>>

TypeOK ==
    /\ owner \in [Slots -> Accts \cup {None}]
    /\ ends \in [Slots -> 0..(MaxTime + 2)]
    /\ revoked \in [Slots -> BOOLEAN]
    /\ now \in 0..MaxTime
    /\ killer \in [Slots -> Accts \cup {None}]
    /\ lastOthers \in [a : Accts, cur : Slots] \cup {None}
    /\ events \in Nat

Init ==
    /\ owner = [s \in Slots |-> None] /\ ends = [s \in Slots |-> 0]
    /\ revoked = [s \in Slots |-> FALSE] /\ now = 0
    /\ killer = [s \in Slots |-> None] /\ lastOthers = None /\ events = 0

(* readSession: the token of slot s signs in. *)
Reads(s) == owner[s] # None /\ ends[s] > now /\ (~revoked[s] \/ KeepRevoked)
Live(s) == owner[s] # None /\ ends[s] > now /\ ~revoked[s]
(* listSessionsOf(did): the account's live sessions. *)
OwnLive(a) == {s \in Slots : Live(s) /\ (owner[s] = a \/ ListAll)}

SignIn(s, a, ttl) ==
    /\ owner[s] = None
    /\ owner' = [owner EXCEPT ![s] = a] /\ ends' = [ends EXCEPT ![s] = now + ttl]
    /\ lastOthers' = None
    /\ UNCHANGED <<revoked, now, killer, events>>

Tick ==
    /\ now < MaxTime /\ now' = now + 1 /\ lastOthers' = None
    /\ UNCHANGED <<owner, ends, revoked, killer, events>>

(* POST …/sessions/:id/revoke from a request on slot cur naming slot t. *)
Revoke(cur, t) ==
    /\ Reads(cur)
    /\ LET a == owner[cur]
           pool == IF RevokeAny THEN {s \in Slots : Live(s)} ELSE OwnLive(a)
       IN /\ t \in pool
          /\ revoked' = [revoked EXCEPT ![t] = TRUE]
          /\ killer' = [killer EXCEPT ![t] = a]
          /\ events' = events + 1
    /\ lastOthers' = None
    /\ UNCHANGED <<owner, ends, now>>

(* POST …/sessions/revoke-others from a request on slot cur. *)
RevokeOthers(cur) ==
    /\ Reads(cur)
    /\ LET a == owner[cur]
           others == IF OthersIncludeCurrent THEN OwnLive(a) ELSE OwnLive(a) \ {cur}
       IN /\ revoked' = [s \in Slots |-> revoked[s] \/ s \in others]
          /\ killer' = [s \in Slots |-> IF s \in others THEN a ELSE killer[s]]
          /\ events' = IF others = {} THEN events ELSE events + 1
          /\ lastOthers' = [a |-> a, cur |-> cur]
    /\ UNCHANGED <<owner, ends, now>>

Next ==
    \/ \E s \in Slots, a \in Accts, ttl \in {1, 2} : SignIn(s, a, ttl)
    \/ Tick
    \/ \E c, t \in Slots : Revoke(c, t)
    \/ \E c \in Slots : RevokeOthers(c)

Spec == Init /\ [][Next]_vars

(* P-SESS-01: an account's list holds only its own live sessions. *)
ListOwn == \A a \in Accts : \A s \in OwnLive(a) : owner[s] = a /\ Live(s)

(* P-SESS-02: a session is only ever ended by a request of its own account. *)
OwnOnly == \A s \in Slots : killer[s] # None => killer[s] = owner[s]

(* P-SESS-02: a revoked or ended session's token reads as signed out. *)
SignedOut == \A s \in Slots : (revoked[s] \/ ends[s] <= now) => ~Reads(s)

(* P-SESS-03: right after revoke-others the caller's request still signs in and is the only live
   session of its account. *)
KeepsCurrent == lastOthers # None => (Live(lastOthers.cur) /\ {s \in Slots : Live(s) /\ owner[s] = lastOthers.a} = {lastOthers.cur})

(* P-SESS-02/03: one event per revoke, one per revoke-others that ended something, so never more
   events than revoked sessions. *)
EventsBounded == events <= Cardinality({s \in Slots : revoked[s]})
=============================================================================
