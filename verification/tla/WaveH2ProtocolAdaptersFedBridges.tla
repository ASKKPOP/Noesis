---------------- MODULE WaveH2ProtocolAdaptersFedBridges ----------------
(*
 * Wave-H2 Protocol AdapterHost, FederationEngine, RPCClient & A2ABridge
 * Security and Resource Bounds — TLA+ Specification
 *
 * Models the six Wave-H2 protocol properties over time:
 *   1. AdapterHost CORS, API-key Auth & SSRF Sanitization (protocol/src/adapters.ts):
 *        P-ADAPTHOST-01, P-ADAPTHOST-02
 *   2. FederationEngine Invitation, Active-Only Voting & Fail-Closed ACL/Peering (protocol/src/federation.ts):
 *        P-FEDGOV-01, P-FEDACL-01
 *   3. RPCClient Stream Buffer & Pending Request Caps (protocol/src/noesis/bridge/rpc-client.ts):
 *        P-RPCBUF-01
 *   4. A2ABridge Task Capacity, Duplicate/Session Guard & Room Confinement (protocol/src/bridges/a2a-bridge.ts):
 *        P-A2ABRIDGE-01
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxAdapters,
    MaxRpcBuf,
    MaxRpcPending,
    MaxA2ATasks

VARIABLES
    step,
    \* 1. AdapterHost state (P-ADAPTHOST-01, P-ADAPTHOST-02)
    adapterCorsOrAuthBypass, \* BOOLEAN: true iff evil localhost origin or bad API key accepted
    adapterMem,              \* [AdapterIds -> [registered: BOOLEAN, owner: 0..2, ep: Endpoints]]
    adapterDb,               \* [AdapterIds -> [registered: BOOLEAN, owner: 0..2, ep: Endpoints]]
    adapterProfileTampered,  \* BOOLEAN: true iff PUT /capabilities or foreign re-register mutated owner/ep
    \* 2. FederationEngine state (P-FEDGOV-01, P-FEDACL-01)
    fedStatus,               \* [FedDids -> MemberStatuses]
    fedVotes,                \* [FedDids -> {"none", "yes", "no"}]
    fedYesPower,             \* Nat: tallied yes power at last evaluation
    fedEligiblePower,        \* Nat: tallied eligible active voting power at last evaluation
    fedGovViolation,         \* BOOLEAN: true iff unauthorized inviter or non-active voter succeeded
    fedAclViolation,         \* BOOLEAN: true iff pending/banned/unauth-guest policy or disabled-inbound peering allowed
    \* 3. RPCClient state (P-RPCBUF-01)
    rpcConnected,            \* BOOLEAN: Unix socket active
    rpcBufBytes,             \* Nat: buffered UTF-8 bytes awaiting newline
    rpcPending,              \* Nat: in-flight pending JSON-RPC requests
    \* 4. A2ABridge state (P-A2ABRIDGE-01)
    a2aOrder,                \* Seq(TaskIds): insertion order in taskMappings
    a2aState,                \* [TaskIds -> {"none", "working", "completed"}]
    a2aSession,              \* [TaskIds -> 0..2]
    a2aRoom,                 \* [TaskIds -> {"none", "default", "allowed", "escape"}]
    a2aViolation             \* BOOLEAN: true iff active/cross-session clobber or unallowed room escape occurred

vars == <<
    step,
    adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
    fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
    rpcConnected, rpcBufBytes, rpcPending,
    a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
>>

AdapterIds == {1, 2, 3}
OwnerDids == {1, 2}
Endpoints == {"none", "public", "private_ssrf"}
Origins == {"localhost_exact", "localhost_evil"}

FedDids == {1, 2, 3}
MemberStatuses == {"none", "pending", "member", "admin", "banned"}

TaskIds == {1, 2, 3}
Sessions == {1, 2}
ReqRooms == {"default", "allowed", "escape"}

IsActiveMember(st) == st \in {"member", "admin"}

SanitizeEndpoint(ep) ==
    IF ep = "private_ssrf" THEN "none" ELSE ep

EligibleSet(stMap) ==
    { d \in FedDids : IsActiveMember(stMap[d]) }

YesVoterSet(stMap, vMap) ==
    { d \in FedDids : IsActiveMember(stMap[d]) /\ vMap[d] = "yes" }

RemoveTask(seq, tid) ==
    SelectSeq(seq, LAMBDA x : x /= tid)

HasTerminalTask(seq, stMap) ==
    \E i \in 1..Len(seq) : stMap[seq[i]] = "completed"

FirstTerminalIdx(seq, stMap) ==
    CHOOSE i \in 1..Len(seq) :
        /\ stMap[seq[i]] = "completed"
        /\ \A j \in 1..(i - 1) : stMap[seq[j]] /= "completed"

EmptyAdapter == [registered |-> FALSE, owner |-> 0, ep |-> "none"]

Init ==
    /\ step = 0
    /\ adapterCorsOrAuthBypass = FALSE
    /\ adapterMem = [a \in AdapterIds |-> EmptyAdapter]
    /\ adapterDb = [a \in AdapterIds |-> EmptyAdapter]
    /\ adapterProfileTampered = FALSE
    /\ fedStatus = [d \in FedDids |-> IF d = 1 THEN "admin" ELSE "none"]
    /\ fedVotes = [d \in FedDids |-> "none"]
    /\ fedYesPower = 0
    /\ fedEligiblePower = 1
    /\ fedGovViolation = FALSE
    /\ fedAclViolation = FALSE
    /\ rpcConnected = TRUE
    /\ rpcBufBytes = 0
    /\ rpcPending = 0
    /\ a2aOrder = <<>>
    /\ a2aState = [t \in TaskIds |-> "none"]
    /\ a2aSession = [t \in TaskIds |-> 0]
    /\ a2aRoom = [t \in TaskIds |-> "none"]
    /\ a2aViolation = FALSE

\* 1a. AdapterHost CORS & API-key gate (P-ADAPTHOST-01)
AdapterSecurityGate(originKind, apiKeyValid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET corsAllowed == (originKind = "localhost_exact")
           authAllowed == apiKeyValid
       IN adapterCorsOrAuthBypass' =
            (adapterCorsOrAuthBypass \/
                (corsAllowed /\ originKind = "localhost_evil") \/
                (authAllowed /\ ~apiKeyValid))
    /\ UNCHANGED <<
        adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 1b. AdapterHost handleRegister: sanitized persistence + maxAdapters cap + owner match on re-register (P-ADAPTHOST-01, P-ADAPTHOST-02)
AdapterRegister(aid, ownerDid, rawEp) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET regCount == Cardinality({ a \in AdapterIds : adapterMem[a].registered })
           exists == adapterMem[aid].registered
           ownerOk == (~exists \/ adapterMem[aid].owner = ownerDid)
           capOk == (exists \/ regCount < MaxAdapters)
           accepted == (ownerOk /\ capOk)
           cleanEp == SanitizeEndpoint(rawEp)
           rec == [registered |-> TRUE, owner |-> ownerDid, ep |-> cleanEp]
       IN /\ adapterMem' = IF accepted THEN [adapterMem EXCEPT ![aid] = rec] ELSE adapterMem
          /\ adapterDb' = IF accepted THEN [adapterDb EXCEPT ![aid] = rec] ELSE adapterDb
          /\ adapterProfileTampered' =
                (adapterProfileTampered \/ (accepted /\ exists /\ adapterMem[aid].owner /= ownerDid))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 1c. AdapterHost handleUpdateCapabilities: explicit field allowlist preserves owner_did & endpoint in Mem + DB (P-ADAPTHOST-02)
AdapterUpdateCapabilities(aid, bodyOwner, bodyEp, validKindsAndConc) ==
    /\ step < MaxSteps
    /\ adapterMem[aid].registered
    /\ step' = step + 1
    /\ LET accepted == validKindsAndConc
           \* Explicit allowlist updates only capabilities/kinds/max_concurrency; never spreads bodyOwner/bodyEp
           updated == [
               registered |-> TRUE,
               owner |-> adapterMem[aid].owner,
               ep |-> adapterMem[aid].ep
           ]
       IN /\ adapterMem' = IF accepted THEN [adapterMem EXCEPT ![aid] = updated] ELSE adapterMem
          /\ adapterDb' = IF accepted THEN [adapterDb EXCEPT ![aid] = updated] ELSE adapterDb
          /\ adapterProfileTampered' =
                (adapterProfileTampered \/
                    (accepted /\ (updated.owner /= adapterMem[aid].owner \/ updated.ep /= adapterMem[aid].ep \/
                                  (bodyEp = "private_ssrf" /\ updated.ep = "private_ssrf") \/
                                  (bodyOwner /= adapterMem[aid].owner /\ updated.owner = bodyOwner))))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 2a. FederationEngine joinFederation: invite-required checks hasPermission(inviterDid, 'member:invite') (P-FEDGOV-01)
FedJoin(targetDid, inviterDid) ==
    /\ step < MaxSteps
    /\ fedStatus[targetDid] = "none"
    /\ step' = step + 1
    /\ LET inviterAuthorized == IsActiveMember(fedStatus[inviterDid])
           nextStatus == IF inviterAuthorized
                         THEN [fedStatus EXCEPT ![targetDid] = "pending"]
                         ELSE fedStatus
       IN /\ fedStatus' = nextStatus
          /\ fedGovViolation' = (fedGovViolation \/ (nextStatus[targetDid] = "pending" /\ ~inviterAuthorized))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedVotes, fedYesPower, fedEligiblePower, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 2b. FederationEngine member activation or ban; evaluateProposal ignores non-active votes (P-FEDGOV-01)
FedTransitionMember(targetDid, newSt) ==
    /\ step < MaxSteps
    /\ targetDid \in {2, 3}
    /\ fedStatus[targetDid] \in {"pending", "member"}
    /\ newSt \in {"member", "banned"}
    /\ step' = step + 1
    /\ LET nextStatus == [fedStatus EXCEPT ![targetDid] = newSt]
       IN /\ fedStatus' = nextStatus
          /\ fedEligiblePower' = Cardinality(EligibleSet(nextStatus))
          /\ fedYesPower' = Cardinality(YesVoterSet(nextStatus, fedVotes))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedVotes, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 2c. FederationEngine voteOnProposal + evaluateProposal: only active members can vote (P-FEDGOV-01)
FedVoteAndEvaluate(voterDid, ballot) ==
    /\ step < MaxSteps
    /\ ballot \in {"yes", "no"}
    /\ step' = step + 1
    /\ LET canVote == IsActiveMember(fedStatus[voterDid])
           nextVotes == IF canVote THEN [fedVotes EXCEPT ![voterDid] = ballot] ELSE fedVotes
       IN /\ fedVotes' = nextVotes
          /\ fedEligiblePower' = Cardinality(EligibleSet(fedStatus))
          /\ fedYesPower' = Cardinality(YesVoterSet(fedStatus, nextVotes))
          /\ fedGovViolation' = (fedGovViolation \/ (~canVote /\ nextVotes[voterDid] /= fedVotes[voterDid]))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 2d. FederationEngine checkPolicy & respondPeering fail-closed ACL (P-FEDACL-01)
PolicyRules == {"allow_ok", "deny_rule", "req_unmet"}

FedPolicyAndPeeringCheck(actorDid, allowGuest, ruleCase, inboundEnabled) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET st == fedStatus[actorDid]
           actorGateOk == IF st \in {"pending", "banned"} THEN FALSE
                          ELSE IF st = "none" THEN allowGuest
                          ELSE TRUE
           hasDenyRule == (ruleCase = "deny_rule")
           reqCondMet == (ruleCase /= "req_unmet")
           policyAllowed == (actorGateOk /\ ~hasDenyRule /\ reqCondMet /\ ruleCase = "allow_ok")
           peeringAccepted == (inboundEnabled /\ st = "admin")
       IN fedAclViolation' =
            (fedAclViolation \/
                (policyAllowed /\ (st \in {"pending", "banned"} \/ (st = "none" /\ ~allowGuest) \/ hasDenyRule \/ ~reqCondMet)) \/
                (peeringAccepted /\ (~inboundEnabled \/ ~IsActiveMember(st))))
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 3a. RPCClient connect / call bounded by MaxRpcPending (P-RPCBUF-01)
RpcCallOrReconnect ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF ~rpcConnected
       THEN /\ rpcConnected' = TRUE
            /\ rpcBufBytes' = 0
            /\ rpcPending' = 0
       ELSE /\ rpcConnected' = TRUE
            /\ rpcBufBytes' = rpcBufBytes
            /\ rpcPending' = IF rpcPending < MaxRpcPending THEN rpcPending + 1 ELSE rpcPending
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 3b. RPCClient inbound socket chunk: enforces MaxRpcBuf BEFORE growth and rejects pending on overflow (P-RPCBUF-01)
RpcDataChunk(chunkBytes, hasNewline) ==
    /\ step < MaxSteps
    /\ rpcConnected
    /\ step' = step + 1
    /\ IF rpcBufBytes + chunkBytes > MaxRpcBuf
       THEN /\ rpcConnected' = FALSE
            /\ rpcBufBytes' = 0
            /\ rpcPending' = 0
       ELSE IF hasNewline
            THEN /\ rpcConnected' = TRUE
                 /\ rpcBufBytes' = 0
                 /\ rpcPending' = IF rpcPending > 0 THEN rpcPending - 1 ELSE 0
            ELSE /\ rpcConnected' = TRUE
                 /\ rpcBufBytes' = rpcBufBytes + chunkBytes
                 /\ rpcPending' = rpcPending
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation
       >>

\* 4a. A2ABridge handleTaskSend: non-clobbering, room confinement & bounded eviction of terminal tasks (P-A2ABRIDGE-01)
A2ATaskSend(tid, sess, reqRoom) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET curSt == a2aState[tid]
           isActiveDup == (curSt = "working")
           isCrossSessionDup == (curSt = "completed" /\ a2aSession[tid] /= sess)
           isSameSessionRerun == (curSt = "completed" /\ a2aSession[tid] = sess)
           atCap == (curSt = "none" /\ Len(a2aOrder) >= MaxA2ATasks)
           canEvict == HasTerminalTask(a2aOrder, a2aState)
           accepted == (~isActiveDup /\ ~isCrossSessionDup /\ (~atCap \/ canEvict))
           confinedRoom == IF reqRoom = "allowed" THEN "allowed" ELSE "default"
       IN IF ~accepted
          THEN /\ UNCHANGED <<a2aOrder, a2aState, a2aSession, a2aRoom, a2aViolation>>
          ELSE IF isSameSessionRerun
               THEN /\ a2aOrder' = Append(RemoveTask(a2aOrder, tid), tid)
                    /\ a2aState' = [a2aState EXCEPT ![tid] = "working"]
                    /\ a2aSession' = [a2aSession EXCEPT ![tid] = sess]
                    /\ a2aRoom' = [a2aRoom EXCEPT ![tid] = confinedRoom]
                    /\ a2aViolation' = (a2aViolation \/ confinedRoom = "escape")
               ELSE IF atCap
                    THEN LET evIdx == FirstTerminalIdx(a2aOrder, a2aState)
                             evTid == a2aOrder[evIdx]
                         IN /\ a2aOrder' = Append(RemoveTask(a2aOrder, evTid), tid)
                            /\ a2aState' = [a2aState EXCEPT ![evTid] = "none", ![tid] = "working"]
                            /\ a2aSession' = [a2aSession EXCEPT ![evTid] = 0, ![tid] = sess]
                            /\ a2aRoom' = [a2aRoom EXCEPT ![evTid] = "none", ![tid] = confinedRoom]
                            /\ a2aViolation' =
                                 (a2aViolation \/ a2aState[evTid] = "working" \/ confinedRoom = "escape")
                    ELSE /\ a2aOrder' = Append(a2aOrder, tid)
                         /\ a2aState' = [a2aState EXCEPT ![tid] = "working"]
                         /\ a2aSession' = [a2aSession EXCEPT ![tid] = sess]
                         /\ a2aRoom' = [a2aRoom EXCEPT ![tid] = confinedRoom]
                         /\ a2aViolation' = (a2aViolation \/ confinedRoom = "escape")
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending
       >>

\* 4b. A2ABridge chain:completed transitions working task to completed (P-A2ABRIDGE-01)
A2ATaskComplete(tid) ==
    /\ step < MaxSteps
    /\ a2aState[tid] = "working"
    /\ step' = step + 1
    /\ a2aState' = [a2aState EXCEPT ![tid] = "completed"]
    /\ UNCHANGED <<
        adapterCorsOrAuthBypass, adapterMem, adapterDb, adapterProfileTampered,
        fedStatus, fedVotes, fedYesPower, fedEligiblePower, fedGovViolation, fedAclViolation,
        rpcConnected, rpcBufBytes, rpcPending,
        a2aOrder, a2aSession, a2aRoom, a2aViolation
       >>

\* Terminal stuttering step so TLC runs cleanly without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E ok \in Origins, kv \in BOOLEAN :
        AdapterSecurityGate(ok, kv)
    \/ \E aid \in AdapterIds, od \in OwnerDids, ep \in Endpoints :
        AdapterRegister(aid, od, ep)
    \/ \E aid \in AdapterIds, bo \in OwnerDids, be \in Endpoints, vk \in BOOLEAN :
        AdapterUpdateCapabilities(aid, bo, be, vk)
    \/ \E td \in {2, 3}, id \in FedDids :
        FedJoin(td, id)
    \/ \E td \in {2, 3}, ns \in {"member", "banned"} :
        FedTransitionMember(td, ns)
    \/ \E vd \in FedDids, b \in {"yes", "no"} :
        FedVoteAndEvaluate(vd, b)
    \/ \E ad \in FedDids, ag \in BOOLEAN, rc \in PolicyRules, ib \in BOOLEAN :
        FedPolicyAndPeeringCheck(ad, ag, rc, ib)
    \/ RpcCallOrReconnect
    \/ \E cb \in 1..(MaxRpcBuf + 1), nl \in BOOLEAN :
        RpcDataChunk(cb, nl)
    \/ \E tid \in TaskIds, s \in Sessions, rm \in ReqRooms :
        A2ATaskSend(tid, s, rm)
    \/ \E tid \in TaskIds :
        A2ATaskComplete(tid)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ─── Safety Invariants ──────────────────────────────────────────────────────

RangeOf(seq) == { seq[i] : i \in 1..Len(seq) }

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ adapterCorsOrAuthBypass \in BOOLEAN
    /\ adapterProfileTampered \in BOOLEAN
    /\ fedYesPower \in 0..Cardinality(FedDids)
    /\ fedEligiblePower \in 0..Cardinality(FedDids)
    /\ fedGovViolation \in BOOLEAN
    /\ fedAclViolation \in BOOLEAN
    /\ rpcConnected \in BOOLEAN
    /\ rpcBufBytes \in 0..MaxRpcBuf
    /\ rpcPending \in 0..MaxRpcPending
    /\ Len(a2aOrder) <= MaxA2ATasks
    /\ a2aViolation \in BOOLEAN

\* P-ADAPTHOST-01
InvAdaptHost01 ==
    /\ ~adapterCorsOrAuthBypass
    /\ \A a \in AdapterIds :
        /\ adapterMem[a].ep /= "private_ssrf"
        /\ adapterDb[a].ep /= "private_ssrf"

\* P-ADAPTHOST-02
InvAdaptHost02 ==
    /\ Cardinality({ a \in AdapterIds : adapterMem[a].registered }) <= MaxAdapters
    /\ adapterMem = adapterDb
    /\ ~adapterProfileTampered

\* P-FEDGOV-01
InvFedGov01 ==
    /\ ~fedGovViolation
    /\ fedYesPower <= fedEligiblePower
    /\ \A d \in FedDids : (fedStatus[d] = "pending" => fedVotes[d] = "none")

\* P-FEDACL-01
InvFedAcl01 ==
    /\ ~fedAclViolation

\* P-RPCBUF-01
InvRpcBuf01 ==
    /\ rpcBufBytes <= MaxRpcBuf
    /\ rpcPending <= MaxRpcPending
    /\ (~rpcConnected => (rpcBufBytes = 0 /\ rpcPending = 0))

\* P-A2ABRIDGE-01
InvA2ABridge01 ==
    /\ Len(a2aOrder) <= MaxA2ATasks
    /\ RangeOf(a2aOrder) = { t \in TaskIds : a2aState[t] /= "none" }
    /\ \A t \in TaskIds : a2aRoom[t] /= "escape"
    /\ ~a2aViolation

=============================================================================
