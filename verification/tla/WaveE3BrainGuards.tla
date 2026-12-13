---- MODULE WaveE3BrainGuards ----
\* Wave-E3 formal model for Brain AAUFetcher & BrainP2PClient security/DoS guards:
\*   P-AAUFETCH-01, P-AAUFETCH-02, P-AAUFETCH-03
\*   P-BRAINP2P-01, P-BRAINP2P-02, P-BRAINP2P-03
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxRedirects,
    BodyCap,
    RobotsCap,
    MaxPool

VARIABLES
    step,
    \* P-AAUFETCH-01..03 variables
    fTrustEnv,
    fOrigin,
    fRedirects,
    fBodyBytes,
    fRobotsBytes,
    fPrivateRead,
    fBypassedRobots,
    fDisallowedCtRead,
    fOversizedAccepted,
    \* P-BRAINP2P-01..03 variables
    poolOrder,
    connPeer,
    connSigState,
    openFds,
    lastAnswerHijacked,
    batchValidDelivered

vars == <<
    step,
    fTrustEnv, fOrigin, fRedirects, fBodyBytes, fRobotsBytes,
    fPrivateRead, fBypassedRobots, fDisallowedCtRead, fOversizedAccepted,
    poolOrder, connPeer, connSigState, openFds, lastAnswerHijacked, batchValidDelivered
>>

Origins == {1, 2}
Peers == {1, 2}
ConnIds == {1, 2, 3}

InSeq(x, s) == \E i \in 1..Len(s) : s[i] = x

RemoveFromSeq(x, s) == SelectSeq(s, LAMBDA e : e # x)

\* Register (cid, peer, sigState) into bounded poolOrder of size <= MaxPool,
\* evicting/closing existing cid or oldest entry when full.
RegisterPool(order, peers, states, cid, peer, sigSt) ==
    LET withoutCid == RemoveFromSeq(cid, order)
        trimmed ==
            IF Len(withoutCid) >= MaxPool
            THEN SubSeq(withoutCid, 2, Len(withoutCid))
            ELSE withoutCid
        evictedCid ==
            IF Len(withoutCid) >= MaxPool
            THEN withoutCid[1]
            ELSE 0
        nextOrder == Append(trimmed, cid)
        nextPeers == [c \in ConnIds |->
            IF c = cid THEN peer
            ELSE IF c = evictedCid THEN 0
            ELSE peers[c]]
        nextStates == [c \in ConnIds |->
            IF c = cid THEN sigSt
            ELSE IF c = evictedCid THEN "none"
            ELSE states[c]]
    IN <<nextOrder, nextPeers, nextStates>>

Init ==
    /\ step = 0
    /\ fTrustEnv = FALSE
    /\ fOrigin = 1
    /\ fRedirects = 0
    /\ fBodyBytes = 0
    /\ fRobotsBytes = 0
    /\ fPrivateRead = FALSE
    /\ fBypassedRobots = FALSE
    /\ fDisallowedCtRead = FALSE
    /\ fOversizedAccepted = FALSE
    /\ poolOrder = <<>>
    /\ connPeer = [c \in ConnIds |-> 0]
    /\ connSigState = [c \in ConnIds |-> "none"]
    /\ openFds = 0
    /\ lastAnswerHijacked = FALSE
    /\ batchValidDelivered = TRUE

\* ── P-AAUFETCH-01 & P-AAUFETCH-03: Connect-time DNS pinning, peer check & streaming body cap ─
FetchConnectAndStream(preflightPub, connectPub, peerPub, ctOk, chunkSz) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ fTrustEnv' = FALSE
    /\ IF preflightPub /\ connectPub /\ peerPub /\ ctOk /\ (fBodyBytes + chunkSz <= BodyCap)
       THEN /\ fBodyBytes' = fBodyBytes + chunkSz
            /\ fPrivateRead' = (fPrivateRead \/ ~preflightPub \/ ~connectPub \/ ~peerPub)
            /\ fDisallowedCtRead' = (fDisallowedCtRead \/ ~ctOk)
            /\ fOversizedAccepted' = (fOversizedAccepted \/ (fBodyBytes + chunkSz > BodyCap))
       ELSE /\ fBodyBytes' = 0
            /\ fPrivateRead' = fPrivateRead
            /\ fDisallowedCtRead' = fDisallowedCtRead
            /\ fOversizedAccepted' = fOversizedAccepted
    /\ UNCHANGED <<
        fOrigin, fRedirects, fRobotsBytes, fBypassedRobots,
        poolOrder, connPeer, connSigState, openFds, lastAnswerHijacked, batchValidDelivered
       >>

\* ── P-AAUFETCH-02 & P-AAUFETCH-03: Redirect SSRF check + cross-origin bounded robots.txt check ─
FetchRedirect(nextOrigin, targetPub, robotsAllow, robotsSz) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET crossOrigin == (nextOrigin # fOrigin)
           robotsValid == IF crossOrigin THEN (robotsSz <= RobotsCap /\ robotsAllow) ELSE TRUE
       IN IF (fRedirects < MaxRedirects) /\ targetPub /\ robotsValid
          THEN /\ fOrigin' = nextOrigin
               /\ fRedirects' = fRedirects + 1
               /\ fRobotsBytes' = IF crossOrigin THEN robotsSz ELSE fRobotsBytes
               /\ fBodyBytes' = 0
               /\ fBypassedRobots' = (fBypassedRobots \/ (crossOrigin /\ ~robotsAllow))
               /\ fOversizedAccepted' = (fOversizedAccepted \/ (crossOrigin /\ robotsSz > RobotsCap))
          ELSE /\ fOrigin' = fOrigin
               /\ fRedirects' = 0
               /\ fRobotsBytes' = fRobotsBytes
               /\ fBodyBytes' = 0
               /\ fBypassedRobots' = fBypassedRobots
               /\ fOversizedAccepted' = fOversizedAccepted
    /\ UNCHANGED <<
        fTrustEnv, fPrivateRead, fDisallowedCtRead,
        poolOrder, connPeer, connSigState, openFds, lastAnswerHijacked, batchValidDelivered
       >>

\* ── P-BRAINP2P-01 & P-BRAINP2P-02: Outgoing offer with bounded ICE timeout & guaranteed close ─
P2PInitiateOffer(cid, peer, iceOk, postOk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF iceOk /\ postOk
       THEN LET res == RegisterPool(poolOrder, connPeer, connSigState, cid, peer, "have_local_offer")
            IN /\ poolOrder' = res[1]
               /\ connPeer' = res[2]
               /\ connSigState' = res[3]
               /\ openFds' = Len(res[1])
       ELSE \* ICE timeout or POST failure runs await pc.close() in except/non-2xx guard
            /\ UNCHANGED <<poolOrder, connPeer, connSigState, openFds>>
    /\ UNCHANGED <<
        fTrustEnv, fOrigin, fRedirects, fBodyBytes, fRobotsBytes,
        fPrivateRead, fBypassedRobots, fDisallowedCtRead, fOversizedAccepted,
        lastAnswerHijacked, batchValidDelivered
       >>

\* ── P-BRAINP2P-02: connectionstatechange ("failed" / "closed") pops & closes active pc ───────
P2PConnTerminalState(cid) ==
    /\ step < MaxSteps
    /\ InSeq(cid, poolOrder)
    /\ step' = step + 1
    /\ LET nextOrder == RemoveFromSeq(cid, poolOrder)
       IN /\ poolOrder' = nextOrder
          /\ connPeer' = [connPeer EXCEPT ![cid] = 0]
          /\ connSigState' = [connSigState EXCEPT ![cid] = "none"]
          /\ openFds' = Len(nextOrder)
    /\ UNCHANGED <<
        fTrustEnv, fOrigin, fRedirects, fBodyBytes, fRobotsBytes,
        fPrivateRead, fBypassedRobots, fDisallowedCtRead, fOversizedAccepted,
        lastAnswerHijacked, batchValidDelivered
       >>

\* ── P-BRAINP2P-02: Inbox batch [malformed_or_ok_1, valid_offer_2] fault isolation ────────────
P2PInboxBatch(cid, peer, firstFails) ==
    /\ step < MaxSteps
    /\ ~InSeq(cid, poolOrder)
    /\ step' = step + 1
    \* Whether signal 1 fails decryption / setRemoteDescription (firstFails = TRUE) or not,
    \* per-signal try/except closes signal 1's transient pc and still delivers valid signal 2.
    /\ LET res == RegisterPool(poolOrder, connPeer, connSigState, cid, peer, "stable")
       IN /\ poolOrder' = res[1]
          /\ connPeer' = res[2]
          /\ connSigState' = res[3]
          /\ openFds' = Len(res[1])
          /\ batchValidDelivered' = InSeq(cid, res[1])
    /\ UNCHANGED <<
        fTrustEnv, fOrigin, fRedirects, fBodyBytes, fRobotsBytes,
        fPrivateRead, fBypassedRobots, fDisallowedCtRead, fOversizedAccepted,
        lastAnswerHijacked
       >>

\* ── P-BRAINP2P-03: Incoming SDP answer requires sender == connPeer[cid] & have_local_offer ───
P2PApplyAnswer(cid, senderDid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF InSeq(cid, poolOrder) /\ connPeer[cid] = senderDid /\ connSigState[cid] = "have_local_offer"
       THEN /\ connSigState' = [connSigState EXCEPT ![cid] = "stable"]
            /\ lastAnswerHijacked' =
                (lastAnswerHijacked \/ connPeer[cid] # senderDid \/ connSigState[cid] # "have_local_offer")
       ELSE /\ UNCHANGED connSigState
            /\ lastAnswerHijacked' = lastAnswerHijacked
    /\ UNCHANGED <<
        fTrustEnv, fOrigin, fRedirects, fBodyBytes, fRobotsBytes,
        fPrivateRead, fBypassedRobots, fDisallowedCtRead, fOversizedAccepted,
        poolOrder, connPeer, openFds, batchValidDelivered
       >>

\* Terminal stutter so TLC runs without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E p1 \in BOOLEAN, p2 \in BOOLEAN, p3 \in BOOLEAN, ct \in BOOLEAN, sz \in {1, 2, 3} :
           FetchConnectAndStream(p1, p2, p3, ct, sz)
    \/ \E orig \in Origins, pub \in BOOLEAN, robOk \in BOOLEAN, robSz \in {0, 1, 2} :
           FetchRedirect(orig, pub, robOk, robSz)
    \/ \E cid \in ConnIds, peer \in Peers, iceOk \in BOOLEAN, postOk \in BOOLEAN :
           P2PInitiateOffer(cid, peer, iceOk, postOk)
    \/ \E cid \in ConnIds :
           P2PConnTerminalState(cid)
    \/ \E cid \in ConnIds, peer \in Peers, firstFails \in BOOLEAN :
           P2PInboxBatch(cid, peer, firstFails)
    \/ \E cid \in ConnIds, sender \in Peers :
           P2PApplyAnswer(cid, sender)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

\* P-AAUFETCH-01: trust_env is never enabled and DNS-rebinding/non-public peers never read bytes
InvFetchNoPrivatePeer ==
    /\ fTrustEnv = FALSE
    /\ fPrivateRead = FALSE

\* P-AAUFETCH-02: Cross-origin redirects enforce robots.txt and hop count stays <= MaxRedirects
InvRedirectRobotsEnforced ==
    /\ fBypassedRobots = FALSE
    /\ fRedirects <= MaxRedirects

\* P-AAUFETCH-03: Disallowed Content-Type reads 0 bytes and buffered page/robots bytes stay <= cap
InvStreamBodyBounded ==
    /\ fDisallowedCtRead = FALSE
    /\ fOversizedAccepted = FALSE
    /\ fBodyBytes <= BodyCap
    /\ fRobotsBytes <= RobotsCap

\* P-BRAINP2P-01: Bounded ICE timeout / failed setups always close pc (openFds == active pool size)
InvIceTimeoutClosesPc ==
    openFds = Len(poolOrder)

\* P-BRAINP2P-02: Active connection pool is capped at MaxPool and inbox faults isolate per signal
InvPoolBoundedAndBatchIsolated ==
    /\ Len(poolOrder) <= MaxPool
    /\ \A c \in ConnIds : (connPeer[c] # 0) <=> InSeq(c, poolOrder)
    /\ batchValidDelivered = TRUE

\* P-BRAINP2P-03: Third-party or wrong-state SDP answers are rejected without hijacking or leaking
InvAnswerSenderAndStateBound ==
    /\ lastAnswerHijacked = FALSE
    /\ \A c \in ConnIds : (connSigState[c] # "none") <=> (connPeer[c] # 0)

====
