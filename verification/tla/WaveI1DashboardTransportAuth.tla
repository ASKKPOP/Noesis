---------------- MODULE WaveI1DashboardTransportAuth ----------------
(*
 * Wave-I1 Dashboard System-Host OAuth Block, Redirect Confinement,
 * WsClient Single-Socket Lifecycle & Bounded Coalesced Refill — TLA+ Spec
 *
 * Properties modeled:
 *   - P-SYSAUTH-03: system.<domain> blocks /api/auth/* and /portal/auth/* OAuth subroutes
 *                   at the edge gate (serving exact /portal/auth only), returns 403 on
 *                   /api/auth/[...nextauth] GET/POST without invoking NextAuth, and short-circuits
 *                   completeGoogleSignIn to FALSE so operator password_hash is never wiped.
 *   - P-SYSAUTH-04: afterSignIn and nextFrom enforce host confinement and segment-boundary
 *                   safety (/system | /system/... | /system?... on system.<domain>;
 *                   /portal | /portal/... | /portal?... on non-system hosts; rejecting // and /portalx).
 *   - P-WSTRANSPORT-01: WsClient.connect() is idempotent in connecting/open/reconnecting,
 *                       ignores stale detached socket callbacks, and tears down socket +
 *                       reconnectTimer cleanly on 'bye' (Cardinality(liveSockets) <= 1 and
 *                       halted => liveSockets = {} /\ ~timerArmed).
 *   - P-WSTRANSPORT-02: refillFromDropped validates safe integer bounds, caps backfill span
 *                       to MaxRefillWindow, stops on zero cursor progress, deduplicates IDs
 *                       strictly in (sinceId, latestId], delivers onEntries once to every
 *                       coalesced caller, and normalizes visitor snake_case tick -> id.
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxSockets,
    MaxRefillWindow

VARIABLES
    step,
    \* 1. System-host OAuth block & redirect confinement (P-SYSAUTH-03, P-SYSAUTH-04)
    operatorHasPassword,
    oauthServedOnSystem,
    nextAuthInvokedOnSystem,
    redirectConfinedOk,
    \* 2. WsClient single-socket & bye teardown lifecycle (P-WSTRANSPORT-01)
    wsPhase,
    wsHalted,
    nextSockId,
    activeSock,
    liveSockets,
    staleSockets,
    timerArmed,
    wsLastSeenId,
    \* 3. refillFromDropped bounded window & coalesced delivery (P-WSTRANSPORT-02)
    refillInFlight,
    refillSince,
    refillStart,
    refillLatest,
    refillCursor,
    refillFetchCount,
    refillCollected,
    refillCallers,
    callerNotified,
    everyCallerNotifiedOnce

vars == <<
    step,
    operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
    wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId,
    refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
    refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
>>

Hosts == {"system", "portal"}

Paths == {
    "system_root",
    "system_sub",
    "system_query",
    "systemx",
    "portal_auth",
    "portal_auth_google",
    "api_auth",
    "portal_root",
    "portal_sub",
    "portal_query",
    "portalx",
    "double_slash",
    "next_asset",
    "static_file",
    "other"
}

WsPhases == {"idle", "connecting", "open", "reconnecting", "halted", "closed"}
Callers == {1, 2}
MaxId == 4

\* Pure helpers matching dashboard/src/lib/system-gate.ts, auth-site.ts, google-signin-complete.ts
IsBoundarySystemPath(p) == p \in {"system_root", "system_sub", "system_query"}
IsBoundaryPortalPath(p) == p \in {"portal_root", "portal_sub", "portal_query"}

SystemHostServes(p) ==
    p \in {"system_root", "system_sub", "portal_auth", "next_asset", "static_file"}

SystemHostRoute(host, p) ==
    IF host /= "system" THEN "pass"
    ELSE IF SystemHostServes(p) THEN "pass"
    ELSE "redirect_system"

AfterSignIn(nextPath, host) ==
    IF host /= "system" /\ IsBoundaryPortalPath(nextPath) THEN nextPath
    ELSE IF host = "system" /\ IsBoundarySystemPath(nextPath) THEN nextPath
    ELSE IF host = "system" THEN "system_root"
    ELSE "portal_root"

NextFrom(nextPath) ==
    IF IsBoundaryPortalPath(nextPath) THEN nextPath
    ELSE "portal_root"

SeqContains(seq, x) ==
    \E i \in 1..Len(seq) : seq[i] = x

SeqStrictlyInRangeUnique(seq, lo, hi) ==
    /\ \A i \in 1..Len(seq) : seq[i] > lo /\ seq[i] <= hi
    /\ \A i, j \in 1..Len(seq) : i /= j => seq[i] /= seq[j]

\* Normalize visitor projection {tick, event_type} or operator {id} (P-WSTRANSPORT-02)
NormalizeEntryId(hasExplicitId, idVal, hasEventType, tickVal) ==
    IF hasExplicitId THEN idVal
    ELSE IF hasEventType THEN tickVal
    ELSE 0

Init ==
    /\ step = 0
    /\ operatorHasPassword = TRUE
    /\ oauthServedOnSystem = FALSE
    /\ nextAuthInvokedOnSystem = FALSE
    /\ redirectConfinedOk = TRUE
    /\ wsPhase = "idle"
    /\ wsHalted = FALSE
    /\ nextSockId = 1
    /\ activeSock = 0
    /\ liveSockets = {}
    /\ staleSockets = {}
    /\ timerArmed = FALSE
    /\ wsLastSeenId = 0
    /\ refillInFlight = FALSE
    /\ refillSince = 0
    /\ refillStart = 0
    /\ refillLatest = 0
    /\ refillCursor = 0
    /\ refillFetchCount = 0
    /\ refillCollected = <<>>
    /\ refillCallers = {}
    /\ callerNotified = [c \in Callers |-> 0]
    /\ everyCallerNotifiedOnce = TRUE

\* ── 1. System-host OAuth block & redirect confinement actions ──────────────

CheckAuthAndRedirect(host, path) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET edgeDecision == SystemHostRoute(host, path)
           nextAuth403 == (host = "system")
           googleShortCircuit == (host = "system")
           destAfter == AfterSignIn(path, host)
           destNextFrom == NextFrom(path)
           afterValid ==
               IF host = "system"
               THEN IsBoundarySystemPath(destAfter)
               ELSE IsBoundaryPortalPath(destAfter)
           nextFromValid == IsBoundaryPortalPath(destNextFrom)
       IN
       /\ oauthServedOnSystem' =
              (oauthServedOnSystem \/
               (host = "system" /\ path \in {"portal_auth_google", "api_auth"} /\ edgeDecision = "pass"))
       /\ nextAuthInvokedOnSystem' =
              (nextAuthInvokedOnSystem \/ (host = "system" /\ ~nextAuth403))
       /\ operatorHasPassword' =
              (operatorHasPassword /\ ~(host = "system" /\ ~googleShortCircuit))
       /\ redirectConfinedOk' =
              (redirectConfinedOk /\ afterValid /\ nextFromValid)
    /\ UNCHANGED <<
           wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

\* ── 2. WsClient lifecycle actions (P-WSTRANSPORT-01) ───────────────────────

WsConnect ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF wsPhase \in {"closed", "halted", "connecting", "open", "reconnecting"}
       THEN UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
       ELSE /\ nextSockId <= MaxSockets
            /\ LET sid == nextSockId IN
               /\ wsPhase' = "connecting"
               /\ activeSock' = sid
               /\ liveSockets' = liveSockets \cup {sid}
               /\ nextSockId' = nextSockId + 1
               /\ UNCHANGED <<wsHalted, staleSockets, timerArmed, wsLastSeenId>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsSocketOpen(sid) ==
    /\ step < MaxSteps
    /\ sid \in (liveSockets \cup staleSockets)
    /\ step' = step + 1
    /\ IF sid /= activeSock
       THEN \* Stale detached socket callback is ignored
            UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
       ELSE /\ wsPhase = "connecting"
            /\ wsPhase' = "open"
            /\ UNCHANGED <<wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsReceiveVisitorEvent(sid, tickVal) ==
    /\ step < MaxSteps
    /\ sid \in (liveSockets \cup staleSockets)
    /\ tickVal \in 1..MaxId
    /\ step' = step + 1
    /\ IF sid /= activeSock \/ wsPhase /= "open"
       THEN UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
       ELSE /\ LET normId == NormalizeEntryId(FALSE, 0, TRUE, tickVal) IN
               wsLastSeenId' = IF normId > wsLastSeenId THEN normId ELSE wsLastSeenId
            /\ UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsReceiveBye(sid) ==
    /\ step < MaxSteps
    /\ sid \in (liveSockets \cup staleSockets)
    /\ step' = step + 1
    /\ IF sid /= activeSock \/ wsPhase /= "open"
       THEN UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
       ELSE /\ wsHalted' = TRUE
            /\ timerArmed' = FALSE
            /\ liveSockets' = liveSockets \ {sid}
            /\ staleSockets' = staleSockets \cup {sid}
            /\ activeSock' = 0
            /\ wsPhase' = "halted"
            /\ UNCHANGED <<nextSockId, wsLastSeenId>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsSocketClose(sid) ==
    /\ step < MaxSteps
    /\ sid \in (liveSockets \cup staleSockets)
    /\ step' = step + 1
    /\ IF sid /= activeSock
       THEN \* Stale detached socket close event ignored
            UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId>>
       ELSE /\ liveSockets' = liveSockets \ {sid}
            /\ staleSockets' = staleSockets \cup {sid}
            /\ activeSock' = 0
            /\ IF wsHalted \/ wsPhase = "closed"
               THEN UNCHANGED <<wsPhase, wsHalted, nextSockId, timerArmed, wsLastSeenId>>
               ELSE /\ wsPhase' = "reconnecting"
                    /\ timerArmed' = TRUE
                    /\ UNCHANGED <<wsHalted, nextSockId, wsLastSeenId>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsReconnectTimerFire ==
    /\ step < MaxSteps
    /\ timerArmed = TRUE
    /\ nextSockId <= MaxSockets
    /\ step' = step + 1
    /\ timerArmed' = FALSE
    /\ IF wsHalted \/ wsPhase = "closed"
       THEN UNCHANGED <<wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, wsLastSeenId>>
       ELSE /\ LET sid == nextSockId IN
               /\ wsPhase' = "connecting"
               /\ activeSock' = sid
               /\ liveSockets' = liveSockets \cup {sid}
               /\ nextSockId' = nextSockId + 1
               /\ UNCHANGED <<wsHalted, staleSockets, wsLastSeenId>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

WsClientClose ==
    /\ step < MaxSteps
    /\ wsPhase /= "closed"
    /\ step' = step + 1
    /\ timerArmed' = FALSE
    /\ wsHalted' = TRUE
    /\ wsPhase' = "closed"
    /\ IF activeSock /= 0
       THEN /\ liveSockets' = liveSockets \ {activeSock}
            /\ staleSockets' = staleSockets \cup {activeSock}
            /\ activeSock' = 0
       ELSE UNCHANGED <<liveSockets, staleSockets, activeSock>>
    /\ UNCHANGED <<
           nextSockId, wsLastSeenId,
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillFetchCount,
           refillCollected, refillCallers, callerNotified, everyCallerNotifiedOnce
       >>

\* ── 3. refillFromDropped bounded window & coalesced delivery (P-WSTRANSPORT-02) ──

\* Invalid or empty range (latestId <= sinceId): returns [] cleanly with 0 fetches
RefillEmptyOrReverse(caller, sId, lId) ==
    /\ step < MaxSteps
    /\ ~refillInFlight
    /\ caller \in Callers
    /\ sId \in 0..MaxId
    /\ lId \in 0..MaxId
    /\ lId <= sId
    /\ step' = step + 1
    /\ refillFetchCount' = 0
    /\ refillCollected' = <<>>
    /\ callerNotified' = [c \in Callers |-> IF c = caller THEN 1 ELSE 0]
    /\ everyCallerNotifiedOnce' = (everyCallerNotifiedOnce /\ TRUE)
    /\ UNCHANGED <<
           refillInFlight, refillSince, refillStart, refillLatest, refillCursor, refillCallers,
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId
       >>

\* Start or coalesce an in-flight refill for valid gap (sId < lId), capping startId
RefillCall(caller, sId, lId) ==
    /\ step < MaxSteps
    /\ caller \in Callers
    /\ sId \in 0..(MaxId - 1)
    /\ lId \in (sId + 1)..MaxId
    /\ step' = step + 1
    /\ IF ~refillInFlight
       THEN LET startId == IF lId > MaxRefillWindow /\ (lId - MaxRefillWindow) > sId
                           THEN lId - MaxRefillWindow
                           ELSE sId
            IN /\ refillInFlight' = TRUE
               /\ refillSince' = sId
               /\ refillStart' = startId
               /\ refillLatest' = lId
               /\ refillCursor' = startId
               /\ refillFetchCount' = 0
               /\ refillCollected' = <<>>
               /\ refillCallers' = {caller}
               /\ callerNotified' = [c \in Callers |-> 0]
               /\ UNCHANGED everyCallerNotifiedOnce
       ELSE /\ sId = refillSince
            /\ lId = refillLatest
            /\ caller \notin refillCallers
            /\ refillCallers' = refillCallers \cup {caller}
            /\ UNCHANGED <<
                   refillInFlight, refillSince, refillStart, refillLatest, refillCursor,
                   refillFetchCount, refillCollected, callerNotified, everyCallerNotifiedOnce
               >>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId
       >>

\* Server returns a single entry `returnedId` (or 0 for empty / duplicate / stale page)
RefillFetchPage(returnedId) ==
    /\ step < MaxSteps
    /\ refillInFlight = TRUE
    /\ refillCursor < refillLatest
    /\ returnedId \in 0..MaxId
    /\ step' = step + 1
    /\ refillFetchCount' = refillFetchCount + 1
    /\ LET validNew ==
               /\ returnedId > refillStart
               /\ returnedId <= refillLatest
               /\ ~SeqContains(refillCollected, returnedId)
           nextCur ==
               IF validNew /\ returnedId > refillCursor
               THEN returnedId
               ELSE refillCursor
           nextSeq ==
               IF validNew
               THEN Append(refillCollected, returnedId)
               ELSE refillCollected
           finished == (nextCur <= refillCursor) \/ (nextCur >= refillLatest)
       IN IF ~finished
          THEN /\ refillCursor' = nextCur
               /\ refillCollected' = nextSeq
               /\ UNCHANGED <<refillInFlight, refillSince, refillStart, refillLatest, refillCallers, callerNotified, everyCallerNotifiedOnce>>
          ELSE \* Settle in-flight promise and notify EVERY coalesced caller outside shared body
               LET notifiedMap == [c \in Callers |-> IF c \in refillCallers THEN callerNotified[c] + 1 ELSE 0]
                   allOnce == \A c \in Callers :
                                  (c \in refillCallers => notifiedMap[c] = 1) /\
                                  (c \notin refillCallers => notifiedMap[c] = 0)
               IN /\ refillInFlight' = FALSE
                  /\ refillCursor' = nextCur
                  /\ refillCollected' = nextSeq
                  /\ callerNotified' = notifiedMap
                  /\ everyCallerNotifiedOnce' = (everyCallerNotifiedOnce /\ allOnce)
                  /\ refillCallers' = {}
                  /\ UNCHANGED <<refillSince, refillStart, refillLatest>>
    /\ UNCHANGED <<
           operatorHasPassword, oauthServedOnSystem, nextAuthInvokedOnSystem, redirectConfinedOk,
           wsPhase, wsHalted, nextSockId, activeSock, liveSockets, staleSockets, timerArmed, wsLastSeenId
       >>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E h \in Hosts, p \in Paths : CheckAuthAndRedirect(h, p)
    \/ WsConnect
    \/ \E sid \in 1..MaxSockets : WsSocketOpen(sid)
    \/ \E sid \in 1..MaxSockets, t \in 1..MaxId : WsReceiveVisitorEvent(sid, t)
    \/ \E sid \in 1..MaxSockets : WsReceiveBye(sid)
    \/ \E sid \in 1..MaxSockets : WsSocketClose(sid)
    \/ WsReconnectTimerFire
    \/ WsClientClose
    \/ \E c \in Callers, sId \in 0..MaxId, lId \in 0..MaxId : RefillEmptyOrReverse(c, sId, lId)
    \/ \E c \in Callers, sId \in 0..(MaxId - 1), lId \in 1..MaxId : RefillCall(c, sId, lId)
    \/ \E rId \in 0..MaxId : RefillFetchPage(rId)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ operatorHasPassword \in BOOLEAN
    /\ oauthServedOnSystem \in BOOLEAN
    /\ nextAuthInvokedOnSystem \in BOOLEAN
    /\ redirectConfinedOk \in BOOLEAN
    /\ wsPhase \in WsPhases
    /\ wsHalted \in BOOLEAN
    /\ nextSockId \in 1..(MaxSockets + 1)
    /\ activeSock \in 0..MaxSockets
    /\ liveSockets \subseteq (1..MaxSockets)
    /\ staleSockets \subseteq (1..MaxSockets)
    /\ timerArmed \in BOOLEAN
    /\ wsLastSeenId \in 0..MaxId
    /\ refillInFlight \in BOOLEAN
    /\ refillSince \in 0..MaxId
    /\ refillStart \in 0..MaxId
    /\ refillLatest \in 0..MaxId
    /\ refillCursor \in 0..MaxId
    /\ refillFetchCount \in 0..(MaxRefillWindow + 1)
    /\ refillCallers \subseteq Callers
    /\ callerNotified \in [Callers -> 0..2]
    /\ everyCallerNotifiedOnce \in BOOLEAN

\* P-SYSAUTH-03: OAuth never served or invoked on system.<domain>; operator password never wiped
InvSysAuth03 ==
    /\ operatorHasPassword = TRUE
    /\ oauthServedOnSystem = FALSE
    /\ nextAuthInvokedOnSystem = FALSE

\* P-SYSAUTH-04: afterSignIn and nextFrom stay host-confined and segment-boundary-safe
InvSysAuth04 ==
    redirectConfinedOk = TRUE

\* P-WSTRANSPORT-01: At most one live socket; halted/closed implies zero live sockets and no armed timer
InvWsTransport01 ==
    /\ Cardinality(liveSockets) <= 1
    /\ (activeSock = 0 => liveSockets = {})
    /\ (activeSock /= 0 => liveSockets = {activeSock})
    /\ (liveSockets \cap staleSockets = {})
    /\ ((wsHalted \/ wsPhase \in {"halted", "closed"}) => (liveSockets = {} /\ activeSock = 0 /\ ~timerArmed))
    /\ (timerArmed => (wsPhase = "reconnecting" /\ activeSock = 0 /\ ~wsHalted))

\* P-WSTRANSPORT-02: Bounded fetch pages (<= MaxRefillWindow + 1), unique IDs in (sinceId, latestId], coalesced callbacks
InvWsTransport02 ==
    /\ refillFetchCount <= MaxRefillWindow + 1
    /\ Len(refillCollected) <= MaxRefillWindow
    /\ (Len(refillCollected) > 0 => SeqStrictlyInRangeUnique(refillCollected, refillSince, refillLatest))
    /\ everyCallerNotifiedOnce = TRUE

=============================================================================
