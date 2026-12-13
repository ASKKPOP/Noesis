---- MODULE MacStationMap ----
\* P-APPMAP-05: the embedded renderer stays Three.js across camera choices and viewer reloads.
VARIABLES renderer, grid, camera, viewerCamera
Vars == <<renderer, grid, camera, viewerCamera>>
Grids == {"genesis", "moon", "mars"}
GenesisCameras == {"overview", "spine", "earth", "wing"}
View(g, c) == IF g = "genesis" THEN c ELSE g

Init ==
    /\ renderer = "three"
    /\ grid = "genesis"
    /\ camera = "earth"
    /\ viewerCamera = "earth"

PickGrid(g) ==
    /\ grid' = g
    /\ camera' = IF g = "genesis" THEN "earth" ELSE camera
    /\ viewerCamera' = View(grid', camera')
    /\ UNCHANGED renderer

PickCamera(c) ==
    /\ grid' = "genesis"
    /\ camera' = c
    /\ viewerCamera' = c
    /\ UNCHANGED renderer

Reload ==
    /\ viewerCamera' = View(grid, camera)
    /\ UNCHANGED <<renderer, grid, camera>>

Next == (\E g \in Grids: PickGrid(g)) \/ (\E c \in GenesisCameras: PickCamera(c)) \/ Reload
Spec == Init /\ [][Next]_Vars
DesktopView == renderer = "three" /\ viewerCamera = View(grid, camera)
OpeningView == grid = "genesis" /\ camera = "earth" /\ viewerCamera = "earth"
Opening == Init => OpeningView
====
