---------------------- MODULE WritingLearning ----------------------
EXTENDS Naturals, FiniteSets
\* One goal, initial and recovery task. Each terminal task is immutable.
VARIABLES task, attempts, results, archived, receipts, updates, slots, approved
vars == <<task, attempts, results, archived, receipts, updates, slots, approved>>
Init == /\ task = 1 /\ attempts = 0 /\ results = [i \in 1..2 |-> "open"]
        /\ archived = {} /\ receipts = {} /\ updates = 0 /\ slots = 0 /\ approved = FALSE

Attempt(ok) ==
    /\ results[task] = "open"
    /\ attempts' = IF ok THEN attempts ELSE attempts + 1
    /\ results' = [results EXCEPT ![task] =
         IF ok THEN "done" ELSE IF attempts = 2 THEN "blocked" ELSE "open"]
    /\ UNCHANGED <<task, archived, receipts, updates, slots, approved>>

\* P-WRITELEARN-02. Eligible abstracts matching goal, valid drafts and revision.
Retry(owner, eligible) ==
    /\ owner /\ eligible /\ archived = {} /\ results[task] = "blocked"
    /\ task' = task + 1 /\ attempts' = 0 /\ archived' = {task}
    /\ approved' = owner /\ UNCHANGED <<results, receipts, updates, slots>>

\* P-WRITELEARN-01. The same key is visible before and after archival.
Learn(i, trusted) ==
    /\ trusted /\ i \in {task} \cup archived /\ results[i] # "open"
    /\ i \notin receipts
    /\ receipts' = receipts \cup {i} /\ updates' = updates + 1
    /\ UNCHANGED <<task, attempts, results, archived, slots, approved>>

Next == \/ \E ok \in BOOLEAN : Attempt(ok)
        \/ \E owner, eligible \in BOOLEAN : Retry(owner, eligible)
        \/ \E i \in 1..2, trusted \in BOOLEAN : Learn(i, trusted)
        \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
ReceiptOnce == /\ updates = Cardinality(receipts) /\ slots = 0
               /\ \A i \in receipts : results[i] \in {"done","blocked"}
RetrySafe == /\ attempts \in 0..3 /\ task \in 1..2
             /\ (task = 2 => approved /\ archived = {1} /\ results[1] = "blocked")
             /\ (results[task] = "blocked" => attempts = 3)
=====================================================================
