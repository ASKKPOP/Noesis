---- MODULE Stage0DockerObservation ----
EXTENDS Naturals, Sequences, FiniteSets
(* P-GRIDPROOF-04. One daemon list of length <=2, with duplicate entries allowed,
   plus an abstract equality bit for all other observed fields. *)
Items == 0..2
Lists == {<<>>} \cup {<<a>> : a \in Items} \cup {<<a,b>> : a,b \in Items}
Sorted(s) == IF Len(s)=2 THEN IF s[1]>s[2] THEN <<s[2],s[1]>> ELSE s ELSE s
Count(s,x) == Cardinality({i \in 1..Len(s): s[i]=x})
SameMembers(a,b) == \A x \in Items: Count(a,x)=Count(b,x)
VARIABLES before,after,otherEqual,accepted
vars == <<before,after,otherEqual,accepted>>
Init == /\ before = <<>> /\ after = <<>> /\ otherEqual=FALSE /\ accepted=FALSE
Observe == /\ before' \in Lists /\ after' \in Lists /\ otherEqual' \in BOOLEAN
           /\ accepted'=(otherEqual' /\ Sorted(before')=Sorted(after'))
Spec == Init /\ [][Observe]_vars
ExactObservation == accepted <=> (otherEqual /\ SameMembers(before,after))
====
