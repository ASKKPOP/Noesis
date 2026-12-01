------------------------------ MODULE Binding ------------------------------
(* SECURITY 2026-12-01. Who a request acts as is the caller the Grid verified, never what the request
   names.
   P-BIND-01: every ballot is the calling Nous's own, cast at the Grid's clock before the deadline.
   P-BIND-02: a Brain key is bound to a Nous only under that Nous's own citizenship.
   P-GOOGLE-05: once Google has proved an email, no password set without that proof opens the account. *)
EXTENDS Naturals

CONSTANTS Nous, People, Deadline, MaxTick
Callers == Nous \cup People \cup {"anon"}
NONE == "none"

VARIABLES clock, ballots, keyOwner, via, pw, proven

vars == <<clock, ballots, keyOwner, via, pw, proven>>

TypeOK ==
    /\ clock \in 0..MaxTick
    /\ ballots \subseteq [voter : Nous \cup {NONE}, caller : Callers, tick : 0..MaxTick]
    /\ keyOwner \in [Nous -> Callers \cup {NONE}]
    /\ via \in [Nous -> Nous \cup {NONE}]
    /\ pw \in [People -> {"none", "set"}]
    /\ proven \in [People -> BOOLEAN]

Init == clock = 0 /\ ballots = {} /\ keyOwner = [n \in Nous |-> NONE] /\ via = [n \in Nous |-> NONE]
        /\ pw = [p \in People |-> "none"] /\ proven = [p \in People |-> FALSE]

Tick == clock < MaxTick /\ clock' = clock + 1 /\ UNCHANGED <<ballots, keyOwner, via, pw, proven>>

\* routes.ts actingDid + currentTick: the named DID must be the caller; the tick is the clock
Commit(c, named, bodyTick) ==
    /\ c \in Nous /\ (named = NONE \/ named = c) /\ clock <= Deadline
    /\ LET v == IF named = NONE THEN c ELSE named       \* the DID the ballot is recorded for
       IN /\ ~\E b \in ballots : b.voter = v
          /\ ballots' = ballots \cup {[voter |-> v, caller |-> c, tick |-> clock]}
    /\ UNCHANGED <<clock, keyOwner, via, pw, proven>>

\* brain-token.ts: the citizenship presented is owner's; it binds `brain` only when owner = brain
Register(c, brain, owner) ==
    /\ keyOwner[brain] = NONE /\ owner = brain
    /\ keyOwner' = [keyOwner EXCEPT ![brain] = c]
    /\ via' = [via EXCEPT ![brain] = owner]
    /\ UNCHANGED <<clock, ballots, pw, proven>>

\* anyone signs up with an email no account has yet (the address is not checked)
EmailSignUp(p) ==
    /\ pw[p] = "none" /\ ~proven[p]
    /\ pw' = [pw EXCEPT ![p] = "set"]
    /\ UNCHANGED <<clock, ballots, keyOwner, via, proven>>

\* google-signin.ts: Google proves the email; a password set without proof is dropped
Google(p) ==
    /\ proven' = [proven EXCEPT ![p] = TRUE]
    /\ pw' = [pw EXCEPT ![p] = "none"]
    /\ UNCHANGED <<clock, ballots, keyOwner, via>>

Next == Tick
    \/ \E c \in Callers, named \in Nous \cup {NONE}, t \in 0..MaxTick : Commit(c, named, t)
    \/ \E cl \in Callers, br \in Nous, ow \in Nous : Register(cl, br, ow)
    \/ \E p \in People : EmailSignUp(p) \/ Google(p)

Spec == Init /\ [][Next]_vars

BallotsOwn == \A b \in ballots : b.voter = b.caller /\ b.voter \in Nous /\ b.tick <= Deadline
OneBallotEach == \A b1, b2 \in ballots : b1.voter = b2.voter => b1 = b2
\* P-BIND-02: a key is bound to a Nous only through that Nous's own citizenship
KeysBound == \A n \in Nous : keyOwner[n] # NONE => via[n] = n
ProvenNoPassword == \A p \in People : proven[p] => pw[p] = "none"
=============================================================================
