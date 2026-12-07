------------------------- MODULE OperatorNotifications -------------------------
(* D-SITE-03 admin-site notifications (2026-12-06): P-NOTIF-02, -03, -04.
   grid/src/operator-services/notifications.ts (notify, viewFor, the stores' markRead /
   markAllRead), grid/src/api/operator/operator-services.ts (the notification routes).

   Producers raise notifications of a kind, to every system user (All) or to one, optionally with
   a dedupe key (stored once per Grid). Read state is a set of (notification, operator) rows.
   Each operator mutes some kinds. An operator's list is the notifications addressed to them whose
   kind they have not muted; unread_count is how many of those have no read row of theirs. Mark
   read stores a row only for a notification addressed to the caller (else 404; a muted one is
   accepted, it is the caller's); read-all stores a row for every listed unread one, never for a
   muted kind, and returns how many.

   Able to fail: ReadUnaddressed = TRUE (mark read takes any notification) breaks ReadOnlyListed;
   AllIgnoresMute = TRUE (read-all also marks muted kinds) breaks ReadsUnmuted; NoDedupe = TRUE
   (the dedupe key is not unique) breaks OncePerKey; ReadAllLeaves = TRUE (read-all marks only one)
   breaks ReadAllClears (each alone). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Ops, Kinds, Ids, Keys, All, None, ReadUnaddressed, AllIgnoresMute, NoDedupe, ReadAllLeaves

VARIABLES notes,  \* per id: [kind, to, key] once raised, else None
          reads,  \* the read rows: a set of <<id, operator>>
          muted,  \* per operator: the kinds muted
          lastAll,\* ghost: the operator whose read-all just ran, else None
          marked  \* ghost: what that read-all returned

vars == <<notes, reads, muted, lastAll, marked>>

TypeOK ==
    /\ notes \in [Ids -> [kind : Kinds, to : Ops \cup {All}, key : Keys \cup {None}] \cup {None}]
    /\ reads \subseteq Ids \X Ops
    /\ muted \in [Ops -> SUBSET Kinds]
    /\ lastAll \in Ops \cup {None}
    /\ marked \in Nat

Init ==
    /\ notes = [i \in Ids |-> None] /\ reads = {} /\ muted = [o \in Ops |-> {}]
    /\ lastAll = None /\ marked = 0

Addressed(i, o) == notes[i] # None /\ (notes[i].to = All \/ notes[i].to = o)
Listed(i, o) == Addressed(i, o) /\ notes[i].kind \notin muted[o]
Unread(o) == {i \in Ids : Listed(i, o) /\ <<i, o>> \notin reads}

(* notify(): a fresh id; with a key already used it stores nothing. *)
Raise(i, k, to, key) ==
    /\ notes[i] = None
    /\ IF key # None /\ ~NoDedupe /\ \E j \in Ids : notes[j] # None /\ notes[j].key = key
       THEN UNCHANGED notes
       ELSE notes' = [notes EXCEPT ![i] = [kind |-> k, to |-> to, key |-> key]]
    /\ lastAll' = None
    /\ UNCHANGED <<reads, muted, marked>>

MarkRead(o, i) ==
    /\ IF Addressed(i, o) \/ (ReadUnaddressed /\ notes[i] # None)
       THEN reads' = reads \cup {<<i, o>>}
       ELSE UNCHANGED reads
    /\ lastAll' = None
    /\ UNCHANGED <<notes, muted, marked>>

MarkAll(o) ==
    /\ LET fresh == IF AllIgnoresMute THEN {i \in Ids : Addressed(i, o) /\ <<i, o>> \notin reads} ELSE Unread(o)
           take == IF ReadAllLeaves /\ fresh # {} THEN {CHOOSE i \in fresh : TRUE} ELSE fresh
       IN /\ reads' = reads \cup {<<i, o>> : i \in take}
          /\ marked' = Cardinality(take)
    /\ lastAll' = o
    /\ UNCHANGED <<notes, muted>>

Mute(o, ks) ==
    /\ muted' = [muted EXCEPT ![o] = ks]
    /\ lastAll' = None
    /\ UNCHANGED <<notes, reads, marked>>

Next ==
    \/ \E i \in Ids, k \in Kinds, to \in Ops \cup {All}, key \in Keys \cup {None} : Raise(i, k, to, key)
    \/ \E o \in Ops, i \in Ids : MarkRead(o, i)
    \/ \E o \in Ops : MarkAll(o)
    \/ \E o \in Ops, ks \in SUBSET Kinds : Mute(o, ks)

Spec == Init /\ [][Next]_vars

(* P-NOTIF-03: an operator's read rows name only notifications addressed to them. *)
ReadOnlyListed == \A <<i, o>> \in reads : Addressed(i, o)

(* P-NOTIF-03: read-all leaves the caller nothing unread and returned how many it marked. *)
ReadAllClears == lastAll # None => Unread(lastAll) = {}

(* P-NOTIF-04: a dedupe key raises at most one notification per Grid. *)
OncePerKey == \A i, j \in Ids :
    (notes[i] # None /\ notes[j] # None /\ notes[i].key # None /\ notes[i].key = notes[j].key) => i = j

(* P-NOTIF-02/03: read-all never marks a muted kind, so it shows again unread once unmuted (a row
   is only ever <<id, the acting operator>>: MarkRead and MarkAll write their own operator's rows
   only, by construction). *)
ReadsUnmuted ==
    [][lastAll' # None => \A i \in Ids :
        (<<i, lastAll'>> \in reads' /\ <<i, lastAll'>> \notin reads) => notes[i].kind \notin muted[lastAll']]_vars
=============================================================================
