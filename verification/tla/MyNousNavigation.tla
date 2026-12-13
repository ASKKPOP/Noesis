------------------------- MODULE MyNousNavigation -------------------------
CONSTANTS Destinations, OtherPanes
VARIABLES pane, detail, selected

Panes == Destinations \cup OtherPanes
Details == Panes \cup {"none"}

Init == /\ pane = "myNous"
        /\ detail \in Details
        /\ selected = "none"

Select(destination) ==
    /\ pane = "myNous"
    /\ detail' = "none"
    /\ pane' = destination
    /\ selected' = destination

ReturnToMyNous == /\ pane' = "myNous"
                  /\ detail' \in Details
                  /\ selected' = "none"

Back == /\ pane \in Destinations \ {"myNous"}
        /\ pane' = "myNous"
        /\ detail' = "none"
        /\ selected' = "myNous"

Next == (\E destination \in Destinations : Select(destination))
        \/ ReturnToMyNous
        \/ Back
        \/ (\E destination \in OtherPanes :
               /\ pane' = destination
               /\ detail' = "none"
               /\ selected' = "none")

TypeOK == /\ pane \in Panes
          /\ detail \in Details
          /\ selected \in Destinations \cup {"none"}

\* P-MYNAV-01. Each shortcut opens its pane, and reselecting My Nous clears any detail.
SelectedPane == selected # "none" => (pane = selected /\ detail = "none")

\* P-MYNAV-02. Back is offered only on a toolbar destination below the overview.
BackAvailability == (ENABLED Back) <=> (pane \in Destinations /\ pane # "myNous")
=============================================================================
