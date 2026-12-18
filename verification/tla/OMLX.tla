---- MODULE OMLX ----
EXTENDS Naturals, FiniteSets

CONSTANTS Models, LastRequest
Providers == {"ollama", "omlx"}
None == "none"

VARIABLES source, loopback, picked, request, waiting, catalog, choice, launch
vars == <<source, loopback, picked, request, waiting, catalog, choice, launch>>

Idle == [source |-> None, model |-> None, loopback |-> FALSE, key |-> FALSE]
Request == 1..LastRequest

Init ==
    /\ source = "ollama"
    /\ loopback = TRUE
    /\ picked = [p \in Providers |-> None]
    /\ request = 0
    /\ waiting = {}
    /\ catalog = [request |-> 0, models |-> {}]
    /\ choice = [before |-> picked, source |-> source, models |-> {}, model |-> None]
    /\ launch = [actual |-> Idle, source |-> None, model |-> None, loopback |-> FALSE]

ChangeServer(p, local) ==
    /\ request < LastRequest
    /\ source' = p
    /\ loopback' = local
    /\ request' = request + 1
    /\ catalog' = [request |-> request', models |-> {}]
    /\ UNCHANGED <<picked, waiting, choice, launch>>

Refresh ==
    /\ request < LastRequest
    /\ (source # "omlx" \/ loopback)
    /\ request' = request + 1
    /\ waiting' = waiting \cup {request'}
    /\ catalog' = [request |-> request', models |-> {}]
    /\ UNCHANGED <<source, loopback, picked, choice, launch>>

Receive(r, names) ==
    /\ r \in waiting
    /\ waiting' = waiting \ {r}
    /\ catalog' = IF r = request THEN [request |-> r, models |-> names] ELSE catalog
    /\ UNCHANGED <<source, loopback, picked, request, choice, launch>>

SelectModel(m) ==
    /\ m \in catalog.models
    /\ picked' = [picked EXCEPT ![source] = m]
    /\ choice' = [before |-> picked, source |-> source, models |-> catalog.models, model |-> m]
    /\ UNCHANGED <<source, loopback, request, waiting, catalog, launch>>

StartBrain(hasKey) ==
    LET routed == IF source = "omlx" /\ (~loopback \/ picked[source] = None)
                    THEN Idle
                    ELSE [source |-> source, model |-> picked[source],
                          loopback |-> loopback, key |-> source = "omlx" /\ hasKey]
    IN
    /\ launch' = [actual |-> routed, source |-> source, model |-> picked[source], loopback |-> loopback]
    /\ UNCHANGED <<source, loopback, picked, request, waiting, catalog, choice>>

Next ==
    \/ \E p \in Providers, local \in BOOLEAN : ChangeServer(p, local)
    \/ Refresh
    \/ \E r \in Request, names \in SUBSET Models : Receive(r, names)
    \/ \E m \in Models : SelectModel(m)
    \/ \E hasKey \in BOOLEAN : StartBrain(hasKey)

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ source \in Providers
    /\ loopback \in BOOLEAN
    /\ picked \in [Providers -> Models \cup {None}]
    /\ request \in 0..LastRequest
    /\ waiting \subseteq Request
    /\ catalog.models \subseteq Models

\* P-OMLX-01
RoutesExactModel ==
    /\ (launch.source = "omlx" /\ (~launch.loopback \/ launch.model = None) => launch.actual = Idle)
    /\ (launch.source = "omlx" /\ launch.loopback /\ launch.model \in Models =>
           launch.actual.source = "omlx" /\ launch.actual.model = launch.model /\ launch.actual.loopback)

\* P-OMLX-02
KeepsProviderScope ==
    /\ (launch.actual.key => launch.actual.source = "omlx" /\ launch.actual.loopback)
    /\ \A p \in Providers \ {choice.source} : picked[p] = choice.before[p]

\* P-OMLX-03
CurrentCatalogOnly ==
    /\ catalog.request = request
    /\ (choice.model # None => choice.model \in choice.models)
====
