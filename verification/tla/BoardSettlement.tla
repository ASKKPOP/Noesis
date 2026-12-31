---------------------------- MODULE BoardSettlement ----------------------------
\* An owner settles claimed board work of their own Nous (owner-board-settlement.ts,
\* settleClaimedTask). A settlement is in flight between Begin and one database commit,
\* which flips the row and moves or records the pay together; it can fail or be cut off.
EXTENDS Naturals, FiniteSets
CONSTANTS Tasks, People, Pay, Funds, Cap  \* Cap: the most one host may owe one worker
ASSUME Pay \in Nat \ {0} /\ Funds \in Nat /\ Cap \in Nat

VARIABLES owner, status, inflight, balance, worker, owed, by
vars == <<owner, status, inflight, balance, worker, owed, by>>
Settled == {t \in Tasks : status[t] = "settled"}

Init == /\ owner \in [Tasks -> People] /\ status \in [Tasks -> {"posted", "claimed"}]
        /\ inflight = {} /\ balance = [p \in People |-> Funds]
        /\ worker = 0 /\ owed = [p \in People |-> 0] /\ by = [t \in Tasks |-> "nobody"]
Begin(p, t) == /\ owner[t] = p /\ status[t] = "claimed" /\ t \notin inflight
               /\ inflight' = inflight \cup {t} /\ by' = [by EXCEPT ![t] = p]
               /\ UNCHANGED <<owner, status, balance, worker, owed>>
Covered(t) == balance[owner[t]] >= Pay \/ owed[owner[t]] + Pay <= Cap
Commit(t) == /\ t \in inflight /\ status[t] = "claimed" /\ Covered(t)
             /\ inflight' = inflight \ {t} /\ status' = [status EXCEPT ![t] = "settled"]
             /\ (IF balance[owner[t]] >= Pay
                 THEN balance' = [balance EXCEPT ![owner[t]] = @ - Pay] /\ worker' = worker + Pay /\ UNCHANGED owed
                 ELSE owed' = [owed EXCEPT ![owner[t]] = @ + Pay] /\ UNCHANGED <<balance, worker>>)
             /\ UNCHANGED <<owner, by>>
Fail(t) == /\ t \in inflight /\ inflight' = inflight \ {t}
           /\ UNCHANGED <<owner, status, balance, worker, owed, by>>
Restart == /\ inflight # {} /\ inflight' = {} /\ UNCHANGED <<owner, status, balance, worker, owed, by>>
Next == Restart \/ \E t \in Tasks : Commit(t) \/ Fail(t) \/ \E p \in People : Begin(p, t)
\* The owner keeps confirming, and the database does not fail every time.
Spec == /\ Init /\ [][Next]_vars
        /\ \A t \in Tasks : SF_vars(Commit(t)) /\ WF_vars(\E p \in People : Begin(p, t))

RECURSIVE Sum(_, _)
Sum(f, S) == IF S = {} THEN 0 ELSE LET p == CHOOSE x \in S : TRUE IN f[p] + Sum(f, S \ {p})
TypeOK == /\ status \in [Tasks -> {"posted", "claimed", "settled"}] /\ inflight \subseteq Tasks
          /\ balance \in [People -> 0..Funds] /\ worker \in Nat /\ owed \in [People -> 0..Cap]
\* P-BOARDSETTLE-01
OnlyOwner == \A t \in Tasks : by[t] \in {"nobody", owner[t]} /\ (t \in Settled => by[t] = owner[t])
\* P-BOARDSETTLE-02
PaidOnce == worker + Sum(owed, People) = Pay * Cardinality(Settled)
Conserved == Sum(balance, People) + worker = Funds * Cardinality(People)
\* P-BOARDSETTLE-03
OnlyClaimed == [][\A t \in Tasks : status'[t] # status[t] => status[t] = "claimed" /\ status'[t] = "settled"]_vars
\* Claimed work settles, unless its host can neither pay nor owe more (the ledger's cap, older than this path):
\* then it stays claimed until the host has funds.
AlwaysSettles == \A t \in Tasks : (status[t] = "claimed") ~> (status[t] = "settled" \/ ~Covered(t))
=============================================================================
