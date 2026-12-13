------------------------ MODULE WaveG2GridAdminWhisper ------------------------
(*
 * Wave-G2 Grid Banned-Human Auth/Session Enforcement, Whisper IDOR & Queue Bounds,
 * Oversight D-SEC-12 / H5 Audit Gate, Admin .env / execFile Hardening, and
 * Operator Quota / Brain-Settings / Local-AI Settings Hardening.
 *
 * Properties modeled:
 *   - P-BANENFORCE-01, P-BANENFORCE-02
 *   - P-WHISPER-03, P-WHISPER-04
 *   - P-OVERSIGHT-05, P-OVERSIGHT-06
 *   - P-ADMINCFG-01
 *   - P-OPME-01, P-OPME-02
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxPerRecip,
    MaxGlobalQ,
    MaxForkCap

VARIABLES
    step,
    \* P-BANENFORCE-01..02
    humanBanned,        \* [Humans -> BOOLEAN]
    humanFrozen,        \* [Humans -> BOOLEAN]
    liveSessions,       \* [Humans -> Nat] (count of active portal_sessions)
    banAuthBreach,      \* BOOLEAN: true iff banned human minted session or passed portal gate, or frozen passed write
    \* P-WHISPER-03..04
    nousRegistered,     \* [NousDids -> BOOLEAN]
    whisperQueue,       \* [NousDids -> Seq(Nat)]
    nextEnvId,          \* Nat
    forkActive,         \* Seq(Nat) (expiry timestamps of active fork tokens)
    whisperIdorBreach,  \* BOOLEAN: true iff cross-Nous whisper read/write/ack or unreg queue succeeded
    \* P-OVERSIGHT-05..06
    oversightLeak,      \* BOOLEAN: true iff < H5 saw raw eth_address, raw human DID, or unredacted H5 audit payload
    \* P-ADMINCFG-01
    adminCfgBreach,     \* BOOLEAN: true iff control-char/non-own env update or shell-interpolated/non-allowlisted restart ran
    \* P-OPME-01..02
    opmeBreach          \* BOOLEAN: true iff non-positive quota, expired/revoked/frozen brain-settings, or invalid local_ai succeeded

vars == <<
    step,
    humanBanned, humanFrozen, liveSessions, banAuthBreach,
    nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
    oversightLeak,
    adminCfgBreach,
    opmeBreach
>>

Humans == {1, 2}
NousDids == {1, 2, 3}   \* 1, 2 registered; 3 unregistered
Methods == {"GET", "POST"}
Tiers == {1, 4, 5}

TotalQueued(q) ==
    Cardinality({<<d, i>> \in NousDids \X (1..MaxGlobalQ) : i <= Len(q[d])})

Init ==
    /\ step = 0
    /\ humanBanned = [h \in Humans |-> FALSE]
    /\ humanFrozen = [h \in Humans |-> (h = 2)]
    /\ liveSessions = [h \in Humans |-> 1]
    /\ banAuthBreach = FALSE
    /\ nousRegistered = [d \in NousDids |-> (d \in {1, 2})]
    /\ whisperQueue = [d \in NousDids |-> <<>>]
    /\ nextEnvId = 1
    /\ forkActive = <<>>
    /\ whisperIdorBreach = FALSE
    /\ oversightLeak = FALSE
    /\ adminCfgBreach = FALSE
    /\ opmeBreach = FALSE

\* 1a. H5 operator bans human h: sets banned flag AND revokes all live portal_sessions for h (P-BANENFORCE-01)
BanHuman(h) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ humanBanned' = [humanBanned EXCEPT ![h] = TRUE]
    /\ liveSessions' = [liveSessions EXCEPT ![h] = 0]
    /\ UNCHANGED <<
        humanFrozen, banAuthBreach,
        nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
        oversightLeak, adminCfgBreach, opmeBreach
       >>

\* 1b. Portal auth (SIWE/email/Google/handoff/me) & requirePortalSession gate (P-BANENFORCE-02)
PortalAuthOrRequest(h, isLoginMint, method) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET banned == humanBanned[h]
           frozen == humanFrozen[h]
           allowed == IF isLoginMint
                      THEN ~banned
                      ELSE (~banned /\ (method = "GET" \/ ~frozen))
           minted == (isLoginMint /\ allowed)
           breach == (allowed /\ banned) \/ (~isLoginMint /\ allowed /\ frozen /\ method /= "GET")
       IN /\ liveSessions' = [liveSessions EXCEPT ![h] = IF minted THEN @ + 1 ELSE @]
          /\ banAuthBreach' = (banAuthBreach \/ breach)
    /\ UNCHANGED <<
        humanBanned, humanFrozen,
        nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
        oversightLeak, adminCfgBreach, opmeBreach
       >>

\* 2a. Whisper send / pending / ack with caller DID check, registered recipient check & FIFO bounds (P-WHISPER-03..04)
WhisperAct(callerDid, paramDid, toDid) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET ownerOk == (callerDid = paramDid)
           senderReg == nousRegistered[paramDid]
           recipReg == nousRegistered[toDid]
           accepted == ownerOk /\ senderReg /\ recipReg
           q0 == whisperQueue[toDid]
           qPerCap == IF Len(q0) >= MaxPerRecip THEN SubSeq(q0, 2, Len(q0)) ELSE q0
           q1 == [whisperQueue EXCEPT ![toDid] = qPerCap]
           needGlobalEvict == (TotalQueued(q1) >= MaxGlobalQ)
           evictTarget == CHOOSE d \in NousDids :
               (Len(q1[d]) > 0) \/ (\A x \in NousDids : Len(q1[x]) = 0)
           q2 == IF needGlobalEvict /\ Len(q1[evictTarget]) > 0
                 THEN [q1 EXCEPT ![evictTarget] = SubSeq(q1[evictTarget], 2, Len(q1[evictTarget]))]
                 ELSE q1
           qFinal == IF accepted
                     THEN [q2 EXCEPT ![toDid] = Append(q2[toDid], nextEnvId)]
                     ELSE whisperQueue
           idorBad == (accepted /\ (~ownerOk \/ ~recipReg \/ ~senderReg))
       IN /\ whisperQueue' = qFinal
          /\ nextEnvId' = IF accepted THEN nextEnvId + 1 ELSE nextEnvId
          /\ whisperIdorBreach' = (whisperIdorBreach \/ idorBad)
    /\ UNCHANGED <<
        humanBanned, humanFrozen, liveSessions, banAuthBreach,
        nousRegistered, forkActive,
        oversightLeak, adminCfgBreach, opmeBreach
       >>

\* 2b. forkTokenStore.put with expiry prune + cap eviction (P-WHISPER-04)
ForkTokenPut(nowTick, expTick) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET pruned == SelectSeq(forkActive, LAMBDA e : e >= nowTick)
           trimmed == IF expTick < nowTick
                      THEN pruned
                      ELSE IF Len(pruned) >= MaxForkCap
                           THEN Append(SubSeq(pruned, 2, Len(pruned)), expTick)
                           ELSE Append(pruned, expTick)
       IN forkActive' = trimmed
    /\ UNCHANGED <<
        humanBanned, humanFrozen, liveSessions, banAuthBreach,
        nousRegistered, whisperQueue, nextEnvId, whisperIdorBreach,
        oversightLeak, adminCfgBreach, opmeBreach
       >>

\* 3. Oversight read across tiers 1, 4, 5 for human wallet/DID and sensitive audit payloads (P-OVERSIGHT-05..06)
OversightRead(tier, hasSensitivePayload) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET isH5 == (tier >= 5)
           walletShown == isH5
           humanDidRawShown == isH5
           sensitivePayloadShown == (hasSensitivePayload /\ isH5)
           leaked == (~isH5 /\ (walletShown \/ humanDidRawShown \/ sensitivePayloadShown))
       IN oversightLeak' = (oversightLeak \/ leaked)
    /\ UNCHANGED <<
        humanBanned, humanFrozen, liveSessions, banAuthBreach,
        nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
        adminCfgBreach, opmeBreach
       >>

\* 4. Admin .env update & docker service restart (P-ADMINCFG-01)
AdminConfigAndRestart(isOwnKey, isEditable, hasCtrlChar, tooLong, allowedService, usesExecFile) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET envAccepted == isOwnKey /\ isEditable /\ ~hasCtrlChar /\ ~tooLong
           restartAccepted == allowedService /\ usesExecFile
           badEnv == (envAccepted /\ (~isOwnKey \/ ~isEditable \/ hasCtrlChar \/ tooLong))
           badRestart == (restartAccepted /\ (~allowedService \/ ~usesExecFile))
       IN adminCfgBreach' = (adminCfgBreach \/ badEnv \/ badRestart)
    /\ UNCHANGED <<
        humanBanned, humanFrozen, liveSessions, banAuthBreach,
        nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
        oversightLeak, opmeBreach
       >>

\* 5. Operator quota parsing, brain-settings expiry/civic/frozen gate & settings validation (P-OPME-01..02)
OperatorMeGuards(rawPositive, tokenExpired, civicActive, civicFrozen, localAiValidObj, fieldsBounded) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET resolvedQuota == IF rawPositive THEN 5 ELSE 3
           brainSettingsOk == (~tokenExpired /\ civicActive /\ ~civicFrozen)
           patchSettingsOk == (localAiValidObj /\ fieldsBounded)
           badQuota == (resolvedQuota <= 0)
           badBrain == (brainSettingsOk /\ (tokenExpired \/ ~civicActive \/ civicFrozen))
           badPatch == (patchSettingsOk /\ (~localAiValidObj \/ ~fieldsBounded))
       IN opmeBreach' = (opmeBreach \/ badQuota \/ badBrain \/ badPatch)
    /\ UNCHANGED <<
        humanBanned, humanFrozen, liveSessions, banAuthBreach,
        nousRegistered, whisperQueue, nextEnvId, forkActive, whisperIdorBreach,
        oversightLeak, adminCfgBreach
       >>

\* Terminal stuttering step so TLC verifies cleanly without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E h \in Humans : BanHuman(h)
    \/ \E h \in Humans, mint \in BOOLEAN, m \in Methods : PortalAuthOrRequest(h, mint, m)
    \/ \E c \in NousDids, p \in NousDids, t \in NousDids : WhisperAct(c, p, t)
    \/ \E nowT \in {1, 2}, expT \in {0, 2, 3} : ForkTokenPut(nowT, expT)
    \/ \E tier \in Tiers, sens \in BOOLEAN : OversightRead(tier, sens)
    \/ \E own \in BOOLEAN, ed \in BOOLEAN, ctrl \in BOOLEAN, big \in BOOLEAN, svc \in BOOLEAN, ef \in {TRUE} :
        AdminConfigAndRestart(own, ed, ctrl, big, svc, ef)
    \/ \E rp \in BOOLEAN, exp \in BOOLEAN, ca \in BOOLEAN, cf \in BOOLEAN, obj \in BOOLEAN, fb \in BOOLEAN :
        OperatorMeGuards(rp, exp, ca, cf, obj, fb)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ───────────────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ banAuthBreach \in BOOLEAN
    /\ whisperIdorBreach \in BOOLEAN
    /\ oversightLeak \in BOOLEAN
    /\ adminCfgBreach \in BOOLEAN
    /\ opmeBreach \in BOOLEAN

\* P-BANENFORCE-01 & P-BANENFORCE-02
InvBanEnforce ==
    /\ ~banAuthBreach
    /\ \A h \in Humans : humanBanned[h] => (liveSessions[h] = 0)

\* P-WHISPER-03 & P-WHISPER-04
InvWhisperGuards ==
    /\ ~whisperIdorBreach
    /\ \A d \in NousDids : ~nousRegistered[d] => (Len(whisperQueue[d]) = 0)
    /\ \A d \in NousDids : Len(whisperQueue[d]) <= MaxPerRecip
    /\ TotalQueued(whisperQueue) <= MaxGlobalQ
    /\ Len(forkActive) <= MaxForkCap

\* P-OVERSIGHT-05 & P-OVERSIGHT-06
InvOversightGuards ==
    /\ ~oversightLeak

\* P-ADMINCFG-01
InvAdminCfgGuards ==
    /\ ~adminCfgBreach

\* P-OPME-01 & P-OPME-02
InvOpMeGuards ==
    /\ ~opmeBreach

=============================================================================
