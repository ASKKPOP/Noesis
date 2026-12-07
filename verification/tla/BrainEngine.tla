---------------------------- MODULE BrainEngine ----------------------------
(* The Nous Mac app choosing and keeping its Brain (port piece P1 step 3, D-V3-42).
   apps/nous-mac/Sources/NousMac/BrainLaunch.swift  BrainLaunch.command, needsPythonInstall
   apps/nous-mac/Sources/NousMac/AppModel.swift     startBrain, keepAlive, brainExited, brainFailed
   The owner switches the engine and the "joins the Grid" setting at any time, presses Start and
   Stop; the Brain exits at any time and the app starts it again while it is meant to run.
   P-BRAINENG-01: the engine is the owner's choice at start; a running Brain keeps its engine.
   P-BRAINENG-02 (revised 2026-12-04, port piece P3a, operator "Rust Brain joins Grid"): the Rust
     Brain never runs without the program; a Brain that starts is on the Grid exactly when the Nous
     joins one; a refused start is shown and retried, never started.
   P-BRAINENG-05 (2026-12-06, operator "only use Rust brain"): the Python Brain never runs. The engine
     setting may still read "python" (a file saved earlier, or edited by hand); such a start is
     refused and shown, never started.
   Liveness: while the Brain is meant to run and the settings allow it, it ends up running. *)
EXTENDS Naturals

CONSTANT MaxEvents

VARIABLES engine, joins, keep, running, runEngine, runJoins, problem, events,
          HasRustProgram  \* whether this copy of the app has the program inside (fixed for its life)

vars == <<engine, joins, keep, running, runEngine, runJoins, problem, events, HasRustProgram>>

Engines == {"python", "rust"}

\* BrainLaunch.command: may this start go ahead?
Allowed(e, j) == e = "rust" /\ HasRustProgram

Init == /\ engine \in Engines /\ joins \in BOOLEAN /\ keep = FALSE /\ running = FALSE
        /\ runEngine = "python" /\ runJoins = FALSE /\ problem = FALSE /\ events = 0
        /\ HasRustProgram \in BOOLEAN

Tick == events' = events + 1 /\ UNCHANGED HasRustProgram
Busy == events < MaxEvents

\* The owner's settings change; a running Brain is not touched (applies at the next start).
SetEngine == Busy /\ \E e \in Engines : engine' = e /\ Tick
    /\ UNCHANGED <<joins, keep, running, runEngine, runJoins, problem>>
SetJoins == Busy /\ \E j \in BOOLEAN : joins' = j /\ Tick
    /\ UNCHANGED <<engine, keep, running, runEngine, runJoins, problem>>

\* A launch: started with the settings as they are now, or refused and the reason shown.
Launch == IF Allowed(engine, joins)
          THEN running' = TRUE /\ runEngine' = engine /\ runJoins' = joins /\ problem' = FALSE
          ELSE running' = FALSE /\ problem' = TRUE /\ UNCHANGED <<runEngine, runJoins>>

\* Start: a refused start leaves the Brain stopped (keepBrainRunning stays off).
Start == Busy /\ ~running /\ ~keep /\ Tick /\ Launch /\ keep' = Allowed(engine, joins)
    /\ UNCHANGED <<engine, joins>>
Stop == Busy /\ keep /\ Tick /\ keep' = FALSE /\ running' = FALSE /\ problem' = FALSE
    /\ UNCHANGED <<engine, joins, runEngine, runJoins>>
\* The Brain process ends by itself.
Exit == Busy /\ running /\ Tick /\ running' = FALSE /\ UNCHANGED <<engine, joins, keep, runEngine, runJoins, problem>>
\* brainExited / brainFailed: while it is meant to run, try again (not counted: the app never gives up).
Retry == keep /\ ~running /\ Launch /\ UNCHANGED <<engine, joins, keep, events, HasRustProgram>>

Next == SetEngine \/ SetJoins \/ Start \/ Stop \/ Exit \/ Retry
Spec == Init /\ [][Next]_vars /\ WF_vars(Retry)

TypeOK == engine \in Engines /\ joins \in BOOLEAN /\ keep \in BOOLEAN /\ running \in BOOLEAN
          /\ runEngine \in Engines /\ runJoins \in BOOLEAN /\ problem \in BOOLEAN /\ events \in 0..MaxEvents

\* P-BRAINENG-02: never the Rust Brain without the program; on the Grid exactly when the Nous joins one
\* (runJoins is set from the setting at each start; see Launch).
RustNeedsProgram == running /\ runEngine = "rust" => HasRustProgram
\* P-BRAINENG-05: whatever the engine setting reads, nothing but the Rust Brain ever runs.
NoPython == running => runEngine = "rust"
\* A refused start is shown and nothing runs.
RefusalShown == problem => ~running

\* P-BRAINENG-01: while meant to run and allowed, the Brain ends up running (once the owner stops changing things).
ComesBack == [](keep /\ Allowed(engine, joins) /\ events = MaxEvents => <>running)
=============================================================================
