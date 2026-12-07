----------------------------- MODULE CycleGrid -----------------------------
(* P-CYCLEGRID-01..04 (01, 02: the Python Brain; 03, 04: the Rust Brain, the same machine).
   A mind step that may use the Grid (D-MIND-16), 2026-12-05.
   brain/src/noesis_brain/rpc/handler.py   _run_decision_cycle, _use_grid, _run_tool_cycle
   brain-rs/server/src/mind.rs             finish_decision
   brain-rs/server/src/tool_loop.rs        use_grid, tool_cycle, CycleTools
   The Grid is offered when its tools are usable. The model may answer use_grid whether or not it was
   offered. The loop has at most MaxTurns model turns; the model may fail at any of them. Whatever ran
   is mirrored to the Grid, and the step is released. *)
EXTENDS Integers

CONSTANTS MaxTurns

VARIABLES usable, offered, phase, turns, ran, mirrored, remembered, inflight

vars == <<usable, offered, phase, turns, ran, mirrored, remembered, inflight>>

Init ==
    /\ usable \in BOOLEAN /\ offered = FALSE /\ phase = "start" /\ turns = 0 /\ ran = 0
    /\ mirrored = 0 /\ remembered = FALSE /\ inflight = TRUE

Offer ==
    /\ phase = "start" /\ offered' = usable /\ phase' = "choose"
    /\ UNCHANGED <<usable, turns, ran, mirrored, remembered, inflight>>

Choose ==
    /\ phase = "choose"
    /\ \E use \in BOOLEAN :
          IF use /\ offered THEN phase' = "loop" /\ inflight' = inflight
          ELSE phase' = "done" /\ inflight' = FALSE
    /\ UNCHANGED <<usable, offered, turns, ran, mirrored, remembered>>

Call ==
    /\ phase = "loop" /\ turns < MaxTurns /\ turns' = turns + 1 /\ ran' = ran + 1
    /\ UNCHANGED <<usable, offered, phase, mirrored, remembered, inflight>>

End(said) ==
    /\ mirrored' = ran /\ remembered' = (said /\ ran > 0) /\ phase' = "done" /\ inflight' = FALSE

Final ==
    /\ phase = "loop" /\ turns < MaxTurns /\ turns' = turns + 1
    /\ \E said \in BOOLEAN : End(said)
    /\ UNCHANGED <<usable, offered, ran>>

Truncated ==
    /\ phase = "loop" /\ turns = MaxTurns /\ End(FALSE)
    /\ UNCHANGED <<usable, offered, turns, ran>>

Fails ==
    /\ phase = "loop" /\ turns < MaxTurns /\ End(FALSE)
    /\ UNCHANGED <<usable, offered, turns, ran>>

Next == Offer \/ Choose \/ Call \/ Final \/ Truncated \/ Fails
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

\* P-CYCLEGRID-01, P-CYCLEGRID-03
OfferedOnlyWhenUsable == phase # "start" => offered = usable
\* P-CYCLEGRID-02, P-CYCLEGRID-04
RunsOnlyWhenOffered == ran > 0 => offered
Bounded == turns <= MaxTurns /\ ran <= MaxTurns
WhatRanIsMirrored == phase = "done" => mirrored = ran
RememberedOnlyWhenSomethingRan == remembered => ran > 0
ReleasedAtTheEnd == phase = "done" <=> ~inflight
StepEnds == <>(~inflight)
=============================================================================
