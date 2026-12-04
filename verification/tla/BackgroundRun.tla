---------------------------- MODULE BackgroundRun ----------------------------
(* The Nous keeps running when the app closes (2026-12-03, D-APP-12).
   apps/nous-mac/Sources/NousMac/AppModel.swift      quit, startBrain, stopBrain, keepAlive, resumeOrLaunch
   apps/nous-mac/Sources/NousMac/BrainRecord.swift   decide
   apps/nous-mac/Sources/NousMac/BrainProcess.swift  start, adopt, stop, detach
   The owner opens and quits the app, presses Start and Stop; the Brain may crash at any time, also while the app
   is closed; another program may take the port while no Brain holds it.
   P-BGRUN-01 (over time): never two Brains for the Nous; never a Brain while another program holds the port; the
   app never stops what it did not start; with "keep running" on, quitting leaves a running Nous running.
   Liveness: while the Nous is meant to run, the app is open and nothing else holds the port, it ends up running. *)
EXTENDS Naturals

CONSTANT MaxEvents

VARIABLES appOpen,   \* the app is running
          brains,    \* Brain processes of this Nous (the property: never more than 1)
          record,    \* brain.run.json exists
          keep,      \* settings.keepBrainRunning
          keepOnQuit,\* settings.keepNousRunningAfterQuit (the owner may change it while the app is open)
          other,     \* another program holds the port
          otherStopped, \* the app ever stopped the other program (must stay FALSE)
          events

vars == <<appOpen, brains, record, keep, keepOnQuit, other, otherStopped, events>>

\* at first there may be a Brain an older app left running with no record (it answers this app's secret)
Init == /\ appOpen = FALSE /\ brains \in 0..1 /\ record = FALSE /\ keep = (brains = 1) /\ keepOnQuit \in BOOLEAN
        /\ other = FALSE /\ otherStopped = FALSE /\ events = 0

Busy == events < MaxEvents
Tick == events' = events + 1

\* resumeOrLaunch: take back a live recorded Brain; restart one an older app left with no record (found on the port,
\* answering this app — its output pipe is dead): stopped, then started, so still one; else start, unless another
\* program holds the port (portTaken: nothing is started)
Resume == IF brains = 1 THEN /\ record' = TRUE /\ UNCHANGED brains
          ELSE IF other THEN UNCHANGED <<brains, record>>
          ELSE /\ brains' = brains + 1 /\ record' = TRUE   \* a start adds a process

Open == /\ Busy /\ ~appOpen /\ appOpen' = TRUE /\ Tick
        /\ IF keep THEN Resume ELSE UNCHANGED <<brains, record>>
        /\ UNCHANGED <<keep, keepOnQuit, other, otherStopped>>

\* quit: detach (the Nous keeps running) or stop it
Quit == /\ Busy /\ appOpen /\ appOpen' = FALSE /\ Tick
        /\ IF keepOnQuit /\ keep /\ brains = 1 THEN UNCHANGED <<brains, record>>
           ELSE /\ brains' = 0 /\ record' = FALSE
        /\ UNCHANGED <<keep, keepOnQuit, other, otherStopped>>

Start == /\ Busy /\ appOpen /\ keep' = TRUE /\ Tick /\ Resume
         /\ UNCHANGED <<appOpen, keepOnQuit, other, otherStopped>>

Stop == /\ Busy /\ appOpen /\ keep' = FALSE /\ brains' = 0 /\ record' = FALSE /\ Tick
        /\ UNCHANGED <<appOpen, keepOnQuit, other, otherStopped>>

Toggle == /\ Busy /\ appOpen /\ keepOnQuit' = ~keepOnQuit /\ Tick
          /\ UNCHANGED <<appOpen, brains, record, keep, other, otherStopped>>

\* the Brain dies; an open app forgets its record (BrainProcess.ended), a closed app cannot
Crash == /\ Busy /\ brains = 1 /\ brains' = 0 /\ Tick
         /\ record' = IF appOpen THEN FALSE ELSE record
         /\ UNCHANGED <<appOpen, keep, keepOnQuit, other, otherStopped>>

\* the app's own retry while the Nous is meant to run (brainFailed → resumeOrLaunch); not counted as an event
Retry == /\ appOpen /\ keep /\ brains = 0 /\ ~other /\ brains' = brains + 1 /\ record' = TRUE
         /\ UNCHANGED <<appOpen, keep, keepOnQuit, other, otherStopped, events>>

\* another program takes or frees the port (only a free port can be taken)
OtherTakes == /\ Busy /\ brains = 0 /\ ~other /\ other' = TRUE /\ Tick
              /\ UNCHANGED <<appOpen, brains, record, keep, keepOnQuit, otherStopped>>
OtherLeaves == /\ Busy /\ other /\ other' = FALSE /\ Tick
               /\ UNCHANGED <<appOpen, brains, record, keep, keepOnQuit, otherStopped>>

Next == Open \/ Quit \/ Start \/ Stop \/ Toggle \/ Crash \/ Retry \/ OtherTakes \/ OtherLeaves

Spec == Init /\ [][Next]_vars /\ WF_vars(Retry)

TypeOK == /\ appOpen \in BOOLEAN /\ brains \in 0..2 /\ record \in BOOLEAN /\ keep \in BOOLEAN
          /\ keepOnQuit \in BOOLEAN /\ other \in BOOLEAN /\ otherStopped \in BOOLEAN /\ events \in 0..MaxEvents

\* never two Brains (a second start would make it 2), never a Brain on a taken port
OneBrain == brains <= 1
NotOnTakenPort == ~(brains = 1 /\ other)
NeverStopsOthers == ~otherStopped

\* with "keep running" on, quitting leaves a running Nous running
QuitKeeps == [][(Quit /\ keepOnQuit /\ keep /\ brains = 1) => brains' = 1]_vars

\* the Nous ends up running while it is meant to, the app is open and the port is free
ComesBack == [](appOpen /\ keep /\ ~other => <>(brains = 1 \/ ~appOpen \/ ~keep \/ other))
=============================================================================
