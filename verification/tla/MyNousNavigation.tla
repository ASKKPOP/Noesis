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
Next == (\E destination \in Destinations : Select(destination)) \/ ReturnToMyNous

TypeOK == /\ pane \in Panes
          /\ detail \in Details
          /\ selected \in Destinations \cup {"none"}

\* P-MYNAV-01. Selecting Chat leaves My Nous, and reselecting My Nous clears any detail.
SelectedPane == selected # "none" => (pane = selected /\ detail = "none")
=============================================================================
