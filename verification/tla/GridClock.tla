----------------------------- MODULE GridClock -----------------------------
(* A Rust Brain on a Grid follows the Grid's clock (port piece P3a, 2026-12-04).
   brain-rs/server/src/grid.rs   GridLink.read_clock, spawn_loops
   brain-rs/server/src/env.rs    own clock off on a Grid
   The Grid's clock advances, pauses or restarts (back to 0) at any moment; each read by the Brain
   succeeds (a valid tick), fails (an error) or gets an unreadable answer.
   P-GRIDJOIN-01: the Brain's tick is always the tick of its last successful read (-1 before any),
   so always a value the Grid reported; it never runs a clock of its own. *)
EXTENDS Integers

CONSTANTS MaxTick, MaxReads

VARIABLES grid, brain, lastRead, reads, reported

vars == <<grid, brain, lastRead, reads, reported>>

Init == grid = 0 /\ brain = -1 /\ lastRead = -1 /\ reads = 0 /\ reported = {}

Advance == grid < MaxTick /\ grid' = grid + 1 /\ UNCHANGED <<brain, lastRead, reads, reported>>
Restart == grid' = 0 /\ UNCHANGED <<brain, lastRead, reads, reported>>

\* A read that succeeds: the Brain takes the Grid's tick.
ReadOk == reads < MaxReads /\ brain' = grid /\ lastRead' = grid /\ reads' = reads + 1
          /\ reported' = reported \cup {grid} /\ UNCHANGED grid
\* A read that fails or is unreadable: nothing changes but the count.
ReadFail == reads < MaxReads /\ reads' = reads + 1 /\ UNCHANGED <<grid, brain, lastRead, reported>>

Next == Advance \/ Restart \/ ReadOk \/ ReadFail

Spec == Init /\ [][Next]_vars

TypeOK == grid \in 0..MaxTick /\ brain \in -1..MaxTick /\ reads \in 0..MaxReads
\* The tick is the last successful read's, and so always one the Grid reported.
TickIsLastRead == brain = lastRead
NeverInvented == brain = -1 \/ brain \in reported
=============================================================================
