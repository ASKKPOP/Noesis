-------------------------- MODULE ConnectorSwitch --------------------------
(* P-CONNSET-01..03: switching a connector on or off from chat (D-MIND-16), 2026-12-07.
   brain/src/noesis_brain/tools/own.py, brain-rs/server/src/own_tools.rs   my_settings_set
   brain-rs/src/mcp.rs                                                    switched_on
   apps/nous-mac/Sources/NousMac/Connectors.swift                          switching
   The owner's file holds a fixed set of connectors, each on or off. In chat the Nous may ask about one;
   the next turn confirms or drops it. The owner may also switch one in the app at any time, also between
   the question and the answer. The app applies a confirmed change and restarts the Brain, which then
   runs what the file says. *)
EXTENDS Integers, FiniteSets

CONSTANTS Names, Strangers, MaxSteps

VARIABLES file, running, pending, by, steps   \* by: who took the last step

vars == <<file, running, pending, by, steps>>
None == <<"none", FALSE>>
OnSet == {n \in Names : file[n]}

Init ==
    /\ file \in [Names -> BOOLEAN]
    /\ running = {n \in Names : file[n]}
    /\ pending = None /\ by = "start" /\ steps = 0

\* my_settings_set: only a connector of the file, and only to its other state.
Ask(n, on) ==
    /\ n \in Names /\ file[n] # on
    /\ pending' = <<n, on>> /\ by' = "chat"
    /\ UNCHANGED <<file, running>>

\* The owner's yes: the app writes that one switch and restarts the Brain.
Yes ==
    /\ pending # None
    /\ file' = [file EXCEPT ![pending[1]] = pending[2]]
    /\ running' = {n \in Names : file'[n]}
    /\ by' = "yes" /\ pending' = None

Other == pending' = None /\ by' = "chat" /\ UNCHANGED <<file, running>>

\* The owner changes a switch in the app; it applies at the next start.
Owner(n) == file' = [file EXCEPT ![n] = ~@] /\ by' = "owner" /\ UNCHANGED <<running, pending>>

Next ==
    /\ steps < MaxSteps /\ steps' = steps + 1
    /\ \/ \E n \in Names \cup Strangers, on \in BOOLEAN : Ask(n, on)
       \/ Yes \/ Other
       \/ \E n \in Names : Owner(n)

Spec == Init /\ [][Next]_vars

TypeOK == file \in [Names -> BOOLEAN] /\ running \subseteq Names
\* P-CONNSET-01: only a connector of the file is ever asked about.
OnlySetUp == pending # None => pending[1] \in Names
\* P-CONNSET-02: right after a confirmed change the Brain runs exactly the connectors that are on.
RunsWhatIsOn == by = "yes" => running = {n \in Names : file[n]}
\* P-CONNSET-03: besides the owner's own hand, a switch changes only on the yes, and only the asked one.
OnlyTheAskedOne ==
    [][\A n \in Names : (by' # "owner" /\ file'[n] # file[n])
          => (by' = "yes" /\ pending # None /\ pending[1] = n /\ file'[n] = pending[2])]_vars
=============================================================================
