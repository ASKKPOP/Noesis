----------------------- MODULE ProtocolSecurityGuards -----------------------
(*
 * Protocol Security Guards — TLA+ Specification
 *
 * Models the three protocol security fixes:
 *   P-IDPROOF-01: IdentityProof binds expiresAt into signed challenge & validates finite bounds.
 *   P-IDPROOF-02: RoomManager.handleIdentityProof binds proof roomId & sender DID to envelope.
 *   P-SWP-01:     SWP validateEnvelope enforces finite id/did/ts/ttl, 0 < ttl <= MAX_TTL_MS,
 *                 ts <= now + MAX_CLOCK_SKEW_MS, and now - ts <= ttl.
 *   P-SWP-02:     Bounded TTL aligned with ReplayCache window prevents post-eviction replay.
 *   P-CAP-01:     PersonaCapabilityManager.validate walks parentTokenId; revoking/expiring any
 *                 ancestor invalidates all descendants.
 *   P-CAP-02:     PersonaCapabilityManager.validate fails closed when restricted domain/resource
 *                 is omitted.
 *   P-CAP-03:     PersonaCapabilityManager.attenuate keeps the narrower resource prefix so every
 *                 child resource is a subset of both parent and patch.
 *
 * Source files:
 *   protocol/src/identity-proof.ts
 *   protocol/src/rooms.ts
 *   protocol/src/swp.ts
 *   protocol/src/persona/capabilities.ts
 *)

EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxSteps,
    MaxClock,
    MaxProofTtl,
    MaxSwpTtl,
    ReplayWindow

VARIABLES
    step,
    now,
    \* IdentityProof state
    proofDid,
    proofRoom,
    proofTs,
    proofExp,
    verifiedPeers,
    \* SWP state
    replayCache,        \* subset of [id: {1,2}, cachedAt: 0..MaxClock]
    swpSeenIds,         \* set of msg ids ever accepted
    swpDoubleAccepted,  \* must remain FALSE
    swpInvalidAccepted, \* must remain FALSE
    \* PersonaCapability state (immutable tokens issued along chain: 1 -> 2 -> 3)
    capIssued,          \* subset of Tokens (starts with {1})
    capStatus,          \* [1..3 -> {"active", "revoked", "expired"}]
    capResDepth,        \* [1..3 -> 0..2] (0=broadest, 2=narrowest)
    capDomainRestricted,\* BOOLEAN
    capViolation        \* must remain FALSE

vars == <<
    step, now,
    proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
    replayCache, swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
    capIssued, capStatus, capResDepth, capDomainRestricted, capViolation
>>

Dids == {1, 2}
Rooms == {1, 2}
Tokens == {1, 2, 3}
Statuses == {"active", "revoked", "expired"}
Depths == {0, 1, 2}

Parent(t) == IF t = 1 THEN 0 ELSE t - 1

\* Narrowing: higher depth means strictly narrower prefix.
Narrow(p, c) == IF c >= p THEN c ELSE p

\* Ancestor chain active check for token t (1 -> 2 -> 3)
AncestorsActive(t) ==
    /\ capStatus[t] = "active"
    /\ (t >= 2 => capStatus[1] = "active")
    /\ (t = 3 => capStatus[2] = "active")

Init ==
    /\ step = 0
    /\ now = 0
    /\ proofDid = 1
    /\ proofRoom = 1
    /\ proofTs = 0
    /\ proofExp = 2
    /\ verifiedPeers = {}
    /\ replayCache = {}
    /\ swpSeenIds = {}
    /\ swpDoubleAccepted = FALSE
    /\ swpInvalidAccepted = FALSE
    /\ capIssued = {1}
    /\ capStatus = [t \in Tokens |-> "active"]
    /\ capResDepth = [t \in Tokens |-> 0]
    /\ capDomainRestricted = TRUE
    /\ capViolation = FALSE

\* Advance logical clock and evict expired replay-cache entries
AdvanceClock ==
    /\ step < MaxSteps
    /\ now < MaxClock
    /\ now' = now + 1
    /\ replayCache' = { e \in replayCache : (now + 1) <= e.cachedAt + ReplayWindow }
    /\ step' = step + 1
    /\ UNCHANGED <<
        proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
        swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
        capIssued, capStatus, capResDepth, capDomainRestricted, capViolation
       >>

\* P-IDPROOF-01 & P-IDPROOF-02: Submit an identity proof (possibly tampered exp/room/sender)
SubmitIdentityProof(envRoom, envSender, claimedDid, claimedRoom, claimedExp) ==
    /\ step < MaxSteps
    /\ LET valid ==
            /\ claimedRoom = envRoom
            /\ claimedDid = envSender
            /\ claimedDid = proofDid
            /\ claimedRoom = proofRoom
            /\ claimedExp = proofExp
            /\ now <= claimedExp
            /\ claimedExp > proofTs
            /\ claimedExp - proofTs <= MaxProofTtl
       IN verifiedPeers' = IF valid THEN verifiedPeers \cup {<<envRoom, claimedDid>>} ELSE verifiedPeers
    /\ step' = step + 1
    /\ UNCHANGED <<
        now, proofDid, proofRoom, proofTs, proofExp,
        replayCache, swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
        capIssued, capStatus, capResDepth, capDomainRestricted, capViolation
       >>

\* P-SWP-01 & P-SWP-02: Deliver a signed SWP envelope (fixed ts per msgId, possibly bad TTL or replayed)
DeliverSwp(msgId, ttl) ==
    /\ step < MaxSteps
    /\ LET ts == IF msgId = 1 THEN 0 ELSE 1
           inCache == \E e \in replayCache : e.id = msgId
           ttlValid == ttl >= 1 /\ ttl <= MaxSwpTtl
           notFuture == ts <= now
           notExpired == now <= ts + ttl
           accepted == ttlValid /\ notFuture /\ notExpired /\ ~inCache
       IN /\ replayCache' = IF accepted THEN replayCache \cup {[id |-> msgId, cachedAt |-> now]} ELSE replayCache
          /\ swpSeenIds' = IF accepted THEN swpSeenIds \cup {msgId} ELSE swpSeenIds
          /\ swpDoubleAccepted' = (swpDoubleAccepted \/ (accepted /\ msgId \in swpSeenIds))
          /\ swpInvalidAccepted' = (swpInvalidAccepted \/ (accepted /\ (~ttlValid \/ ~notExpired)))
    /\ step' = step + 1
    /\ UNCHANGED <<
        now, proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
        capIssued, capStatus, capResDepth, capDomainRestricted, capViolation
       >>

\* P-CAP-03: Issue an attenuated child token with monotone resource narrowing
AttenuateCap(t, patchDepth) ==
    /\ step < MaxSteps
    /\ t \in {2, 3}
    /\ t \notin capIssued
    /\ Parent(t) \in capIssued
    /\ capStatus[Parent(t)] = "active"
    /\ capIssued' = capIssued \cup {t}
    /\ capResDepth' = [capResDepth EXCEPT ![t] = Narrow(capResDepth[Parent(t)], patchDepth)]
    /\ step' = step + 1
    /\ UNCHANGED <<
        now, proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
        replayCache, swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
        capStatus, capDomainRestricted, capViolation
       >>

\* P-CAP-01: Revoke or expire an issued token in the delegation chain
RevokeOrExpireCap(t, newStatus) ==
    /\ step < MaxSteps
    /\ t \in capIssued
    /\ newStatus \in {"revoked", "expired"}
    /\ capStatus[t] = "active"
    /\ capStatus' = [capStatus EXCEPT ![t] = newStatus]
    /\ step' = step + 1
    /\ UNCHANGED <<
        now, proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
        replayCache, swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
        capIssued, capResDepth, capDomainRestricted, capViolation
       >>

\* P-CAP-01, P-CAP-02, P-CAP-03: Validate capability access attempt
ValidateCap(t, domainProvided, reqDepth) ==
    /\ step < MaxSteps
    /\ t \in capIssued
    /\ LET allowed ==
            /\ AncestorsActive(t)
            /\ (~capDomainRestricted \/ domainProvided)
            /\ reqDepth >= capResDepth[t]
           unsafe ==
            /\ allowed
            /\ ( \/ ~AncestorsActive(t)
                 \/ (capDomainRestricted /\ ~domainProvided)
                 \/ reqDepth < capResDepth[1] )
       IN capViolation' = (capViolation \/ unsafe)
    /\ step' = step + 1
    /\ UNCHANGED <<
        now, proofDid, proofRoom, proofTs, proofExp, verifiedPeers,
        replayCache, swpSeenIds, swpDoubleAccepted, swpInvalidAccepted,
        capIssued, capStatus, capResDepth, capDomainRestricted
       >>

\* Terminal stuttering step so TLC completes without deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ AdvanceClock
    \/ \E envRoom \in Rooms, envSender \in Dids, cDid \in Dids, cRoom \in Rooms, cExp \in 0..5 :
        SubmitIdentityProof(envRoom, envSender, cDid, cRoom, cExp)
    \/ \E msgId \in {1, 2}, ttl \in 0..3 :
        DeliverSwp(msgId, ttl)
    \/ \E t \in {2, 3}, d \in Depths :
        AttenuateCap(t, d)
    \/ \E t \in Tokens, st \in {"revoked", "expired"} :
        RevokeOrExpireCap(t, st)
    \/ \E t \in Tokens, dom \in BOOLEAN, reqD \in Depths :
        ValidateCap(t, dom, reqD)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ─── Invariants ──────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ now \in 0..MaxClock
    /\ proofDid \in Dids
    /\ proofRoom \in Rooms
    /\ verifiedPeers \subseteq (Rooms \X Dids)
    /\ swpDoubleAccepted \in BOOLEAN
    /\ swpInvalidAccepted \in BOOLEAN
    /\ capIssued \subseteq Tokens
    /\ capStatus \in [Tokens -> Statuses]
    /\ capResDepth \in [Tokens -> Depths]
    /\ capDomainRestricted \in BOOLEAN
    /\ capViolation \in BOOLEAN

\* P-IDPROOF-01 & P-IDPROOF-02: Only the exact signed (proofRoom, proofDid) can ever be verified
IdentityProofBound ==
    \A pair \in verifiedPeers : pair = <<proofRoom, proofDid>>

\* P-SWP-01 & P-SWP-02: No invalid TTL/expired envelope and no post-eviction replay is accepted
SwpSafety ==
    /\ ~swpInvalidAccepted
    /\ ~swpDoubleAccepted

\* P-CAP-01, P-CAP-02, P-CAP-03: Ancestor revocation, fail-closed caveats, monotone narrowing
CapabilitySafety ==
    /\ ~capViolation
    /\ \A t \in capIssued : t >= 2 => capResDepth[t] >= capResDepth[Parent(t)]

=============================================================================
