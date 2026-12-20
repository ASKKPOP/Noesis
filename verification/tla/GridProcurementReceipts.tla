---------------------- MODULE GridProcurementReceipts ----------------------
EXTENDS Naturals, FiniteSets
CONSTANT MaxRound
(* P-GRIDPROC-01 exact identity, live notice and active current design round.
   P-GRIDPROC-02 action effect and immutable receipt are one atomic transition. *)
VARIABLES notice, round, design, built, receipts, effects, treasury
Actions == {"bid", "take", "design", "built"}
Keys == 1..6
vars == <<notice, round, design, built, receipts, effects, treasury>>
Init == /\ notice = "open" /\ round = 0 /\ design = FALSE /\ built = FALSE
        /\ receipts = {} /\ effects = {} /\ treasury = 1
Used(k) == \E r \in receipts: r[1] = k
Authorized(a, owner, fresh) == owner /\ fresh /\ (CASE a = "bid" -> notice = "open"
    [] a = "take" -> notice = "open" /\ treasury = 1
    [] a = "design" -> notice = "awarded" /\ ~built /\ ~design
    [] a = "built" -> notice = "awarded" /\ ~built /\ design)
Apply(k, a, owner, fresh) == /\ ~Used(k) /\ Authorized(a, owner, fresh)
    /\ receipts' = receipts \cup {<<k, a, round>>}
    /\ effects' = effects \cup {<<k, a, round>>}
    /\ notice' = (IF a = "take" THEN "awarded" ELSE notice)
    /\ treasury' = (IF a = "take" THEN treasury - 1 ELSE treasury)
    /\ design' = (IF a = "design" THEN TRUE ELSE design)
    /\ built' = (IF a = "built" THEN TRUE ELSE built)
    /\ UNCHANGED round
Return == /\ built /\ round < MaxRound /\ round' = round + 1
          /\ design' = FALSE /\ built' = FALSE
          /\ UNCHANGED <<notice, receipts, effects, treasury>>
Next == \/ \E k \in Keys, a \in Actions, owner \in BOOLEAN, fresh \in BOOLEAN: Apply(k,a,owner,fresh)
        \/ Return
Spec == Init /\ [][Next]_vars
TypeOK == /\ notice \in {"open", "awarded"} /\ round \in 0..MaxRound /\ design \in BOOLEAN /\ built \in BOOLEAN
          /\ receipts \subseteq (Keys \X Actions \X (0..MaxRound)) /\ effects \subseteq (Keys \X Actions \X (0..MaxRound)) /\ treasury \in 0..1
AtomicReceipt == receipts = effects /\ Cardinality(receipts) = Cardinality({r[1]: r \in receipts})
AuthorizedTransition == /\ (built => design) /\ (treasury = 0 <=> notice = "awarded")
=============================================================================
