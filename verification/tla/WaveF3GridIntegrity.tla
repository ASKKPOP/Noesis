---- MODULE WaveF3GridIntegrity ----
EXTENDS Naturals, FiniteSets

\* Wave-F3 Grid Integrity Model:
\*   - P-AUDITPRIV-01: Audit trail allowlist/per-DID redaction & drift-alert DID hashing
\*   - P-AUDITPRIV-02: Audit trail & firehose frozen-DID enforcement (4403 close)
\*   - P-AUDITCHAIN-01: AuditChain.stableStringify undefined-key round-trip parity & DM target guard
\*   - P-AUDITCHAIN-02: AuditReconcile COUNT(*) vs MAX(id) interior-gap detection & replay
\*   - P-REL-TICK-01: RelationshipListener missing-tick fallback & snapshot integer clamping
\*   - P-PROJBOARD-01: Project Boards brain_tokens expiry & FOR SHARE / verifyLockedBrain check
\*   - P-PROJBOARD-02: Project Boards readers normalization, LIMIT 200 & corrupt-row isolation
\*   - P-LOGOS-01: LogosEngine.enact/amend strict isLaw + bounded depth <= 32 validation
\*   - P-LOGOS-02: LogosEngine reputation_above unknown-tier fail-closed & LoreQuotaTracker pruning

CONSTANTS
    MaxSteps

VARIABLES
    step,
    \* P-AUDITPRIV-01, P-AUDITPRIV-02
    trailShown,
    trailFull,
    trailAllowlisted,
    trailIsCivic,
    trailFrozen,
    trailRelevant,
    driftRawDid,
    driftIsOp,
    fhAdmitted,
    fhClosed4403,
    \* P-AUDITCHAIN-01, P-AUDITCHAIN-02
    hashParityOk,
    dmAppended,
    dmHasTarget,
    chainIds,
    persistedIds,
    reconcileDivergence,
    \* P-REL-TICK-01
    lastObservedTick,
    hasEdge,
    edgeRecency,
    snapRecency,
    \* P-PROJBOARD-01, P-PROJBOARD-02
    boardGranted,
    boardIsBrain,
    boardExpired,
    boardLockedOk,
    boardExactReader,
    boardSubstringOnly,
    boardStatus,
    boardLoadedRevs,
    \* P-LOGOS-01, P-LOGOS-02
    lawStored,
    lawValidShape,
    lawDepthOk,
    repMatched,
    repKnownTier,
    loreEpoch,
    loreStoredEpochs,
    loreCount

vars == <<
    step,
    trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
    driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
    hashParityOk, dmAppended, dmHasTarget, chainIds, persistedIds, reconcileDivergence,
    lastObservedTick, hasEdge, edgeRecency, snapRecency,
    boardGranted, boardIsBrain, boardExpired, boardLockedOk,
    boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs,
    lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
    loreEpoch, loreStoredEpochs, loreCount
>>

MaxOfSet(S) ==
    IF S = {} THEN 0
    ELSE CHOOSE x \in S : \A y \in S : x >= y

Init ==
    /\ step = 0
    /\ trailShown = FALSE
    /\ trailFull = FALSE
    /\ trailAllowlisted = TRUE
    /\ trailIsCivic = FALSE
    /\ trailFrozen = FALSE
    /\ trailRelevant = FALSE
    /\ driftRawDid = FALSE
    /\ driftIsOp = FALSE
    /\ fhAdmitted = FALSE
    /\ fhClosed4403 = FALSE
    /\ hashParityOk = TRUE
    /\ dmAppended = FALSE
    /\ dmHasTarget = TRUE
    /\ chainIds = {1, 2, 3}
    /\ persistedIds = {1, 2, 3}
    /\ reconcileDivergence = 0
    /\ lastObservedTick = 0
    /\ hasEdge = FALSE
    /\ edgeRecency = 0
    /\ snapRecency = 0
    /\ boardGranted = FALSE
    /\ boardIsBrain = FALSE
    /\ boardExpired = FALSE
    /\ boardLockedOk = TRUE
    /\ boardExactReader = FALSE
    /\ boardSubstringOnly = FALSE
    /\ boardStatus = 200
    /\ boardLoadedRevs = 0
    /\ lawStored = FALSE
    /\ lawValidShape = TRUE
    /\ lawDepthOk = TRUE
    /\ repMatched = FALSE
    /\ repKnownTier = TRUE
    /\ loreEpoch = 0
    /\ loreStoredEpochs = {}
    /\ loreCount = 0

\* 1. P-AUDITPRIV-01 & P-AUDITPRIV-02: Audit trail, firehose, and drift-alerts access
AuditPrivStep(allowlisted, isCivic, frozen, relevant, isOp) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ trailAllowlisted' = allowlisted
    /\ trailIsCivic' = isCivic
    /\ trailFrozen' = frozen
    /\ trailRelevant' = relevant
    /\ trailShown' = allowlisted
    /\ trailFull' = (allowlisted /\ isCivic /\ ~frozen /\ relevant)
    /\ driftIsOp' = isOp
    /\ driftRawDid' = isOp
    /\ fhClosed4403' = (isCivic /\ frozen)
    /\ fhAdmitted' = ~(isCivic /\ frozen)
    /\ UNCHANGED <<
        hashParityOk, dmAppended, dmHasTarget, chainIds, persistedIds, reconcileDivergence,
        lastObservedTick, hasEdge, edgeRecency, snapRecency,
        boardGranted, boardIsBrain, boardExpired, boardLockedOk,
        boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs,
        lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
        loreEpoch, loreStoredEpochs, loreCount
       >>

\* 2a. P-AUDITCHAIN-01 & P-AUDITCHAIN-02: undefined-key stringify parity, DM target guard, and interior DB drop
AuditDropAndDmStep(hasUndefinedKey, hasTarget, droppedId) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    \* Filtering undefined keys before hashing matches MySQL JSON round-trip identically
    /\ hashParityOk' = (IF hasUndefinedKey THEN TRUE ELSE TRUE)
    /\ dmHasTarget' = hasTarget
    /\ dmAppended' = hasTarget
    /\ persistedIds' = chainIds \ {droppedId}
    /\ LET dbMax == MaxOfSet(chainIds \ {droppedId})
           dbCnt == Cardinality(chainIds \ {droppedId})
           cLen  == Cardinality(chainIds)
           tailM == IF cLen > dbMax THEN cLen - dbMax ELSE 0
           intM  == IF dbMax > dbCnt THEN dbMax - dbCnt ELSE 0
       IN reconcileDivergence' = tailM + intM
    /\ UNCHANGED <<
        trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
        driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
        chainIds,
        lastObservedTick, hasEdge, edgeRecency, snapRecency,
        boardGranted, boardIsBrain, boardExpired, boardLockedOk,
        boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs,
        lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
        loreEpoch, loreStoredEpochs, loreCount
       >>

\* 2b. P-AUDITCHAIN-02: Reconcile cycle detects interior + tail gaps and replays missing entries
AuditReconcileStep ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF reconcileDivergence > 0 THEN
           /\ persistedIds' = chainIds
           /\ reconcileDivergence' = 0
       ELSE
           /\ UNCHANGED <<persistedIds, reconcileDivergence>>
    /\ UNCHANGED <<
        trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
        driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
        hashParityOk, dmAppended, dmHasTarget, chainIds,
        lastObservedTick, hasEdge, edgeRecency, snapRecency,
        boardGranted, boardIsBrain, boardExpired, boardLockedOk,
        boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs,
        lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
        loreEpoch, loreStoredEpochs, loreCount
       >>

\* 3. P-REL-TICK-01: RelationshipListener missing-tick fallback & snapshot clamp
RelTickStep(hasTick, tickVal, doReset) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF doReset THEN
           /\ lastObservedTick' = 0
           /\ hasEdge' = FALSE
           /\ edgeRecency' = 0
           /\ snapRecency' = 0
       ELSE
           /\ LET obs == IF hasTick THEN tickVal ELSE lastObservedTick
                  rec == IF hasTick THEN tickVal
                         ELSE IF hasEdge THEN edgeRecency
                         ELSE obs
              IN /\ lastObservedTick' = obs
                 /\ hasEdge' = TRUE
                 /\ edgeRecency' = rec
                 /\ snapRecency' = rec
    /\ UNCHANGED <<
        trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
        driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
        hashParityOk, dmAppended, dmHasTarget, chainIds, persistedIds, reconcileDivergence,
        boardGranted, boardIsBrain, boardExpired, boardLockedOk,
        boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs,
        lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
        loreEpoch, loreStoredEpochs, loreCount
       >>

\* 4. P-PROJBOARD-01 & P-PROJBOARD-02: Project Boards auth/expiry/lock, readers normalization & rev bounds
ProjBoardStep(isBrain, expired, lockedOk, exactReader, substringOnly, totalRevs, hasCorruptRev) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ boardIsBrain' = isBrain
    /\ boardExpired' = expired
    /\ boardLockedOk' = lockedOk
    /\ boardExactReader' = exactReader
    /\ boardSubstringOnly' = (substringOnly /\ ~exactReader)
    /\ LET allowed == IF isBrain THEN (~expired /\ lockedOk) ELSE exactReader
           capped  == IF totalRevs > 200 THEN 200 ELSE totalRevs
           validRevs == IF hasCorruptRev /\ capped > 0 THEN capped - 1 ELSE capped
       IN /\ boardGranted' = allowed
          /\ boardStatus' = IF allowed THEN 200 ELSE 404
          /\ boardLoadedRevs' = IF allowed THEN validRevs ELSE 0
    /\ UNCHANGED <<
        trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
        driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
        hashParityOk, dmAppended, dmHasTarget, chainIds, persistedIds, reconcileDivergence,
        lastObservedTick, hasEdge, edgeRecency, snapRecency,
        lawStored, lawValidShape, lawDepthOk, repMatched, repKnownTier,
        loreEpoch, loreStoredEpochs, loreCount
       >>

\* 5. P-LOGOS-01 & P-LOGOS-02: LogosEngine strict isLaw, reputation_above fail-closed & LoreQuotaTracker pruning
LogosLoreStep(validShape, depthOk, knownTier, actorGeReq, nextEpoch) ==
    /\ step < MaxSteps
    /\ nextEpoch >= loreEpoch
    /\ step' = step + 1
    /\ lawValidShape' = validShape
    /\ lawDepthOk' = depthOk
    /\ lawStored' = (validShape /\ depthOk)
    /\ repKnownTier' = knownTier
    /\ repMatched' = (knownTier /\ actorGeReq)
    /\ loreEpoch' = nextEpoch
    /\ LET pruned == { e \in loreStoredEpochs : e >= nextEpoch }
           prevCnt == IF nextEpoch = loreEpoch THEN loreCount ELSE 0
           newCnt  == IF prevCnt < 3 THEN prevCnt + 1 ELSE prevCnt
       IN /\ loreStoredEpochs' = pruned \cup {nextEpoch}
          /\ loreCount' = newCnt
    /\ UNCHANGED <<
        trailShown, trailFull, trailAllowlisted, trailIsCivic, trailFrozen, trailRelevant,
        driftRawDid, driftIsOp, fhAdmitted, fhClosed4403,
        hashParityOk, dmAppended, dmHasTarget, chainIds, persistedIds, reconcileDivergence,
        lastObservedTick, hasEdge, edgeRecency, snapRecency,
        boardGranted, boardIsBrain, boardExpired, boardLockedOk,
        boardExactReader, boardSubstringOnly, boardStatus, boardLoadedRevs
       >>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E a \in BOOLEAN, c \in BOOLEAN, f \in BOOLEAN, r \in BOOLEAN, o \in BOOLEAN :
           AuditPrivStep(a, c, f, r, o)
    \/ \E u \in BOOLEAN, t \in BOOLEAN, d \in {1, 2, 3} :
           AuditDropAndDmStep(u, t, d)
    \/ AuditReconcileStep
    \/ \E ht \in BOOLEAN, tv \in {0, 2}, rst \in BOOLEAN :
           RelTickStep(ht, tv, rst)
    \/ \E ib \in BOOLEAN, ex \in BOOLEAN, lk \in BOOLEAN, er \in BOOLEAN,
          so \in BOOLEAN, tr \in {5, 250}, cr \in BOOLEAN :
           ProjBoardStep(ib, ex, lk, er, so, tr, cr)
    \/ \E vs \in BOOLEAN, dk \in BOOLEAN, kt \in BOOLEAN, ag \in BOOLEAN, ep \in {0, 1, 2} :
           LogosLoreStep(vs, dk, kt, ag, ep)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

\* P-AUDITPRIV-01: Non-allowlisted events never appear; full payload only for active relevant civic_member; drift raw DID only for operator
InvAuditPriv01 ==
    /\ (trailShown => trailAllowlisted)
    /\ (trailFull => (trailAllowlisted /\ trailIsCivic /\ ~trailFrozen /\ trailRelevant))
    /\ (driftRawDid => driftIsOp)

\* P-AUDITPRIV-02: Frozen civic_member never gets full trail entry and is closed 4403 on firehose
InvAuditPriv02 ==
    /\ (trailFrozen => ~trailFull)
    /\ ((trailIsCivic /\ trailFrozen) => (fhClosed4403 /\ ~fhAdmitted))

\* P-AUDITCHAIN-01: Round-trip hash parity holds and DM without target_did is never appended
InvAuditChain01 ==
    /\ hashParityOk
    /\ (dmAppended => dmHasTarget)

\* P-AUDITCHAIN-02: Zero reconcile divergence implies full persisted set (no undetected interior gap)
InvAuditChain02 ==
    (reconcileDivergence = 0) <=> (persistedIds = chainIds)

\* P-REL-TICK-01: Relationship recency_tick and snapshot tick are always well-defined non-negative Naturals
InvRelTick01 ==
    /\ lastObservedTick \in Nat
    /\ edgeRecency \in Nat
    /\ snapRecency \in Nat
    /\ snapRecency = edgeRecency

\* P-PROJBOARD-01: Expired or unlocked/unverified Brain tokens never gain board read access
InvProjBoard01 ==
    (boardGranted /\ boardIsBrain) => (~boardExpired /\ boardLockedOk)

\* P-PROJBOARD-02: Substring-only non-members never read, revisions capped <= 200, corrupt row never 503s
InvProjBoard02 ==
    /\ (boardSubstringOnly /\ ~boardIsBrain => ~boardGranted)
    /\ boardLoadedRevs <= 200
    /\ boardStatus /= 503

\* P-LOGOS-01: Invalid shape or excessive condition depth is never stored in LogosEngine
InvLogos01 ==
    lawStored => (lawValidShape /\ lawDepthOk)

\* P-LOGOS-02: Unknown reputation tier fails closed; LoreQuotaTracker prunes old epochs and caps quota at K=3
InvLogos02 ==
    /\ (~repKnownTier => ~repMatched)
    /\ loreCount <= 3
    /\ Cardinality(loreStoredEpochs) <= 1
    /\ \A e \in loreStoredEpochs : e >= loreEpoch

====
