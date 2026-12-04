------------------------------- MODULE Enroll -------------------------------
(* A Brain joining a Grid, and the Mac app that keeps it running (operator 2026-12-02 fix).
   brain/src/noesis_brain/wire/enrollment.py  enroll / classify / _register_token
   brain-rs/server/src/grid.rs                 enroll_with (the Rust port, P2; same loop)
   brain/src/noesis_brain/__main__.py          EnrollmentError -> GRID_REFUSED line, exit 78
   apps/nous-mac/Sources/NousMac/AppModel.swift brainExited + BrainExit.refusal
   Every Grid answer is chosen freely: approval pending, busy (429/5xx), unreachable, issued,
   refused. P-ENROLL-02: only a refusal ends the Brain; the app restarts every other exit and
   never restarts after a refusal; the Brain runs on the Grid only with an issued Civic-DID and
   a registered key. *)
EXTENDS Naturals

CONSTANT MaxOps

Answers == {"pending", "busy", "down", "issued", "refused"}
TokenAnswers == {"ok", "busy", "down", "refused"}

VARIABLES
    brain,      \* "asking" | "registering" | "running" | "exited" | "stopped"
    exitCode,   \* 0 | 78 | 1 (any other crash)
    issued,     \* the Grid issued a Civic-DID
    keyOk,      \* the Grid accepted the Brain's token key
    refusedSeen,\* the last Grid answer was a refusal
    keep,       \* the app keeps the Brain running (keepBrainRunning)
    ops

vars == <<brain, exitCode, issued, keyOk, refusedSeen, keep, ops>>

TypeOK ==
    /\ brain \in {"asking", "registering", "running", "exited", "stopped"}
    /\ exitCode \in {0, 1, 78}
    /\ issued \in BOOLEAN /\ keyOk \in BOOLEAN /\ refusedSeen \in BOOLEAN /\ keep \in BOOLEAN
    /\ ops \in 0..MaxOps

Init == brain = "asking" /\ exitCode = 0 /\ issued = FALSE /\ keyOk = FALSE
        /\ refusedSeen = FALSE /\ keep = TRUE /\ ops = 0

Tick == ops < MaxOps /\ ops' = ops + 1

\* enroll(): one civic-did request
Ask(a) == brain = "asking" /\ Tick /\ UNCHANGED <<keep, keyOk>> /\
    CASE a \in {"pending", "busy", "down"} -> UNCHANGED <<brain, exitCode, issued, refusedSeen>>
      [] a = "issued"  -> brain' = "registering" /\ issued' = TRUE /\ UNCHANGED <<exitCode, refusedSeen>>
      [] a = "refused" -> brain' = "exited" /\ exitCode' = 78 /\ refusedSeen' = TRUE /\ UNCHANGED issued

\* _register_token(): waits on busy/down, ends on refusal
Register(a) == brain = "registering" /\ Tick /\ UNCHANGED <<keep, issued>> /\
    CASE a \in {"busy", "down"} -> UNCHANGED <<brain, exitCode, keyOk, refusedSeen>>
      [] a = "ok"      -> brain' = "running" /\ keyOk' = TRUE /\ UNCHANGED <<exitCode, refusedSeen>>
      [] a = "refused" -> brain' = "exited" /\ exitCode' = 78 /\ refusedSeen' = TRUE /\ UNCHANGED keyOk

\* Anything else can kill the Brain (a bug, the model server, the OS): not code 78.
Crash == brain \in {"asking", "registering", "running"} /\ Tick
    /\ brain' = "exited" /\ exitCode' = 1 /\ refusedSeen' = FALSE /\ UNCHANGED <<issued, keyOk, keep>>

\* AppModel.brainExited: code 78 -> stop and say why; anything else -> start again.
AppSeesExit == brain = "exited" /\ keep /\ Tick /\ UNCHANGED <<issued, keyOk, refusedSeen>> /\
    IF exitCode = 78
    THEN brain' = "stopped" /\ keep' = FALSE /\ UNCHANGED exitCode
    ELSE brain' = (IF issued /\ keyOk THEN "running" ELSE "asking") /\ exitCode' = 0 /\ UNCHANGED keep

\* The person presses Start again (after fixing the registration or turning the Grid off).
UserStart == brain = "stopped" /\ Tick /\ brain' = "asking" /\ keep' = TRUE /\ exitCode' = 0
    /\ refusedSeen' = FALSE /\ UNCHANGED <<issued, keyOk>>

Next == \/ \E a \in Answers : Ask(a)
        \/ \E a \in TokenAnswers : Register(a)
        \/ Crash \/ AppSeesExit \/ UserStart

Spec == Init /\ [][Next]_vars

\* Running on the Grid only with an issued Civic-DID and an accepted key.
RunsOnlyWhenEnrolled == brain = "running" => issued /\ keyOk
\* The Brain exits with 78 only after the Grid refused it.
RefusedExitOnlyOnRefusal == exitCode = 78 => refusedSeen
\* After a refusal the app has stopped (or is about to look), never asking the Grid again by itself.
StoppedMeansNotKept == brain = "stopped" => ~keep
\* Waiting answers never end the Brain.
WaitsNeverExit == [][\A a \in {"pending", "busy", "down"} : Ask(a) => brain' = "asking"]_vars
\* The app never restarts a Brain the Grid refused: from exited/78 the only app step is to stop.
NoRestartAfterRefusal == [][(brain = "exited" /\ exitCode = 78 /\ brain' # "exited") => brain' = "stopped"]_vars
=============================================================================
