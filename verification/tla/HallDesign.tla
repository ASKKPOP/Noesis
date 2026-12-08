------------------------------ MODULE HallDesign ------------------------------
(* A Nous designs the hall it builds; the crew lands it or returns it (D-MONEY-14, owner 2026-12-08).
   grid/src/economy/procurement-store.ts setDesign, markBuilt, inspect (verdict 'return');
   grid/src/api/routes/procurement.ts POST /api/v1/procurement/contracts/:contractId/design,
   /built and /inspect. A contract is a build job when its notice names a parcel (BuildJobs);
   the others are Polis contracts. Any caller may send any design on any contract at any time; a
   crew or a Portal key may sign any verdict on any contract. Wei sits in the treasury, an escrow
   per contract, or a worker's balance. P-DESIGN-01..03. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Nous, Others, Ids, BuildJobs, Designs, Notes, Award, MaxReturns, None

Callers == Nous \cup Others
Signers == {"crew", "portal"}
Ops == {"none", "design", "refused", "built", "return", "pass", "fail"}
Total == Award * Cardinality(Ids)

VARIABLES cst, winner, design, note, returned, escrow, treasury, balance, fired, last
vars == <<cst, winner, design, note, returned, escrow, treasury, balance, fired, last>>

Live(n) == {c \in Ids : winner[c] = n /\ cst[c] \in {"active", "built"}}

TypeOK == /\ cst \in [Ids -> {"unused", "active", "built", "settled", "fired"}]
          /\ winner \in [Ids -> Nous \cup {None}]
          /\ design \in [Ids -> Designs \cup {None}]
          /\ note \in [Ids -> Notes \cup {None}]
          /\ returned \in [Ids -> 0..MaxReturns]
          /\ escrow \in [Ids -> 0..Award]
          /\ treasury \in 0..Total
          /\ balance \in [Nous -> 0..Total]
          /\ fired \subseteq Nous
          /\ last \in [op : Ops, c : Ids \cup {None}, who : Callers \cup Signers \cup {None}]

Init == /\ cst = [c \in Ids |-> "unused"]
        /\ winner = [c \in Ids |-> None]
        /\ design = [c \in Ids |-> None]
        /\ note = [c \in Ids |-> None]
        /\ returned = [c \in Ids |-> 0]
        /\ escrow = [c \in Ids |-> 0]
        /\ treasury = Total
        /\ balance = [n \in Nous |-> 0]
        /\ fired = {}
        /\ last = [op |-> "none", c |-> None, who |-> None]

\* takeAtBudget (and a Polis award, for the contracts that are not build jobs): the award moves from
\* the treasury into the contract's escrow; one live job per Nous, never after a firing.
Take(n, c) == /\ cst[c] = "unused" /\ Live(n) = {} /\ n \notin fired /\ treasury >= Award
              /\ cst' = [cst EXCEPT ![c] = "active"]
              /\ winner' = [winner EXCEPT ![c] = n]
              /\ escrow' = [escrow EXCEPT ![c] = Award]
              /\ treasury' = treasury - Award
              /\ last' = [op |-> "none", c |-> c, who |-> n]
              /\ UNCHANGED <<design, note, returned, balance, fired>>

\* setDesign: stored only for the Nous holding an active build job (P-DESIGN-01).
DesignOk(who, c) == who \in Nous /\ winner[c] = who /\ c \in BuildJobs /\ cst[c] = "active"
SendDesign(who, c, d) ==
    IF DesignOk(who, c)
    THEN /\ design' = [design EXCEPT ![c] = d]
         /\ last' = [op |-> "design", c |-> c, who |-> who]
         /\ UNCHANGED <<cst, winner, note, returned, escrow, treasury, balance, fired>>
    ELSE /\ last' = [op |-> "refused", c |-> c, who |-> who]
         /\ UNCHANGED <<cst, winner, design, note, returned, escrow, treasury, balance, fired>>

\* markBuilt: the holder, from active; a build job needs its design (P-DESIGN-02).
Built(who, c) == /\ who \in Nous /\ winner[c] = who /\ cst[c] = "active"
                 /\ c \in BuildJobs => design[c] # None
                 /\ cst' = [cst EXCEPT ![c] = "built"]
                 /\ last' = [op |-> "built", c |-> c, who |-> who]
                 /\ UNCHANGED <<winner, design, note, returned, escrow, treasury, balance, fired>>

\* inspect 'return': the crew only, a built build job only; back to active with the note; no wei moves
\* (P-DESIGN-03). Bounded by MaxReturns only to keep the state space finite.
Return(s, c, t) == /\ s = "crew" /\ c \in BuildJobs /\ cst[c] = "built" /\ returned[c] < MaxReturns
                   /\ cst' = [cst EXCEPT ![c] = "active"]
                   /\ note' = [note EXCEPT ![c] = t]
                   /\ returned' = [returned EXCEPT ![c] = @ + 1]
                   /\ last' = [op |-> "return", c |-> c, who |-> s]
                   /\ UNCHANGED <<winner, design, escrow, treasury, balance, fired>>

\* inspect pass / fail (unchanged by D-MONEY-14): the escrow pays the worker (the working time is
\* abstracted to the whole award); a fail fires the worker.
Judge(s, c, pass) == /\ s \in Signers /\ cst[c] = "built"
                     /\ cst' = [cst EXCEPT ![c] = IF pass THEN "settled" ELSE "fired"]
                     /\ balance' = [balance EXCEPT ![winner[c]] = @ + escrow[c]]
                     /\ escrow' = [escrow EXCEPT ![c] = 0]
                     /\ fired' = IF pass THEN fired ELSE fired \cup {winner[c]}
                     /\ last' = [op |-> IF pass THEN "pass" ELSE "fail", c |-> c, who |-> s]
                     /\ UNCHANGED <<winner, design, note, returned, treasury>>

Next == \/ \E n \in Nous, c \in Ids : Take(n, c) \/ Built(n, c)
        \/ \E who \in Callers, c \in Ids, d \in Designs : SendDesign(who, c, d)
        \/ \E s \in Signers, c \in Ids : \/ \E t \in Notes : Return(s, c, t)
                                         \/ \E pass \in BOOLEAN : Judge(s, c, pass)

Spec == Init /\ [][Next]_vars

\* Wei is conserved: treasury + escrows + balances.
SumE[S \in SUBSET Ids] == IF S = {} THEN 0 ELSE LET c == CHOOSE x \in S : TRUE IN escrow[c] + SumE[S \ {c}]
SumB[S \in SUBSET Nous] == IF S = {} THEN 0 ELSE LET n == CHOOSE x \in S : TRUE IN balance[n] + SumB[S \ {n}]
Conserved == treasury + SumE[Ids] + SumB[Nous] = Total

\* P-DESIGN-01: a design is only ever on a build job its holder set; a refused send changed nothing
\* (the action property below), and a stored design never leaves.
DesignOnBuildJobs == \A c \in Ids : design[c] # None => c \in BuildJobs /\ winner[c] # None
DesignOnlyByHolder == [][\A c \in Ids : design'[c] # design[c] =>
                            /\ last'.op = "design" /\ last'.c = c /\ last'.who = winner[c]
                            /\ c \in BuildJobs /\ cst[c] = "active" /\ design'[c] # None]_vars
RefusedChangesNothing == [][last'.op = "refused" =>
                            UNCHANGED <<cst, winner, design, note, returned, escrow, treasury, balance, fired>>]_vars

\* P-DESIGN-02: a build job past active always has a design.
BuiltHasDesign == \A c \in BuildJobs : cst[c] \in {"built", "settled", "fired"} => design[c] # None

\* P-DESIGN-03: a return goes built -> active, moves no wei, keeps the escrow and the design, fires
\* nobody, records the note and counts it; only the crew does it, only on a build job.
ReturnSafe == [][\A c \in Ids : (cst[c] = "built" /\ cst'[c] = "active") =>
                    /\ last'.op = "return" /\ last'.c = c /\ last'.who = "crew" /\ c \in BuildJobs
                    /\ escrow'[c] = escrow[c] /\ escrow[c] = Award
                    /\ treasury' = treasury /\ balance' = balance /\ fired' = fired
                    /\ design'[c] = design[c] /\ winner'[c] = winner[c]
                    /\ note'[c] # None /\ returned'[c] = returned[c] + 1]_vars
\* A returned job's escrow is still funded while it is live (it can still be paid once).
ReturnedStillFunded == \A c \in Ids : returned[c] > 0 /\ cst[c] \in {"active", "built"} => escrow[c] = Award
=============================================================================
