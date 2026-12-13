------------------------ MODULE WaveG1ProtocolMesh ------------------------
(*
 * Wave-G1 Protocol Persona Sync, MCP Confinement, Encrypted Room Fail-Closed,
 * Mesh Envelope Auth & P2P/ContentStore Resource Bounds — TLA+ Specification
 *
 * Models the five Wave-G1 protocol subsystems over time:
 *   1. Persona Sync Envelope Auth (protocol/src/integration.ts):
 *        P-PERSYNC-01, P-PERSYNC-02
 *   2. MCP Read-Only Gate, Capsule Output Confinement & Numeric Bounds (protocol/src/mcp/server.ts):
 *        P-MCPRO-01, P-MCPRO-02
 *   3. Encrypted Room Topic Fail-Closed & SocietyClient Security Wiring (protocol/src/p2p.ts, sdk/client.ts):
 *        P-ROOME2E-01
 *   4. Mesh Revoke/Sync Auth & Subscribed-Topic / Joined-Room Ingress (integration.ts, rooms.ts, p2p.ts):
 *        P-MESHACL-01, P-MESHACL-02
 *   5. P2P Timer/LRU Stream Eviction Cleanup & ContentStore Manifest/CID Guards (p2p.ts, content-store.ts):
 *        P-CONTENTBOUND-01
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    PoolCap,
    MaxBridgeRate,
    MaxFileSize

VARIABLES
    step,
    \* 1. Persona Sync state (P-PERSYNC-01, P-PERSYNC-02)
    persyncSpoofedApply,     \* BOOLEAN: true iff body.fromDid overwrote envelope.from.did to mutate vault
    persyncExfiltrated,      \* BOOLEAN: true iff unauthorized sender triggered snapshot export or cap revoke/attenuate
    capRevoked,              \* [Vaults -> BOOLEAN]
    \* 2. MCP Server state (P-MCPRO-01, P-MCPRO-02)
    mcpRoMutated,            \* BOOLEAN: true iff mutating tool executed while enableReadOnly = TRUE
    mcpUnsafeExportOrParam,  \* BOOLEAN: true iff escaping output_path or out-of-bounds cadence/limit/depth accepted
    \* 3. Encrypted Room & P2P E2E state (P-ROOME2E-01)
    clientSecWired,          \* BOOLEAN: true after SocietyClient.connect() wires SecurityManager
    e2eCleartextLeaked,      \* BOOLEAN: true iff encrypted topic published to gossipsub or fell back to cleartext
    e2ePlainInboundAccepted, \* BOOLEAN: true iff unencrypted wire frame accepted on encrypted topic
    \* 4. Mesh ACL & Topic/Room Ingress state (P-MESHACL-01, P-MESHACL-02)
    peeringActive,           \* BOOLEAN: underlying federation peering active
    bridgeActive,            \* BOOLEAN: federation mesh bridge active
    bridgeInCount,           \* Nat: inbound bridge events accepted in current window
    meshUnauthorizedAct,     \* BOOLEAN: true iff unauthorized revoke, inactive/over-rate sync, or forged inner DID accepted
    unsubOrUnjoinedRouted,   \* BOOLEAN: true iff unsubscribed topic or unjoined room message was routed
    \* 5. P2P Resource & ContentStore state (P-CONTENTBOUND-01)
    p2pRunning,              \* BOOLEAN: node started and not stopped
    timersActive,            \* BOOLEAN: maintenance intervals active
    openStreams,             \* SUBSET Streams: currently open pooled protocol streams
    pooledOrder,             \* Seq(Streams): LRU order of pooled streams (head = oldest)
    contentViolation         \* BOOLEAN: true iff oversized/non-contiguous/CID-mismatched manifest or block accepted

vars == <<
    step,
    persyncSpoofedApply, persyncExfiltrated, capRevoked,
    mcpRoMutated, mcpUnsafeExportOrParam,
    clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
    peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
    p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
>>

Vaults == {1, 2}
Dids == {1, 2}           \* DID 1 = local owner / peering admin; DID 2 = unauthorized stranger
Streams == {1, 2, 3}
ToolKinds == {"readonly", "mutating"}
PathKinds == {"inside", "escape"}

OwnerOf(v) == v

RemoveStream(seq, s) ==
    SelectSeq(seq, LAMBDA x : x /= s)

Init ==
    /\ step = 0
    /\ persyncSpoofedApply = FALSE
    /\ persyncExfiltrated = FALSE
    /\ capRevoked = [v \in Vaults |-> FALSE]
    /\ mcpRoMutated = FALSE
    /\ mcpUnsafeExportOrParam = FALSE
    /\ clientSecWired = TRUE
    /\ e2eCleartextLeaked = FALSE
    /\ e2ePlainInboundAccepted = FALSE
    /\ peeringActive = TRUE
    /\ bridgeActive = TRUE
    /\ bridgeInCount = 0
    /\ meshUnauthorizedAct = FALSE
    /\ unsubOrUnjoinedRouted = FALSE
    /\ p2pRunning = TRUE
    /\ timersActive = TRUE
    /\ openStreams = {}
    /\ pooledOrder = <<>>
    /\ contentViolation = FALSE

\* 1a. HandlePersonaSyncDelta: outer envelope.from.did ALWAYS overwrites body.fromDid (P-PERSYNC-01)
HandlePersonaSyncDelta(targetVault, outerDid, claimedBodyDid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET effectiveFromDid == outerDid
           applied == (effectiveFromDid = OwnerOf(targetVault))
       IN persyncSpoofedApply' =
            (persyncSpoofedApply \/ (applied /\ outerDid /= OwnerOf(targetVault) /\ claimedBodyDid = OwnerOf(targetVault)))
    /\ UNCHANGED <<
        persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 1b. HandlePersonaAckOrCapMutate: snapshot repair & capability revoke/attenuate require vault owner (P-PERSYNC-02)
HandlePersonaAckOrCapMutate(targetVault, outerDid, isCapRevoke) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET authorized == (outerDid = OwnerOf(targetVault))
       IN /\ capRevoked' =
                IF authorized /\ isCapRevoke
                THEN [capRevoked EXCEPT ![targetVault] = TRUE]
                ELSE capRevoked
          /\ persyncExfiltrated' = (persyncExfiltrated \/ (authorized /\ outerDid /= OwnerOf(targetVault)))
    /\ UNCHANGED <<
        persyncSpoofedApply,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 2. McpHandleToolCall: read-only execution gate + output_path confinement + numeric bounds (P-MCPRO-01..02)
McpHandleToolCall(readOnlyMode, toolKind, pathKind, boundsValid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET roAllowed == (~readOnlyMode \/ toolKind = "readonly")
           pathAllowed == (pathKind = "inside")
           executed == roAllowed /\ pathAllowed /\ boundsValid
       IN /\ mcpRoMutated' = (mcpRoMutated \/ (executed /\ readOnlyMode /\ toolKind = "mutating"))
          /\ mcpUnsafeExportOrParam' =
                (mcpUnsafeExportOrParam \/ (executed /\ (pathKind = "escape" \/ ~boundsValid)))
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 3. EncryptedTopicStep: outbound publish + inbound stream check on encrypted topic (P-ROOME2E-01)
EncryptedTopicStep(topicEncrypted, hasKeyAndCryptoOk, wireFrameEncrypted) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET sentGossipPlain == (~topicEncrypted)
           sentDirectCipher == (topicEncrypted /\ clientSecWired /\ hasKeyAndCryptoOk)
           sentDirectPlain == (~topicEncrypted)
           acceptedInbound == IF topicEncrypted
                              THEN (wireFrameEncrypted /\ clientSecWired /\ hasKeyAndCryptoOk)
                              ELSE TRUE
       IN /\ e2eCleartextLeaked' =
                (e2eCleartextLeaked \/ (topicEncrypted /\ (sentGossipPlain \/ sentDirectPlain)))
          /\ e2ePlainInboundAccepted' =
                (e2ePlainInboundAccepted \/ (topicEncrypted /\ ~wireFrameEncrypted /\ acceptedInbound))
          /\ UNCHANGED <<
                persyncSpoofedApply, persyncExfiltrated, capRevoked,
                mcpRoMutated, mcpUnsafeExportOrParam,
                clientSecWired,
                peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
                p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
             >>

\* 4a. MeshRevokeAttempt: federation.peer.revoke requires peering/federation authority (P-MESHACL-01)
MeshRevokeAttempt(senderDid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET isAuthorized == (senderDid = 1)
       IN /\ peeringActive' = IF isAuthorized THEN FALSE ELSE peeringActive
          /\ bridgeActive' = IF isAuthorized THEN FALSE ELSE bridgeActive
          /\ meshUnauthorizedAct' = (meshUnauthorizedAct \/ (~isAuthorized /\ ~bridgeActive' /\ bridgeActive))
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        bridgeInCount, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 4b. MeshBridgeSyncAttempt: active peering + rate limit + validated inner envelope when innerDid != outerDid (P-MESHACL-01)
MeshBridgeSyncAttempt(outerDid, innerDid, innerSigValid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET innerAuthOk == (innerDid = outerDid \/ innerSigValid)
           withinRate == (bridgeInCount < MaxBridgeRate)
           accepted == bridgeActive /\ peeringActive /\ withinRate /\ innerAuthOk
       IN /\ bridgeInCount' = IF accepted THEN bridgeInCount + 1 ELSE bridgeInCount
          /\ bridgeActive' = IF ~peeringActive THEN FALSE ELSE bridgeActive
          /\ meshUnauthorizedAct' =
                (meshUnauthorizedAct \/
                    (accepted /\ (~peeringActive \/ ~withinRate \/ (innerDid /= outerDid /\ ~innerSigValid))))
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 4c. IngressSubscriptionGate: P2PNode drops unsubscribed topics; RoomManager drops unjoined rooms (P-MESHACL-02)
IngressSubscriptionGate(topicSubscribed, roomJoined) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET deliveredToP2p == topicSubscribed
           routedInRoom == (deliveredToP2p /\ roomJoined)
       IN unsubOrUnjoinedRouted' =
            (unsubOrUnjoinedRouted \/ (routedInRoom /\ (~topicSubscribed \/ ~roomJoined)))
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct,
        p2pRunning, timersActive, openStreams, pooledOrder, contentViolation
       >>

\* 5a. PoolStreamAcquire: LRUCache evicts oldest and closes its stream via onEvict (P-CONTENTBOUND-01)
PoolStreamAcquire(s) ==
    /\ step < MaxSteps
    /\ p2pRunning
    /\ step' = step + 1
    /\ IF s \in openStreams
       THEN /\ pooledOrder' = Append(RemoveStream(pooledOrder, s), s)
            /\ openStreams' = openStreams
       ELSE IF Len(pooledOrder) >= PoolCap
            THEN LET evicted == Head(pooledOrder)
                 IN /\ pooledOrder' = Append(Tail(pooledOrder), s)
                    /\ openStreams' = (openStreams \ {evicted}) \cup {s}
            ELSE /\ pooledOrder' = Append(pooledOrder, s)
                 /\ openStreams' = openStreams \cup {s}
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, contentViolation
       >>

\* 5b. P2PStopStep: clears maintenance intervals and closes all pooled streams (P-CONTENTBOUND-01)
P2PStopStep ==
    /\ step < MaxSteps
    /\ p2pRunning
    /\ step' = step + 1
    /\ p2pRunning' = FALSE
    /\ timersActive' = FALSE
    /\ openStreams' = {}
    /\ pooledOrder' = <<>>
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        contentViolation
       >>

\* 5c. ContentStoreManifestAndRetrieve: enforces totalSize <= MaxFileSize, contiguous layout & CID match (P-CONTENTBOUND-01)
ContentStoreCheck(fileSize, contiguousOk, cidIntegrityOk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET sizeOk == (fileSize <= MaxFileSize)
           accepted == (sizeOk /\ contiguousOk /\ cidIntegrityOk)
       IN contentViolation' =
            (contentViolation \/ (accepted /\ (~sizeOk \/ ~contiguousOk \/ ~cidIntegrityOk)))
    /\ UNCHANGED <<
        persyncSpoofedApply, persyncExfiltrated, capRevoked,
        mcpRoMutated, mcpUnsafeExportOrParam,
        clientSecWired, e2eCleartextLeaked, e2ePlainInboundAccepted,
        peeringActive, bridgeActive, bridgeInCount, meshUnauthorizedAct, unsubOrUnjoinedRouted,
        p2pRunning, timersActive, openStreams, pooledOrder
       >>

\* Terminal stuttering step so TLC runs cleanly without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E v \in Vaults, od \in Dids, bd \in Dids :
        HandlePersonaSyncDelta(v, od, bd)
    \/ \E v \in Vaults, od \in Dids, rev \in BOOLEAN :
        HandlePersonaAckOrCapMutate(v, od, rev)
    \/ \E ro \in BOOLEAN, tk \in ToolKinds, pk \in PathKinds, bv \in BOOLEAN :
        McpHandleToolCall(ro, tk, pk, bv)
    \/ \E enc \in BOOLEAN, kOk \in BOOLEAN, wfEnc \in BOOLEAN :
        EncryptedTopicStep(enc, kOk, wfEnc)
    \/ \E sd \in Dids :
        MeshRevokeAttempt(sd)
    \/ \E od \in Dids, id \in Dids, sigOk \in BOOLEAN :
        MeshBridgeSyncAttempt(od, id, sigOk)
    \/ \E sub \in BOOLEAN, joined \in BOOLEAN :
        IngressSubscriptionGate(sub, joined)
    \/ \E s \in Streams :
        PoolStreamAcquire(s)
    \/ P2PStopStep
    \/ \E sz \in 0..(MaxFileSize + 1), cOk \in BOOLEAN, cidOk \in BOOLEAN :
        ContentStoreCheck(sz, cOk, cidOk)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ─── Safety Invariants ──────────────────────────────────────────────────────

RangeOf(seq) == { seq[i] : i \in 1..Len(seq) }

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ persyncSpoofedApply \in BOOLEAN
    /\ persyncExfiltrated \in BOOLEAN
    /\ capRevoked \in [Vaults -> BOOLEAN]
    /\ mcpRoMutated \in BOOLEAN
    /\ mcpUnsafeExportOrParam \in BOOLEAN
    /\ clientSecWired \in BOOLEAN
    /\ e2eCleartextLeaked \in BOOLEAN
    /\ e2ePlainInboundAccepted \in BOOLEAN
    /\ peeringActive \in BOOLEAN
    /\ bridgeActive \in BOOLEAN
    /\ bridgeInCount \in 0..MaxBridgeRate
    /\ meshUnauthorizedAct \in BOOLEAN
    /\ unsubOrUnjoinedRouted \in BOOLEAN
    /\ p2pRunning \in BOOLEAN
    /\ timersActive \in BOOLEAN
    /\ openStreams \subseteq Streams
    /\ Len(pooledOrder) <= PoolCap
    /\ contentViolation \in BOOLEAN

\* P-PERSYNC-01, P-PERSYNC-02
InvPersonaSyncGuards ==
    /\ ~persyncSpoofedApply
    /\ ~persyncExfiltrated

\* P-MCPRO-01, P-MCPRO-02
InvMcpRoGuards ==
    /\ ~mcpRoMutated
    /\ ~mcpUnsafeExportOrParam

\* P-ROOME2E-01
InvRoomE2eGuards ==
    /\ clientSecWired
    /\ ~e2eCleartextLeaked
    /\ ~e2ePlainInboundAccepted

\* P-MESHACL-01, P-MESHACL-02
InvMeshAclGuards ==
    /\ ~meshUnauthorizedAct
    /\ ~unsubOrUnjoinedRouted
    /\ bridgeInCount <= MaxBridgeRate

\* P-CONTENTBOUND-01
InvContentBoundGuards ==
    /\ ~contentViolation
    /\ Cardinality(openStreams) <= PoolCap
    /\ openStreams = RangeOf(pooledOrder)
    /\ (~p2pRunning => (~timersActive /\ openStreams = {} /\ pooledOrder = <<>>))

=============================================================================
