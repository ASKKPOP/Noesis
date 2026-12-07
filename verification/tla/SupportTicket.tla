----------------------------- MODULE SupportTicket -----------------------------
(* D-SITE-03 support tickets (2026-12-06): P-SUPPORT-01, -02, -03.
   grid/src/operator-services/support.ts (TICKET_TRANSITIONS, addReply, setStatus),
   grid/src/api/operator/operator-services.ts (the reply / close / reopen step),
   grid/src/api/portal/support.ts (the person's side).

   People open tickets. System users act on them concurrently, as the route does: each step reads
   the ticket (Read), the transition table decides on what it read, then the write is one
   conditional statement (Write): addReply stores only while the ticket is open, setStatus moves it
   only if it is still in the state that was read. An event is appended only when the write
   changed something. Another step may run between any Read and its Write.

   Able to fail: UnconditionalStatus = TRUE (setStatus ignores the state read) breaks
   EventsMatchChanges; ReplyAnyStatus = TRUE (addReply ignores the status) breaks ReplyOnlyOpen;
   ShowAll = TRUE (a person's list is not filtered by owner) breaks PersonSeesOwn (each alone). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Tickets, Ops, People, MaxReplies, MaxMoves, None, UnconditionalStatus, ReplyAnyStatus, ShowAll

Actions == {"reply", "close", "reopen"}

(* P-SUPPORT-01: TICKET_TRANSITIONS, as in the code. *)
Table(st, a) ==
    CASE st = "open"   /\ a = "reply"  -> [kind |-> "apply", next |-> "open"]
      [] st = "open"   /\ a = "close"  -> [kind |-> "apply", next |-> "closed"]
      [] st = "open"   /\ a = "reopen" -> [kind |-> "same", next |-> "open"]
      [] st = "closed" /\ a = "reply"  -> [kind |-> "refuse", next |-> "closed"]
      [] st = "closed" /\ a = "close"  -> [kind |-> "same", next |-> "closed"]
      [] st = "closed" /\ a = "reopen" -> [kind |-> "apply", next |-> "open"]

VARIABLES status,   \* per ticket: "none" (not opened yet), "open", "closed"
          owner,    \* per ticket: the person who opened it, or None
          replies,  \* per ticket: stored replies
          snap,     \* per system user: the step in flight [t, st, a] (what Read saw), or None
          ev,       \* per ticket: appended events by kind
          moves,    \* ghost, per ticket: status changes actually made, by kind
          badReply  \* ghost: a reply was stored on a closed ticket

vars == <<status, owner, replies, snap, ev, moves, badReply>>

Counts == [replied : 0..MaxReplies, closed : Nat, reopened : Nat]

TypeOK ==
    /\ status \in [Tickets -> {"none", "open", "closed"}]
    /\ owner \in [Tickets -> People \cup {None}]
    /\ replies \in [Tickets -> 0..MaxReplies]
    /\ snap \in [Ops -> [t : Tickets, st : {"open", "closed"}, a : Actions] \cup {None}]
    /\ ev \in [Tickets -> Counts]
    /\ moves \in [Tickets -> [closed : Nat, reopened : Nat]]
    /\ badReply \in BOOLEAN

Init ==
    /\ status = [t \in Tickets |-> "none"]
    /\ owner = [t \in Tickets |-> None]
    /\ replies = [t \in Tickets |-> 0]
    /\ snap = [o \in Ops |-> None]
    /\ ev = [t \in Tickets |-> [replied |-> 0, closed |-> 0, reopened |-> 0]]
    /\ moves = [t \in Tickets |-> [closed |-> 0, reopened |-> 0]]
    /\ badReply = FALSE

Open(t, p) ==
    /\ status[t] = "none"
    /\ status' = [status EXCEPT ![t] = "open"]
    /\ owner' = [owner EXCEPT ![t] = p]
    /\ UNCHANGED <<replies, snap, ev, moves, badReply>>

Read(o, t, a) ==
    /\ snap[o] = None /\ status[t] # "none"
    /\ snap' = [snap EXCEPT ![o] = [t |-> t, st |-> status[t], a |-> a]]
    /\ UNCHANGED <<status, owner, replies, ev, moves, badReply>>

(* The write of the step in flight. A refused or no-op verdict writes nothing (409 / 200 as is). *)
Write(o) ==
    /\ snap[o] # None
    /\ LET s == snap[o]
           t == s.t
           v == Table(s.st, s.a)
       IN
       /\ snap' = [snap EXCEPT ![o] = None]
       /\ IF v.kind # "apply" THEN UNCHANGED <<status, replies, ev, moves, badReply>>
          ELSE IF s.a = "reply" THEN
              \* INSERT … SELECT … WHERE status = 'open'
              IF (status[t] = "open" \/ ReplyAnyStatus) /\ replies[t] < MaxReplies
              THEN /\ replies' = [replies EXCEPT ![t] = @ + 1]
                   /\ ev' = [ev EXCEPT ![t].replied = @ + 1]
                   /\ badReply' = (badReply \/ status[t] = "closed")
                   /\ UNCHANGED <<status, moves>>
              ELSE UNCHANGED <<status, replies, ev, moves, badReply>>
          ELSE
              \* UPDATE … SET status = next WHERE id = ? AND status = from
              IF status[t] = s.st \/ UnconditionalStatus
              THEN LET k == IF v.next = "closed" THEN "closed" ELSE "reopened"
                   IN /\ status' = [status EXCEPT ![t] = v.next]
                      /\ ev' = [ev EXCEPT ![t][k] = @ + 1]
                      /\ moves' = IF status[t] # v.next THEN [moves EXCEPT ![t][k] = @ + 1] ELSE moves
                      /\ UNCHANGED <<replies, badReply>>
              ELSE UNCHANGED <<status, replies, ev, moves, badReply>>
    /\ UNCHANGED owner

Next ==
    \/ \E t \in Tickets, p \in People : Open(t, p)
    \/ \E o \in Ops, t \in Tickets, a \in Actions : Read(o, t, a)
    \/ \E o \in Ops : Write(o)

Spec == Init /\ [][Next]_vars

(* The bound on close / reopen events per ticket (state constraint). *)
Bounded == \A t \in Tickets : ev[t].closed + ev[t].reopened <= MaxMoves

(* P-SUPPORT-01: a reply is stored only on an open ticket. *)
ReplyOnlyOpen == ~badReply

(* P-SUPPORT-01: open ⇄ closed, alternating: a closed ticket was closed once more than reopened. *)
Alternates ==
    \A t \in Tickets :
        /\ status[t] = "closed" => moves[t].closed = moves[t].reopened + 1
        /\ status[t] = "open" => moves[t].closed = moves[t].reopened
        /\ status[t] = "none" => moves[t].closed = 0 /\ moves[t].reopened = 0 /\ replies[t] = 0

(* P-SUPPORT-02: one event per change, none for a refused or no-op step, however steps race. *)
EventsMatchChanges ==
    \A t \in Tickets :
        /\ ev[t].replied = replies[t]
        /\ ev[t].closed = moves[t].closed
        /\ ev[t].reopened = moves[t].reopened

(* P-SUPPORT-03: a person's list (listForPerson) holds exactly their own tickets. *)
PersonList(p) == {t \in Tickets : status[t] # "none" /\ (owner[t] = p \/ ShowAll)}
PersonSeesOwn == \A p \in People : PersonList(p) = {t \in Tickets : status[t] # "none" /\ owner[t] = p}
=============================================================================
