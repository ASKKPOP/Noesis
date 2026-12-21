---- MODULE Stage0DockerIdentity ----
EXTENDS Naturals
(* P-GRIDPROOF-03: 0 = classic/missing descriptor, 1 = manifest/exact descriptor, 2 = foreign. *)
VARIABLES mode, containerDescriptor, imageDescriptor, repo, accepted
vars == <<mode,containerDescriptor,imageDescriptor,repo,accepted>>
Init == /\ mode=2 /\ containerDescriptor=2 /\ imageDescriptor=2 /\ repo=FALSE /\ accepted=FALSE
Observe == /\ mode' \in 0..2 /\ containerDescriptor' \in 0..2 /\ imageDescriptor' \in 0..2 /\ repo' \in BOOLEAN
           /\ accepted'=(repo' /\ ((mode'=0 /\ containerDescriptor'<=1 /\ imageDescriptor'<=1) \/ (mode'=1 /\ containerDescriptor'=1 /\ imageDescriptor'=1)))
Spec == Init /\ [][Observe]_vars
ExactIdentity == accepted => repo /\ ((mode=0 /\ containerDescriptor<=1 /\ imageDescriptor<=1) \/ (mode=1 /\ containerDescriptor=1 /\ imageDescriptor=1))
====
