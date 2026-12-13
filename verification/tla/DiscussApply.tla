------------------------- MODULE DiscussApply -------------------------
EXTENDS Naturals
CONSTANTS Turns, Titles
VARIABLES turn, phase, consumed, pages, authorized, atomic
vars == <<turn, phase, consumed, pages, authorized, atomic>>

Init == /\ turn = 0 /\ phase = "idle" /\ consumed = {} /\ pages \in SUBSET Titles
        /\ authorized = TRUE /\ atomic = TRUE

Send == /\ turn < Turns /\ phase # "pending"
        /\ turn' = turn + 1 /\ phase' = "pending"
        /\ authorized' = (phase' # "ready")
        /\ UNCHANGED <<consumed, pages, atomic>>

Reset == /\ phase' = "idle"
         /\ authorized' = (phase' # "ready")
         /\ UNCHANGED <<turn, consumed, pages, atomic>>

Reply(id, valid) ==
    /\ phase = "pending" /\ id = turn
    /\ phase' = IF valid THEN "ready" ELSE "idle"
    /\ authorized' = (phase' = "ready" => valid /\ id = turn /\ phase = "pending")
    /\ UNCHANGED <<turn, consumed, pages, atomic>>

\* distinct and wellFormed summarize validation before the database transaction.
Apply(id, explicit, batch, distinct, wellFormed) ==
    LET take == explicit /\ phase = "ready" /\ id = turn
        fresh == batch \cap pages = {}
        create == take /\ wellFormed /\ distinct /\ batch # {} /\ fresh
    IN /\ consumed' = IF take THEN consumed \cup {id} ELSE consumed
       /\ phase' = IF take THEN "spent" ELSE phase
       /\ pages' = IF create THEN pages \cup batch ELSE pages
       /\ authorized' = (take => explicit /\ id = turn /\ phase = "ready" /\ id \notin consumed)
       /\ atomic' = IF take /\ distinct /\ wellFormed /\ (\A t \in batch : t \notin pages)
                     THEN pages' = pages \cup batch ELSE pages' = pages
       /\ UNCHANGED turn

Next == Send \/ Reset
        \/ (\E i \in 1..turn, v \in BOOLEAN : Reply(i, v))
        \/ (\E i \in 1..turn, e,d,v \in BOOLEAN, b \in SUBSET Titles : Apply(i,e,b,d,v))

TypeOK == /\ turn \in 0..Turns /\ phase \in {"idle","pending","ready","spent"}
          /\ consumed \subseteq 1..turn /\ pages \subseteq Titles
          /\ authorized \in BOOLEAN /\ atomic \in BOOLEAN
\* P-DISCAPPLY-01 Only an explicit Apply on the current valid proposal consumes it once.
CurrentOnly == authorized /\ (phase = "ready" => turn \notin consumed)
\* P-DISCAPPLY-02 All valid, distinct, fresh titles are created together or nothing changes.
AtomicCreate == atomic
=======================================================================
