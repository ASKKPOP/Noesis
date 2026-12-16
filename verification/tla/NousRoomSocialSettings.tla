---- MODULE NousRoomSocialSettings ----
EXTENDS Naturals
CONSTANTS A, B, MaxRevision, Version
Actors == {A,B}
VARIABLES settings, room, state, sender, acceptedBy, offerProof, acceptProof
vars == <<settings,room,state,sender,acceptedBy,offerProof,acceptProof>>

Init ==
    /\ settings = [a \in Actors |-> [mode |-> "auto", rev |-> 0]]
    /\ room = [a \in Actors |-> "away"]
    /\ state = "none"
    /\ sender = 0
    /\ acceptedBy = 0
    /\ offerProof = FALSE
    /\ acceptProof = FALSE

ChangeSetting(a,m) ==
    /\ settings[a].rev < MaxRevision
    /\ settings' = [settings EXCEPT ![a] = [mode |-> m, rev |-> @.rev + 1]]
    /\ UNCHANGED <<room,state,sender,acceptedBy,offerProof,acceptProof>>

Move(a,where) ==
    /\ room' = [room EXCEPT ![a] = where]
    /\ UNCHANGED <<settings,state,sender,acceptedBy,offerProof,acceptProof>>

CanDispatch(a,observed) ==
    /\ settings[a].mode = "auto"
    /\ observed = settings[a].rev
    /\ \A peer \in Actors : room[peer] = "shared"

Offer(a,observed) ==
    /\ state = "none"
    /\ CanDispatch(a,observed)
    /\ state' = "offered"
    /\ sender' = a
    /\ offerProof' = CanDispatch(a,observed)
    /\ UNCHANGED <<settings,room,acceptedBy,acceptProof>>

Accept(a,observed,version) ==
    /\ state = "offered"
    /\ a # sender
    /\ version = Version
    /\ CanDispatch(a,observed)
    /\ state' = "friends"
    /\ acceptedBy' = a
    /\ acceptProof' = CanDispatch(a,observed) /\ version = Version
    /\ UNCHANGED <<settings,room,sender,offerProof>>

End ==
    /\ state \in {"offered","friends"}
    /\ state' = "closed"
    /\ UNCHANGED <<settings,room,sender,acceptedBy,offerProof,acceptProof>>

Next ==
    End \/ (\E a \in Actors :
        (\E m \in {"auto","off","paused"} : ChangeSetting(a,m))
        \/ (\E where \in {"away","private","shared"} : Move(a,where))
        \/ (\E observed \in 0..MaxRevision :
            Offer(a,observed) \/ (\E v \in 0..Version : Accept(a,observed,v))))
Spec == Init /\ [][Next]_vars

\* P-ROOMSOCIAL-09. Each action used its own current auto settings and live reciprocal presence.
IndependentAuthority ==
    /\ (sender # 0 => offerProof)
    /\ (acceptedBy # 0 => acceptProof /\ acceptedBy # sender)
    /\ (state = "friends" => sender \in Actors /\ acceptedBy \in Actors)

\* The single relationship record can reach a terminal state without reopening.
NoReopening == [][state = "closed" => state' = "closed"]_vars

TypeOK ==
    /\ settings \in [Actors -> [mode : {"auto","off","paused"}, rev : 0..MaxRevision]]
    /\ room \in [Actors -> {"away","private","shared"}]
    /\ state \in {"none","offered","friends","closed"}
    /\ sender \in Actors \cup {0}
    /\ acceptedBy \in Actors \cup {0}
    /\ offerProof \in BOOLEAN /\ acceptProof \in BOOLEAN
====
