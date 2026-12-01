------------------------------ MODULE Sanctions ------------------------------
(* grid/src/api/portal/check-frozen.ts (2026-12-01). People are frozen, banned and lifted over time;
   requests arrive on action and read routes, signed in (a verified session cookie) or not.
   P-SANCTION-01: no action is ever served to a signed-in person who is frozen or banned at that moment. *)
EXTENDS Naturals

CONSTANTS People
Routes == {"action", "read"}

VARIABLES frozen, banned, served

vars == <<frozen, banned, served>>

TypeOK == frozen \in [People -> BOOLEAN] /\ banned \in [People -> BOOLEAN]
          /\ served \subseteq [who : People \cup {"anon"}, route : Routes, frozen : BOOLEAN, banned : BOOLEAN]

Init == frozen = [p \in People |-> FALSE] /\ banned = [p \in People |-> FALSE] /\ served = {}

Freeze(p, v) == frozen' = [frozen EXCEPT ![p] = v] /\ UNCHANGED <<banned, served>>
Ban(p, v) == banned' = [banned EXCEPT ![p] = v] /\ UNCHANGED <<frozen, served>>

\* the hook: an action route for a signed-in person who is frozen or banned is refused
Request(who, r) ==
    LET isPerson == who \in People
        f == IF isPerson THEN frozen[who] ELSE FALSE
        b == IF isPerson THEN banned[who] ELSE FALSE
    IN /\ ~(r = "action" /\ isPerson /\ (f \/ b))
       /\ served' = served \cup {[who |-> who, route |-> r, frozen |-> f, banned |-> b]}
       /\ UNCHANGED <<frozen, banned>>

Next == \E p \in People, v \in BOOLEAN : Freeze(p, v) \/ Ban(p, v)
        \/ \E w \in People \cup {"anon"}, r \in Routes : Request(w, r)

Spec == Init /\ [][Next]_vars

NoSanctionedAction == \A s \in served : s.route = "action" /\ s.who # "anon" => ~s.frozen /\ ~s.banned
=============================================================================
