---- MODULE WaveD1Guards ----
EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxSteps

VARIABLES
    step,
    \* P-FIREHOSE-AUTH-01: Brain firehose auth + frozen guard
    fhAdmitted,
    fhSub,
    fhBound,
    fhActive,
    fhFrozen,
    \* P-ACCTLINK-ROTATE-01: AccountLink rotation across Grid restarts
    wallTs,
    bootTick,
    w1Ts, w1Tick,
    w2Ts, w2Tick,
    latestWallet,
    \* P-GOV-ATOMIC-01..02: Atomic DB guards on tally & ballot reveal
    propStatus,
    tallyCount,
    ballotRevealed,
    revealCount,
    \* P-NOUSREQ-AUTH-01: Legacy /portal/api/v1/nous/request hardening
    reqAccepted,
    reqSession,
    reqClaimed,
    reqRegistrant,
    reqFounding,
    reqIsOwner

vars == <<
    step,
    fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
    wallTs, bootTick, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
    propStatus, tallyCount, ballotRevealed, revealCount,
    reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
>>

Dids == {1, 2}

\* Resolved wallet by ORDER BY created_at DESC, verified_at_tick DESC LIMIT 1
ResolvedWallet ==
    IF w1Ts = 0 /\ w2Ts = 0 THEN 0
    ELSE IF w1Ts > w2Ts THEN 1
    ELSE IF w2Ts > w1Ts THEN 2
    ELSE IF w1Tick >= w2Tick THEN 1
    ELSE 2

Init ==
    /\ step = 0
    /\ fhAdmitted = FALSE
    /\ fhSub = 1
    /\ fhBound = 1
    /\ fhActive = TRUE
    /\ fhFrozen = FALSE
    /\ wallTs = 0
    /\ bootTick = 0
    /\ w1Ts = 0
    /\ w1Tick = 0
    /\ w2Ts = 0
    /\ w2Tick = 0
    /\ latestWallet = 0
    /\ propStatus = "open"
    /\ tallyCount = 0
    /\ ballotRevealed = FALSE
    /\ revealCount = 0
    /\ reqAccepted = FALSE
    /\ reqSession = 1
    /\ reqClaimed = 1
    /\ reqRegistrant = 0
    /\ reqFounding = FALSE
    /\ reqIsOwner = TRUE

\* 1. Firehose upgrade attempt (any iss->bound, claimed sub, active, frozen)
FirehoseAttempt(sub, bound, active, frozen) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ fhSub' = sub
    /\ fhBound' = bound
    /\ fhActive' = active
    /\ fhFrozen' = frozen
    /\ fhAdmitted' = (active /\ bound = sub /\ ~frozen)
    /\ UNCHANGED <<
        wallTs, bootTick, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
        propStatus, tallyCount, ballotRevealed, revealCount,
        reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
       >>

\* 2a. Link or re-link wallet 1 or 2 (advances wallTs and bootTick)
LinkWallet(w) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ wallTs' = wallTs + 1
    /\ bootTick' = bootTick + 1
    /\ IF w = 1 THEN
           /\ w1Ts' = wallTs + 1
           /\ w1Tick' = bootTick + 1
           /\ UNCHANGED <<w2Ts, w2Tick>>
       ELSE
           /\ w2Ts' = wallTs + 1
           /\ w2Tick' = bootTick + 1
           /\ UNCHANGED <<w1Ts, w1Tick>>
    /\ latestWallet' = w
    /\ UNCHANGED <<
        fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
        propStatus, tallyCount, ballotRevealed, revealCount,
        reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
       >>

\* 2b. Grid restart resets bootTick to 0 while wallTs persists
GridRestart ==
    /\ step < MaxSteps
    /\ bootTick > 0
    /\ step' = step + 1
    /\ bootTick' = 0
    /\ UNCHANGED <<
        fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
        wallTs, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
        propStatus, tallyCount, ballotRevealed, revealCount,
        reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
       >>

\* 3. Atomic tally attempt (WHERE status = 'open')
TallyAttempt ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF propStatus = "open" THEN
           /\ propStatus' = "tallied"
           /\ tallyCount' = tallyCount + 1
       ELSE
           /\ UNCHANGED <<propStatus, tallyCount>>
    /\ UNCHANGED <<
        fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
        wallTs, bootTick, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
        ballotRevealed, revealCount,
        reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
       >>

\* 4. Atomic ballot reveal attempt (WHERE revealed = 0)
RevealAttempt ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF ~ballotRevealed THEN
           /\ ballotRevealed' = TRUE
           /\ revealCount' = revealCount + 1
       ELSE
           /\ UNCHANGED <<ballotRevealed, revealCount>>
    /\ UNCHANGED <<
        fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
        wallTs, bootTick, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
        propStatus, tallyCount,
        reqAccepted, reqSession, reqClaimed, reqRegistrant, reqFounding, reqIsOwner
       >>

\* 5. Legacy /portal/api/v1/nous/request attempt
NousReqAttempt(sess, claimed, founding, isOwner) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ reqSession' = sess
    /\ reqClaimed' = claimed
    /\ reqFounding' = founding
    /\ reqIsOwner' = isOwner
    /\ IF ~founding /\ claimed = sess /\ isOwner THEN
           /\ reqAccepted' = TRUE
           /\ reqRegistrant' = sess
       ELSE
           /\ reqAccepted' = FALSE
           /\ reqRegistrant' = 0
    /\ UNCHANGED <<
        fhAdmitted, fhSub, fhBound, fhActive, fhFrozen,
        wallTs, bootTick, w1Ts, w1Tick, w2Ts, w2Tick, latestWallet,
        propStatus, tallyCount, ballotRevealed, revealCount
       >>

\* Terminal stutter so TLC checks without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E sub \in Dids, bound \in Dids, active \in BOOLEAN, frozen \in BOOLEAN :
           FirehoseAttempt(sub, bound, active, frozen)
    \/ \E w \in {1, 2} : LinkWallet(w)
    \/ GridRestart
    \/ TallyAttempt
    \/ RevealAttempt
    \/ \E sess \in Dids, claimed \in Dids, founding \in BOOLEAN, isOwner \in BOOLEAN :
           NousReqAttempt(sess, claimed, founding, isOwner)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

InvFirehoseAuth ==
    fhAdmitted => (fhActive /\ fhBound = fhSub /\ ~fhFrozen)

InvAccountLinkRotation ==
    ResolvedWallet = latestWallet

InvGovAtomicTally ==
    /\ tallyCount <= 1
    /\ (propStatus = "tallied") <=> (tallyCount = 1)

InvGovAtomicReveal ==
    /\ revealCount <= 1
    /\ ballotRevealed <=> (revealCount = 1)

InvNousReqAuth ==
    reqAccepted => (~reqFounding /\ reqClaimed = reqSession /\ reqIsOwner /\ reqRegistrant = reqSession)

====
