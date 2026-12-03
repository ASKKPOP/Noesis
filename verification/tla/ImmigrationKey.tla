---------------------------- MODULE ImmigrationKey ----------------------------
(***************************************************************************)
(* Model of the immigration key's first boot (P-IMMKEY-01/02):             *)
(*                                                                         *)
(*   grid/src/immigration/pass.ts      loadOrCreateImmigrationKey          *)
(*                                                                         *)
(* Several Grid processes start at once and each loads the key, or makes   *)
(* one when there is none:                                                 *)
(*                                                                         *)
(*   Read(p)       read the key file: a whole key -> use it (done); no     *)
(*                 file -> make a key; anything else is a failed boot      *)
(*   WriteTmp(p)   write the new key to the process's own temp file, then  *)
(*   Flush(p)      flush it (the temp file is whole)                       *)
(*   Link(p)       link the temp file in as the key file: atomic, and      *)
(*                 refused (EEXIST) when there is one -> read again        *)
(*   Crash(p)      the process stops anywhere (its temp file stays)        *)
(*                                                                         *)
(* OldWay = TRUE models the code before the fix: create the key file empty *)
(* ('wx'), then write its bytes, so a reader can see it empty (the flaky   *)
(* pass-not-session test). TLC finds NoPartialRead broken there.           *)
(*                                                                         *)
(* P-IMMKEY-01  no read ever sees a partial key file; every process that   *)
(*              finishes holds the one key in the file.                    *)
(* P-IMMKEY-02  once the key file holds a key it never changes; a crashed  *)
(*              writer leaves no partial key file (the next boot can make  *)
(*              one).                                                      *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Procs, OldWay

\* A key is named by the process that made it. The file: "none", "partial" or a whole key.
None == "none"
Partial == "partial"

VARIABLES
    file,     \* the key file
    pc,       \* each process: "read", "make", "flush", "link", "fill", "done", "failed", "crashed"
    holds,    \* the key each process ended with, or None
    sawPart   \* history: some read saw a partial file

vars == <<file, pc, holds, sawPart>>

Init == file = None /\ pc = [p \in Procs |-> "read"] /\ holds = [p \in Procs |-> None] /\ sawPart = FALSE

Read(p) ==
    /\ pc[p] = "read"
    /\ IF file = None THEN pc' = [pc EXCEPT ![p] = "make"] /\ UNCHANGED <<holds, sawPart>>
       ELSE IF file = Partial THEN pc' = [pc EXCEPT ![p] = "failed"] /\ sawPart' = TRUE /\ UNCHANGED holds
       ELSE pc' = [pc EXCEPT ![p] = "done"] /\ holds' = [holds EXCEPT ![p] = file] /\ UNCHANGED sawPart
    /\ UNCHANGED file

\* The fix: temp file written and flushed (its own, invisible to readers), then linked in.
WriteTmp(p) == ~OldWay /\ pc[p] = "make" /\ pc' = [pc EXCEPT ![p] = "flush"] /\ UNCHANGED <<file, holds, sawPart>>
Flush(p) == ~OldWay /\ pc[p] = "flush" /\ pc' = [pc EXCEPT ![p] = "link"] /\ UNCHANGED <<file, holds, sawPart>>
Link(p) ==
    /\ ~OldWay /\ pc[p] = "link"
    /\ IF file = None
         THEN file' = p /\ pc' = [pc EXCEPT ![p] = "done"] /\ holds' = [holds EXCEPT ![p] = p]
         ELSE pc' = [pc EXCEPT ![p] = "read"] /\ UNCHANGED <<file, holds>>   \* EEXIST: read again
    /\ UNCHANGED sawPart

\* The old code: create the file empty ('wx'), then fill it.
Create(p) ==
    /\ OldWay /\ pc[p] = "make"
    /\ IF file = None
         THEN file' = Partial /\ pc' = [pc EXCEPT ![p] = "fill"]
         ELSE pc' = [pc EXCEPT ![p] = "read"] /\ UNCHANGED file
    /\ UNCHANGED <<holds, sawPart>>
Fill(p) ==
    /\ OldWay /\ pc[p] = "fill"
    /\ file' = p /\ pc' = [pc EXCEPT ![p] = "done"] /\ holds' = [holds EXCEPT ![p] = p]
    /\ UNCHANGED sawPart

Crash(p) == pc[p] \notin {"done", "failed", "crashed"} /\ pc' = [pc EXCEPT ![p] = "crashed"] /\ UNCHANGED <<file, holds, sawPart>>

\* Every process has finished (done, failed or crashed): nothing more happens.
Stopped == \A p \in Procs : pc[p] \in {"done", "failed", "crashed"}

Next == (\E p \in Procs : Read(p) \/ WriteTmp(p) \/ Flush(p) \/ Link(p) \/ Create(p) \/ Fill(p) \/ Crash(p))
        \/ (Stopped /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ file \in Procs \cup {None, Partial}
    /\ pc \in [Procs -> {"read", "make", "flush", "link", "fill", "done", "failed", "crashed"}]
    /\ holds \in [Procs -> Procs \cup {None}]

\* P-IMMKEY-01
NoPartialRead == ~sawPart /\ \A p \in Procs : pc[p] # "failed"
OneKey == \A p \in Procs : pc[p] = "done" => holds[p] = file
\* P-IMMKEY-02: the file is never partial (with the fix), so a crash never leaves a truncated key
NeverPartialFile == file # Partial
KeyNeverChanges == [][(file \in Procs) => (file' = file)]_vars
=============================================================================
