----------------------------- MODULE WalletQR -----------------------------
(* P-WALLETQR-02, P-WALLETQR-04. Connect Wallet inside the Nous Mac app by QR code (D-APP-17), 2026-12-09.
   apps/nous-mac/Sources/NousMac/GridAccount.swift   connectWalletByQR, runQR, cancelWalletQR
   A run opens a connection offer (the QR code), waits for a wallet, has it sign the Grid's sign-in
   message and sends the signature to the Grid. The wallet and the Grid answer yes or no at every step,
   in any order with: the person closing the panel (Cancel), the five-minute limit (Timeout), and a new
   run started after a cancelled one that has not wound down yet.
   P-WALLETQR-02: a session is kept only when the Grid accepted a run's signature.
   P-WALLETQR-04: the panel shows a step only of the run it started last and never a cancelled run's;
   at most one run is live and not cancelled; every run ends with its wallet connection closed. *)
EXTENDS Integers, FiniteSets

CONSTANTS MaxRuns

VARIABLES phase, cancelled, ranOut, accepted, current, qr, session, next

vars == <<phase, cancelled, ranOut, accepted, current, qr, session, next>>

Runs == 1..MaxRuns
Live == {"preparing", "scan", "approve", "checking"}
Busy == Live
After == [preparing |-> "scan", scan |-> "approve", approve |-> "checking"]

Init ==
    /\ phase = [f \in Runs |-> "none"] /\ cancelled = [f \in Runs |-> FALSE] /\ ranOut = [f \in Runs |-> FALSE]
    /\ accepted = [f \in Runs |-> FALSE] /\ current = 0 /\ qr = "idle" /\ session = FALSE /\ next = 1

\* connectWalletByQR: nothing while a run shows.
Start(f) ==
    /\ f = next /\ qr \notin Busy
    /\ phase' = [phase EXCEPT ![f] = "preparing"] /\ qr' = "preparing" /\ current' = f /\ next' = next + 1
    /\ UNCHANGED <<cancelled, ranOut, accepted, session>>

\* The offer opened, a wallet took it, the wallet signed: yes or no. A cancelled run ends and writes nothing.
Step(f, yes) ==
    /\ phase[f] \in {"preparing", "scan", "approve"}
    /\ IF cancelled[f] THEN phase' = [phase EXCEPT ![f] = "ended"] /\ UNCHANGED qr
       ELSE IF yes THEN phase' = [phase EXCEPT ![f] = After[phase[f]]] /\ qr' = After[phase[f]]
       ELSE phase' = [phase EXCEPT ![f] = "ended"] /\ qr' = "failed"
    /\ UNCHANGED <<cancelled, ranOut, accepted, current, session, next>>

\* The Grid checked the signature. Its yes is kept even if the run was cancelled meanwhile: the Grid
\* started the session. The run writes the panel only on a no, and only while not cancelled.
GridAnswer(f, yes) ==
    /\ phase[f] = "checking"
    /\ phase' = [phase EXCEPT ![f] = "ended"]
    /\ accepted' = [accepted EXCEPT ![f] = yes]
    /\ session' = (session \/ yes)
    /\ qr' = IF ~yes /\ ~cancelled[f] THEN "failed" ELSE qr
    /\ UNCHANGED <<cancelled, ranOut, current, next>>

\* cancelWalletQR.
Cancel ==
    /\ cancelled' = [f \in Runs |-> cancelled[f] \/ f = current]
    /\ current' = 0 /\ qr' = "idle"
    /\ UNCHANGED <<phase, ranOut, accepted, session, next>>

\* The five-minute limit: the run is cancelled, the panel still names it.
Timeout(f) ==
    /\ phase[f] \in Live /\ ~cancelled[f]
    /\ cancelled' = [cancelled EXCEPT ![f] = TRUE] /\ ranOut' = [ranOut EXCEPT ![f] = TRUE]
    /\ UNCHANGED <<phase, accepted, current, qr, session, next>>

\* After the run: it settles the panel only if the panel still names it; then the connection is closed.
Settle(f) ==
    /\ phase[f] = "ended"
    /\ phase' = [phase EXCEPT ![f] = "settled"]
    /\ IF current = f
         THEN /\ current' = 0
              /\ qr' = IF accepted[f] THEN "idle"
                       ELSE IF qr \in Busy THEN (IF ranOut[f] THEN "failed" ELSE "idle") ELSE qr
         ELSE UNCHANGED <<current, qr>>
    /\ UNCHANGED <<cancelled, ranOut, accepted, session, next>>

Close(f) ==
    /\ phase[f] = "settled" /\ phase' = [phase EXCEPT ![f] = "closed"]
    /\ UNCHANGED <<cancelled, ranOut, accepted, current, qr, session, next>>

Next ==
    \/ \E f \in Runs : Start(f) \/ Timeout(f) \/ Settle(f) \/ Close(f)
    \/ \E f \in Runs, yes \in BOOLEAN : Step(f, yes) \/ GridAnswer(f, yes)
    \/ Cancel

\* A run's steps come back or the limit passes; the wind-down always runs.
Fair == \A f \in Runs : WF_vars(Timeout(f)) /\ WF_vars(Settle(f)) /\ WF_vars(Close(f))
                        /\ WF_vars(\E yes \in BOOLEAN : cancelled[f] /\ (Step(f, yes) \/ GridAnswer(f, yes)))

Spec == Init /\ [][Next]_vars /\ Fair

TypeOK ==
    /\ phase \in [Runs -> {"none", "preparing", "scan", "approve", "checking", "ended", "settled", "closed"}]
    /\ current \in 0..MaxRuns /\ next \in 1..MaxRuns + 1
    /\ qr \in {"idle", "preparing", "scan", "approve", "checking", "failed"}

\* P-WALLETQR-02
KeptOnlyIfAccepted == session => \E f \in Runs : accepted[f]
AcceptedOnlyAfterEveryStep == \A f \in Runs : accepted[f] => phase[f] \in {"ended", "settled", "closed"}
\* P-WALLETQR-04
ShowsTheCurrentRun ==
    qr \in Busy => /\ current # 0
                   /\ \/ phase[current] = qr
                      \/ cancelled[current] /\ ranOut[current]
                      \/ phase[current] = "ended" /\ accepted[current]
NeverACancelledRunsStep == \A f \in Runs : (cancelled[f] /\ ~ranOut[f]) => current # f
OneLiveRun == Cardinality({f \in Runs : phase[f] \in Live /\ ~cancelled[f]}) <= 1
EveryRunCloses == \A f \in Runs : (phase[f] # "none") ~> (phase[f] = "closed")
=============================================================================
