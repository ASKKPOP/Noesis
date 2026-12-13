---------------------------- MODULE DesktopProjects ----------------------------
CONSTANTS Sessions, Boards, Revisions
VARIABLES active, pane, draft, sent
Vars == <<active, pane, draft, sent>>

None == "none"
EmptyPane == [scope |-> None, board |-> None, owner |-> FALSE, head |-> None, current |-> FALSE]
EmptyDraft == [stage |-> "empty", purpose |-> None]
EmptyRequest == [kind |-> None, origin |-> None, method |-> "", path |-> <<>>, account |-> None,
                 board |-> None, parent |-> None, followsRedirects |-> FALSE]
Root == "/api/v1/portal/project-boards"
Source == "/api/v1/research/eia"
Private(kind, method, path, board, parent) ==
    [EmptyRequest EXCEPT !.kind = kind, !.origin = pane.scope, !.method = method, !.path = path,
                         !.account = pane.scope, !.board = board, !.parent = parent]
Public == [EmptyRequest EXCEPT !.kind = "fetch", !.origin = pane.scope, !.method = "GET", !.path = <<Source>>]
Scoped == pane.scope # None /\ pane.scope = active
OwnerHead == pane.owner /\ pane.current

Init == active = None /\ pane = EmptyPane /\ draft = EmptyDraft /\ sent = EmptyRequest

Switch(session) ==
    /\ active' = session /\ sent' = EmptyRequest
    /\ UNCHANGED <<pane, draft>>

Open ==
    /\ pane' = [EmptyPane EXCEPT !.scope = active]
    /\ draft' = EmptyDraft /\ sent' = EmptyRequest
    /\ UNCHANGED active

ListProjects ==
    /\ sent' = IF Scoped THEN Private("list", "GET", <<Root>>, None, None) ELSE EmptyRequest
    /\ UNCHANGED <<active, pane, draft>>

ReadProject(board, listed, owner, head, current) ==
    /\ sent' = IF Scoped /\ listed THEN Private("detail", "GET", <<Root, board>>, board, None) ELSE EmptyRequest
    /\ pane' = IF Scoped /\ listed THEN [pane EXCEPT !.board = board, !.owner = owner, !.head = head,
                                                    !.current = current] ELSE pane
    /\ draft' = EmptyDraft
    /\ UNCHANGED active

Manage(kind, inputValid) ==
    /\ sent' = IF Scoped /\ OwnerHead /\ inputValid
                THEN Private(kind, "POST", <<Root, pane.board, kind>>, pane.board,
                             IF kind = "schedule" THEN pane.head ELSE None)
                ELSE EmptyRequest
    /\ UNCHANGED <<active, pane, draft>>

Fetch(purpose) ==
    /\ pane.scope # None /\ (purpose = "create" \/ OwnerHead)
    /\ draft' = [stage |-> "loading", purpose |-> purpose] /\ sent' = Public
    /\ UNCHANGED <<active, pane>>

Receive(official) ==
    /\ draft.stage = "loading"
    /\ draft' = IF official THEN [draft EXCEPT !.stage = "preview"] ELSE EmptyDraft
    /\ sent' = EmptyRequest
    /\ UNCHANGED <<active, pane>>

Confirm(explicit) ==
    /\ sent' = IF Scoped /\ explicit /\ draft.stage = "preview" /\ (draft.purpose = "create" \/ OwnerHead)
                THEN IF draft.purpose = "create" THEN Private("create", "POST", <<Root>>, None, None)
                     ELSE Private("append", "POST", <<Root>>, pane.board, pane.head)
                ELSE EmptyRequest
    /\ draft' = IF sent'.kind \in {"create", "append"} THEN EmptyDraft ELSE draft
    /\ UNCHANGED <<active, pane>>

Next ==
    \/ Open \/ ListProjects
    \/ \E session \in Sessions \cup {None} : Switch(session)
    \/ \E board \in Boards, head \in Revisions, listed, owner, current \in BOOLEAN :
            ReadProject(board, listed, owner, head, current)
    \/ \E kind \in {"schedule", "readers"}, valid \in BOOLEAN : Manage(kind, valid)
    \/ \E purpose \in {"create", "append"} : Fetch(purpose)
    \/ \E result \in BOOLEAN : Receive(result) \/ Confirm(result)

Spec == Init /\ [][Next]_Vars

\* P-DESKTOPPROJECT-01. A scope or revision is the desktop snapshot. The Grid rechecks commit authority.
ScopeStep ==
    /\ (sent'.account # None =>
             Scoped /\ sent'.account = active /\ sent'.origin = pane.scope /\ ~sent'.followsRedirects)
    /\ (sent'.kind \in {"schedule", "append"} =>
             OwnerHead /\ sent'.board = pane.board /\ sent'.parent = pane.head)
    /\ (sent'.kind = "schedule" => sent'.method = "POST" /\ sent'.path = <<Root, pane.board, "schedule">>)
    /\ (sent'.kind = "readers" => OwnerHead /\ sent'.board = pane.board /\
             sent'.method = "POST" /\ sent'.path = <<Root, pane.board, "readers">>)
    /\ \A board \in Boards, head \in Revisions, owner, current \in BOOLEAN :
             ReadProject(board, FALSE, owner, head, current) => sent' = EmptyRequest
    /\ \A kind \in {"schedule", "readers"} : Manage(kind, FALSE) => sent' = EmptyRequest

\* P-DESKTOPPROJECT-02. Receiving official evidence previews it and never submits a private write.
EvidenceStep ==
    /\ (sent'.kind = "fetch" => sent'.origin = pane.scope /\ sent'.method = "GET" /\ sent'.path = <<Source>> /\
             ~sent'.followsRedirects /\ sent'.account = None /\ sent'.board = None /\ sent'.parent = None)
    /\ (sent'.kind \in {"create", "append"} => draft.stage = "preview" /\ Confirm(TRUE) /\
             sent'.method = "POST" /\ sent'.path = <<Root>>)
    /\ (Confirm(FALSE) => sent'.kind \notin {"create", "append"})

ScopeSafety == [][ScopeStep]_Vars
EvidenceSafety == [][EvidenceStep]_Vars
================================================================================
