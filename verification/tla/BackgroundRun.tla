---------------------------- MODULE BackgroundRun ----------------------------
(* The Nous keeps running when the app closes (2026-12-03, D-APP-12).
   apps/nous-mac/Sources/NousMac/AppModel.swift      quit, startBrain, stopBrain, keepAlive, resumeOrLaunch
   apps/nous-mac/Sources/NousMac/BrainRecord.swift   decide
   apps/nous-mac/Sources/NousMac/BrainProcess.swift  start, adopt, stop, detach
   apps/nous-mac/Sources/NousMac/AppLife.swift       next (P-BGRUN-02: the work follows the app, not its window)
   The owner opens and quits the app, presses Start and Stop; the Brain may crash at any time, also while the app
   is closed; another program may take the port while no Brain holds it.
   P-BGRUN-01 (over time): never two Brains for the Nous; never a Brain while another program holds the port; the
   app never stops what it did not start; with "keep running" on, quitting leaves a running Nous running.
   Liveness: while the Nous is meant to run, the app is open and nothing else holds the port, it ends up running.
   P-BGRUN-02: the app may open with no window and the owner may open and close it at any time; the window changes
   nothing above, and quitting obeys the setting with or without a window. *)
EXTENDS Naturals

CONSTANT MaxEvents

VARIABLES appOpen,   \* the app is running
          brains,    \* Brain processes of this Nous (the property: never more than 1)
          record,    \* brain.run.json exists
          keep,      \* settings.keepBrainRunning
          keepOnQuit,\* settings.keepNousRunningAfterQuit (the owner may change it while the app is open)
          other,     \* another program holds the port
          otherStopped, \* the app ever stopped the other program (must stay FALSE)
          events,
          window     \* the app's window is shown

vars == <<appOpen, brains, record, keep, keepOnQuit, other, otherStopped, events, window>>

\* at first there may be a Brain an older app left running with no record (it answers this app's secret)
Init == /\ appOpen = FALSE /\ brains \in 0..1 /\ record = FALSE /\ keep = (brains = 1) /\ keepOnQuit \in BOOLEAN
        /\ other = FALSE /\ otherStopped = FALSE /\ events = 0 /\ window = FALSE

Busy == events < MaxEvents
Tick == events' = events + 1

\* resumeOrLaunch: take back a live recorded Brain; restart one an older app left with no record (found on the port,
\* answering this app — its output pipe is dead): stopped, then started, so still one; else start, unless another
\* program holds the port (portTaken: nothing is started)
Resume == IF brains = 1 THEN /\ record' = TRUE /\ UNCHANGED brains
          ELSE IF other THEN UNCHANGED <<brains, record>>
          ELSE /\ brains' = brains + 1 /\ record' = TRUE   \* a start adds a process

\* the app opens with or without its window (a launch without the "open application" event makes none)
Open == /\ Busy /\ ~appOpen /\ appOpen' = TRUE /\ Tick /\ window' \in BOOLEAN
        /\ IF keep THEN Resume ELSE UNCHANGED <<brains, record>>
        /\ UNCHANGED <<keep, keepOnQuit, other, otherStopped>>

\* quit: detach (the Nous keeps running) or stop it
Quit == /\ Busy /\ appOpen /\ appOpen' = FALSE /\ Tick /\ window' = FALSE
        /\ IF keepOnQuit /\ keep /\ brains = 1 THEN UNCHANGED <<brains, record>>
           ELSE /\ brains' = 0 /\ record' = FALSE
        /\ UNCHANGED <<keep, keepOnQuit, other, otherStopped>>

Start == /\ Busy /\ appOpen /\ keep' = TRUE /\ Tick /\ Resume
         /\ UNCHANGED <<appOpen, keepOnQuit, other, otherStopped, window>>

Stop == /\ Busy /\ appOpen /\ keep' = FALSE /\ brains' = 0 /\ record' = FALSE /\ Tick
        /\ UNCHANGED <<appOpen, keepOnQuit, other, otherStopped, window>>

Toggle == /\ Busy /\ appOpen /\ keepOnQuit' = ~keepOnQuit /\ Tick
          /\ UNCHANGED <<appOpen, brains, record, keep, other, otherStopped, window>>

\* the Brain dies; an open app forgets its record (BrainProcess.ended), a closed app cannot
Crash == /\ Busy /\ brains = 1 /\ brains' = 0 /\ Tick
         /\ record' = IF appOpen THEN FALSE ELSE record
         /\ UNCHANGED <<appOpen, keep, keepOnQuit, other, otherStopped, window>>

\* the app's own retry while the Nous is meant to run (brainFailed → resumeOrLaunch); not counted as an event
Retry == /\ appOpen /\ keep /\ brains = 0 /\ ~other /\ brains' = brains + 1 /\ record' = TRUE
         /\ UNCHANGED <<appOpen, keep, keepOnQuit, other, otherStopped, events, window>>

\* another program takes or frees the port (only a free port can be taken)
OtherTakes == /\ Busy /\ brains = 0 /\ ~other /\ other' = TRUE /\ Tick
              /\ UNCHANGED <<appOpen, brains, record, keep, keepOnQuit, otherStopped, window>>
OtherLeaves == /\ Busy /\ other /\ other' = FALSE /\ Tick
               /\ UNCHANGED <<appOpen, brains, record, keep, keepOnQuit, otherStopped, window>>

\* the owner opens or closes the window while the app runs
ShowWindow == /\ Busy /\ appOpen /\ window' = ~window /\ Tick
              /\ UNCHANGED <<appOpen, brains, record, keep, keepOnQuit, other, otherStopped>>

Next == Open \/ Quit \/ Start \/ Stop \/ Toggle \/ Crash \/ Retry \/ OtherTakes \/ OtherLeaves \/ ShowWindow

Spec == Init /\ [][Next]_vars /\ WF_vars(Retry)

TypeOK == /\ appOpen \in BOOLEAN /\ brains \in 0..2 /\ record \in BOOLEAN /\ keep \in BOOLEAN
          /\ keepOnQuit \in BOOLEAN /\ other \in BOOLEAN /\ otherStopped \in BOOLEAN /\ events \in 0..MaxEvents
          /\ window \in BOOLEAN /\ (window => appOpen)

\* never two Brains (a second start would make it 2), never a Brain on a taken port
OneBrain == brains <= 1
NotOnTakenPort == ~(brains = 1 /\ other)
NeverStopsOthers == ~otherStopped

\* with "keep running" on, quitting leaves a running Nous running
QuitKeeps == [][(Quit /\ keepOnQuit /\ keep /\ brains = 1) => brains' = 1]_vars

\* P-BGRUN-02: with "keep running" off (or nothing running), quitting stops the Nous, window or not
QuitStops == [][(Quit /\ ~(keepOnQuit /\ keep /\ brains = 1)) => brains' = 0]_vars

\* the Nous ends up running while it is meant to, the app is open and the port is free (window or not)
ComesBack == [](appOpen /\ keep /\ ~other => <>(brains = 1 \/ ~appOpen \/ ~keep \/ other))
=============================================================================
