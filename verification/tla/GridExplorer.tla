----------------------------- MODULE GridExplorer -----------------------------
CONSTANT Origins
VARIABLES origin, sent
Vars == <<origin, sent>>

Unlinked == "unlinked"
None == [origin |-> Unlinked, path |-> "", method |-> "", bearer |-> FALSE, query |-> "", followsRedirects |-> FALSE]
Supported == {"genesis", "civic-map", "polis", "marketplace", "library"}
Routes == [section \in Supported |->
             CASE section = "genesis" -> "/api/v1/grid/status"
               [] section = "civic-map" -> "/api/v1/civic-map/state"
               [] section = "polis" -> "/api/v1/polis/bills"
               [] section = "marketplace" -> "/api/v1/market/listings"
               [] section = "library" -> "/api/v1/library/entries"]
Sections == DOMAIN Routes \cup {"unsupported"}

Init == origin = Unlinked /\ sent = None

ChangeLink(next) ==
    /\ origin' = next
    /\ sent' = None

Read(section, method, authorized, query) ==
    /\ UNCHANGED origin
    /\ sent' = IF authorized /\ origin # Unlinked /\ method = "GET" /\ section \in DOMAIN Routes
                THEN [origin |-> origin, path |-> Routes[section], method |-> "GET",
                      bearer |-> TRUE, query |-> "", followsRedirects |-> FALSE]
                ELSE None

Next ==
    \/ \E next \in Origins \cup {Unlinked} : ChangeLink(next)
    \/ \E section \in Sections, method \in {"GET", "POST", "HEAD"},
             authorized \in BOOLEAN, query \in {"", "caller-supplied"} :
            Read(section, method, authorized, query)

Spec == Init /\ [][Next]_Vars

\* P-DIRECT-02. A local read chooses a fixed authenticated Grid operation.
CorrectRead(section, method, authorized) ==
    IF authorized /\ origin # Unlinked /\ method = "GET" /\ section \in DOMAIN Routes
    THEN /\ sent' # None
         /\ sent'.origin = origin /\ sent'.method = "GET" /\ sent'.path = Routes[section]
         /\ sent'.bearer /\ sent'.query = "" /\ ~sent'.followsRedirects
    ELSE sent' = None

SafeStep ==
    \A section \in Sections, method \in {"GET", "POST", "HEAD"},
        authorized \in BOOLEAN, query \in {"", "caller-supplied"} :
            Read(section, method, authorized, query) => CorrectRead(section, method, authorized)

Safety == [][SafeStep]_Vars
=============================================================================
