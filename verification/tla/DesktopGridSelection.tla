------------------------- MODULE DesktopGridSelection -------------------------
CONSTANTS Grids, Built, Screens
VARIABLES grid, lastChoice, screen

Init == /\ grid = Built
        /\ lastChoice = Built
        /\ screen = "home"

Select(choice) == /\ grid' = choice
                  /\ lastChoice' = choice
                  /\ UNCHANGED screen

Navigate(destination) == /\ screen' = destination
                         /\ UNCHANGED <<grid, lastChoice>>

Next == (\E choice \in Grids : Select(choice)) \/
        (\E destination \in Screens : Navigate(destination))

TypeOK == /\ grid \in Grids
          /\ lastChoice \in Grids
          /\ screen \in Screens

OpenCivicSections == screen = "explorer" /\ grid = Built

\* P-MACGRID-01: Navigation preserves the last selected Grid; only Genesis opens civic sections.
LastSelection == grid = lastChoice
CivicSections == OpenCivicSections <=> (screen = "explorer" /\ lastChoice = Built)
=============================================================================
