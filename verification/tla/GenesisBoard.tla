---------------------------- MODULE GenesisBoard ----------------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS MaxRevisions, Readers, Values
Actors == Readers \cup {"creator", "sponsored", "otherNous", "anonymous"}
VARIABLES grants, history, event

\* One existing board. Each append carries its expected parent ordinal.
Init == /\ grants = {}
        /\ history \in {<<v>> : v \in Values}
        /\ event = [op |-> "init"]

Read(who) ==
    /\ event' = [op |-> "read", actor |-> who,
                 allowed |-> who = "creator" \/ who = "sponsored" \/ who \in grants]
    /\ UNCHANGED <<grants, history>>

SetReader(who, target, grant) ==
    /\ grants' = IF who # "creator" THEN grants ELSE
                 IF grant THEN grants \cup {target} ELSE grants \ {target}
    /\ event' = [op |-> "share", actor |-> who, reader |-> target, give |-> grant, old |-> grants]
    /\ UNCHANGED history

Save(who, parent, value) ==
    /\ Len(history) < MaxRevisions
    /\ history' = IF who = "creator" /\ parent = Len(history)
                  THEN Append(history, value) ELSE history
    /\ event' = [op |-> "save", actor |-> who, expected |-> parent, old |-> history, data |-> value]
    /\ UNCHANGED grants

\* Offsets are UTC hours after the validated start. Exercise gaps at both week edges.
Hours == 0..335
Analyze(gaps, simulation) ==
    LET present == Hours \ gaps
        count(w) == Cardinality(present \cap w)
    IN /\ event' = [op |-> "analysis", missing |-> gaps, visible |-> Hours \ present,
                    simulated |-> simulation, label |-> IF simulation THEN "simulation" ELSE "observed",
                    compare |-> count(0..167) = 168 /\ count(168..335) = 168]
       /\ UNCHANGED <<grants, history>>

\* Anchor represents exact source tag, type, Grid, space and slot. Extra fields are rejected.
Intent(origin, source, anchor, admitted, extra) ==
    /\ event' = [op |-> "intent", origin |-> origin, source |-> source, anchor |-> anchor,
                 admitted |-> admitted, extra |-> extra,
                 route |-> IF origin /\ source /\ anchor /\ admitted /\ ~extra THEN "portal" ELSE "ignore",
                 viewer |-> {"anchor"}]
    /\ UNCHANGED <<grants, history>>

Next ==
    \/ \E a \in Actors :
          \/ Read(a)
          \/ \E r \in Readers, give \in BOOLEAN : SetReader(a, r, give)
          \/ \E p \in 0..MaxRevisions, v \in Values : Save(a, p, v)
    \/ \E gaps \in SUBSET {0,167,168,335}, s \in BOOLEAN : Analyze(gaps, s)
    \/ \E o,s,a,r,x \in BOOLEAN : Intent(o,s,a,r,x)

TypeOK ==
    /\ grants \subseteq Readers
    /\ Len(history) \in 1..MaxRevisions
    /\ history \in [1..Len(history) -> Values]
    /\ event.op \in {"init", "read", "share", "save", "analysis", "intent"}

\* P-GBRD-01
PrivateReads ==
    /\ (event.op = "read" => event.allowed = (event.actor \in grants \cup {"creator", "sponsored"}))
    /\ (event.op = "share" =>
        \A r \in Readers :
            (r \in grants) = (IF event.actor = "creator" /\ event.reader = r
                              THEN event.give ELSE r \in event.old))

\* P-GBRD-02
ImmutableHistory ==
    event.op = "save" =>
        /\ SubSeq(history, 1, Len(event.old)) = event.old
        /\ IF event.actor = "creator" /\ event.expected = Len(event.old)
              THEN Len(history) = Len(event.old) + 1 /\ history[Len(history)] = event.data
              ELSE history = event.old

\* P-GBRD-03
CompleteWeeks ==
    event.op = "analysis" =>
        /\ event.compare = (event.missing = {})
        /\ event.visible = event.missing
        /\ (event.label = "simulation") = event.simulated

\* P-GBRD-04
TrustedIntent ==
    event.op = "intent" =>
        /\ (event.route = "portal") = (FALSE \notin {event.origin,event.source,event.anchor,event.admitted,~event.extra})
        /\ event.viewer \cap {"history", "grants", "board"} = {}
=============================================================================
