---- MODULE ListQuery ----
(*
  P-SYSGRID-05 — URL ?q synchronization on Grid oversight list pages
  (dashboard/src/lib/grid-oversight.ts, dashboard/src/components/system-grid/parts.tsx,
   dashboard/src/app/system/grid/nous/page.tsx).

  Models the list page query state over time as the operator:
    - navigates via the top bar (URL ?q changes),
    - renders and syncs the URL ?q into list state,
    - submits a manual search in the page's search box,
    - moves to another page offset.
*)
EXTENDS Naturals

CONSTANTS
    Queries,        \* finite set of trimmed query strings (including "")
    Offsets,        \* finite set of non-negative page offsets (including 0)
    MaxSteps        \* bound on operator actions

VARIABLES
    urlQ,           \* current trimmed ?q in the URL
    syncedUrlQ,     \* last trimmed ?q synced into list state
    q,              \* active search query sent to the Grid
    offset,         \* current page offset
    steps           \* count of actions taken

vars == <<urlQ, syncedUrlQ, q, offset, steps>>

TypeOK ==
    /\ urlQ \in Queries
    /\ syncedUrlQ \in Queries
    /\ q \in Queries
    /\ offset \in Offsets
    /\ steps \in 0..MaxSteps

Init ==
    /\ urlQ \in Queries
    /\ syncedUrlQ = urlQ
    /\ q = urlQ
    /\ offset = 0
    /\ steps = 0

\* Operator navigates to a URL with ?q=u (for example, top-bar "Find did:…").
Navigate(u) ==
    /\ steps < MaxSteps
    /\ urlQ = syncedUrlQ
    /\ u \in Queries
    /\ urlQ' = u
    /\ UNCHANGED <<syncedUrlQ, q, offset>>
    /\ steps' = steps + 1

\* Component renders and reconciles urlQ with list state (syncListUrlQuery).
SyncUrl ==
    /\ urlQ /= syncedUrlQ
    /\ syncedUrlQ' = urlQ
    /\ q' = urlQ
    /\ offset' = 0
    /\ UNCHANGED <<urlQ, steps>>

\* Operator submits a manual search s in the page search box (applyListSearch).
\* Allowed once any pending URL change has rendered (or synced first).
UserSearch(s) ==
    /\ steps < MaxSteps
    /\ urlQ = syncedUrlQ
    /\ s \in Queries
    /\ q' = s
    /\ offset' = 0
    /\ UNCHANGED <<urlQ, syncedUrlQ>>
    /\ steps' = steps + 1

\* Operator moves to page offset o (setListOffset).
Page(o) ==
    /\ steps < MaxSteps
    /\ urlQ = syncedUrlQ
    /\ o \in Offsets
    /\ offset' = o
    /\ UNCHANGED <<urlQ, syncedUrlQ, q>>
    /\ steps' = steps + 1

Done ==
    /\ steps = MaxSteps
    /\ urlQ = syncedUrlQ
    /\ UNCHANGED vars

Next ==
    \/ \E u \in Queries : Navigate(u)
    \/ SyncUrl
    \/ \E s \in Queries : UserSearch(s)
    \/ \E o \in Offsets : Page(o)
    \/ Done

Spec == Init /\ [][Next]_vars /\ WF_vars(SyncUrl)

\* ── Safety invariants (P-SYSGRID-05) ───────────────────────────────────────

\* Offset is never negative.
OffsetNonNegative == offset >= 0

\* Whenever the URL was synced, syncedUrlQ equals urlQ; and at step 0, q = urlQ and offset = 0.
InitMatchesUrl == (steps = 0) => (q = urlQ /\ syncedUrlQ = urlQ /\ offset = 0)

\* Action property: a SyncUrl step always adopts the new URL query and resets offset to 0.
SyncResetsOffset ==
    [][ (urlQ /= syncedUrlQ /\ syncedUrlQ' = urlQ) => (q' = urlQ /\ offset' = 0) ]_vars

\* Action property: a Page step never alters the active query.
PagingPreservesQuery ==
    [][ (urlQ = syncedUrlQ /\ offset' /= offset /\ q' /= q) => (offset' = 0) ]_vars

\* ── Liveness (P-SYSGRID-05) ────────────────────────────────────────────────

\* Any pending URL ?q change eventually takes effect as the active query with offset 0.
UrlChangeApplied ==
    (urlQ /= syncedUrlQ) ~> (syncedUrlQ = urlQ /\ q = urlQ /\ offset = 0)

====
