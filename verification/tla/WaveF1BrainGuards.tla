---- MODULE WaveF1BrainGuards ----
\* Wave-F1 Brain Guards formal state machine:
\*   P-SANDBOX-01: Bounded pipe drain caps buffered stdout/stderr in host memory to MaxOutCap.
\*   P-SANDBOX-02: Named --init container + docker rm -f cleanup leaves zero live container on exit/timeout/cancel.
\*   P-FORKIMP-01: Fork-archive & SQLite DID validation rejects traversal/invalid DIDs before use.
\*   P-FORKIMP-02: Fork-archive tar extraction rejects links/FIFOs/devices, enforces data filter & 0o700 dir mode.
\*   P-QUARSKILL-01: Quarantine skill promotion writes ISO-8601 timestamps, validates peer skills, & reads legacy ticks safely.
\*   P-RPCSOCK-01: RPCServer unlinks only S_ISSOCK paths, binds 0o600 sockets with slugified names, & protects data/queue perms.
\*   P-MEMBOUND-01: Bounded notebook/hook reads and O(1) evidence extraction preserve exact truncation detection.
EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxSteps,
    MaxOutCap,
    FetchCap

VARIABLES
    step,
    \* P-SANDBOX-01..02
    sbxState,
    sbxBuf,
    sbxContainerLive,
    \* P-FORKIMP-01..02
    impAccepted,
    impDidValid,
    impMembersSafe,
    impDirMode,
    \* P-QUARSKILL-01
    quarState,
    quarSkillValid,
    quarTsKind,
    quarReadOk,
    legacyReadOk,
    \* P-RPCSOCK-01
    fsKind,
    regularKept,
    rpcUp,
    sockMode,
    slugOk,
    \* P-MEMBOUND-01
    nbBytes,
    pdfPages,
    hookBytes,
    evTruncExact

vars == <<
    step,
    sbxState, sbxBuf, sbxContainerLive,
    impAccepted, impDidValid, impMembersSafe, impDirMode,
    quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk,
    fsKind, regularKept, rpcUp, sockMode, slugOk,
    nbBytes, pdfPages, hookBytes, evTruncExact
>>

Min(a, b) == IF a <= b THEN a ELSE b

\* Evidence extractor truncation length at cap M with optional sentence boundary idx
TruncLen(maxC, rawLen, cutIdx) ==
    IF rawLen <= maxC THEN rawLen
    ELSE IF (maxC \div 2) < cutIdx /\ cutIdx < maxC THEN cutIdx + 1
    ELSE maxC

EvCap == 2 * FetchCap + 2

Init ==
    /\ step = 0
    /\ sbxState = "idle"
    /\ sbxBuf = 0
    /\ sbxContainerLive = FALSE
    /\ impAccepted = FALSE
    /\ impDidValid = TRUE
    /\ impMembersSafe = TRUE
    /\ impDirMode = 0
    /\ quarState = "none"
    /\ quarSkillValid = FALSE
    /\ quarTsKind = "none"
    /\ quarReadOk = TRUE
    /\ legacyReadOk = TRUE
    /\ fsKind = "none"
    /\ regularKept = TRUE
    /\ rpcUp = FALSE
    /\ sockMode = 0
    /\ slugOk = TRUE
    /\ nbBytes = 0
    /\ pdfPages = 0
    /\ hookBytes = 0
    /\ evTruncExact = TRUE

\* 1a. Start sandbox container
SbxStart ==
    /\ step < MaxSteps
    /\ sbxState \in {"idle", "done", "killed"}
    /\ step' = step + 1
    /\ sbxState' = "running"
    /\ sbxBuf' = 0
    /\ sbxContainerLive' = TRUE
    /\ UNCHANGED <<
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 1b. Child emits chunk; host drains pipe while capping retained bytes at MaxOutCap (P-SANDBOX-01)
SbxDrain(chunk) ==
    /\ step < MaxSteps
    /\ sbxState = "running"
    /\ step' = step + 1
    /\ sbxBuf' = Min(MaxOutCap, sbxBuf + chunk)
    /\ UNCHANGED <<
        sbxState, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 1c. Normal container exit (--rm removes container)
SbxExit ==
    /\ step < MaxSteps
    /\ sbxState = "running"
    /\ step' = step + 1
    /\ sbxState' = "done"
    /\ sbxContainerLive' = FALSE
    /\ UNCHANGED <<
        sbxBuf,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 1d. Wall-clock timeout or cancellation kills CLI + runs docker rm -f <name> (P-SANDBOX-02)
SbxKillOrCancel ==
    /\ step < MaxSteps
    /\ sbxState = "running"
    /\ step' = step + 1
    /\ sbxState' = "killed"
    /\ sbxBuf' = 0
    /\ sbxContainerLive' = FALSE
    /\ UNCHANGED <<
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 2. Fork archive unpack & manifest DID check (P-FORKIMP-01..02)
ForkImportAttempt(didOk, memberKind, hashOk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET safeMember == memberKind \in {"file", "dir"} IN
       /\ impDidValid' = didOk
       /\ impMembersSafe' = safeMember
       /\ IF safeMember /\ didOk /\ hashOk THEN
              /\ impAccepted' = TRUE
              /\ impDirMode' = 700
          ELSE
              /\ impAccepted' = FALSE
              /\ impDirMode' = IF safeMember THEN 700 ELSE 0
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 3a. Peer skill evaluation & quarantine admission (P-QUARSKILL-01)
PeerSkillOffer(valid, trusted) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ quarSkillValid' = valid
    /\ IF valid /\ trusted THEN
           /\ quarState' = "quarantined"
       ELSE
           /\ quarState' = "rejected"
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarTsKind, quarReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 3b. Quarantine sweep promotes with SQLite ISO default (never integer tick) or evicts (P-QUARSKILL-01)
QuarantineSweep(trustedNow) ==
    /\ step < MaxSteps
    /\ quarState = "quarantined"
    /\ step' = step + 1
    /\ IF trustedNow THEN
           /\ quarState' = "active"
           /\ quarTsKind' = "iso"
           /\ quarReadOk' = TRUE
       ELSE
           /\ quarState' = "rejected"
           /\ UNCHANGED <<quarTsKind, quarReadOk>>
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarSkillValid, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 3c. Defensive read of legacy integer-tick row falls back to UTC epoch without ValueError (P-QUARSKILL-01)
ReadLegacySkillRow ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ legacyReadOk' = TRUE
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 4. RPCServer start with S_ISSOCK unlink check, 0o600 mode, and slugified NOUS_NAME (P-RPCSOCK-01)
RpcStartAttempt(existingKind, hasAlnumName) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ fsKind' = existingKind
    /\ slugOk' = hasAlnumName
    /\ IF hasAlnumName /\ existingKind \in {"none", "socket"} THEN
           /\ regularKept' = TRUE
           /\ rpcUp' = TRUE
           /\ sockMode' = 600
       ELSE
           /\ regularKept' = TRUE
           /\ rpcUp' = FALSE
           /\ sockMode' = 0
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        nbBytes, pdfPages, hookBytes, evTruncExact
       >>

\* 5. Bounded notebook, hook pipe, and evidence extraction step (P-MEMBOUND-01)
BoundedReadAttempt(rawSize, pageCount, cutIdx) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ nbBytes' = Min(MaxOutCap, rawSize)
    /\ pdfPages' = Min(25, pageCount)
    /\ hookBytes' = Min(MaxOutCap, rawSize)
    /\ LET boundedLen == TruncLen(EvCap, rawSize, cutIdx)
            boundedTrunc == (FetchCap < boundedLen)
            exactTrunc == (FetchCap < rawSize)
       IN evTruncExact' = (boundedLen <= EvCap /\ (boundedTrunc <=> exactTrunc))
    /\ UNCHANGED <<
        sbxState, sbxBuf, sbxContainerLive,
        impAccepted, impDidValid, impMembersSafe, impDirMode,
        quarState, quarSkillValid, quarTsKind, quarReadOk, legacyReadOk, legacyReadOk,
        fsKind, regularKept, rpcUp, sockMode, slugOk
       >>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ SbxStart
    \/ \E c \in 1..3 : SbxDrain(c)
    \/ SbxExit
    \/ SbxKillOrCancel
    \/ \E dOk \in BOOLEAN, mk \in {"file", "dir", "symlink", "fifo"}, hOk \in BOOLEAN :
           ForkImportAttempt(dOk, mk, hOk)
    \/ \E v \in BOOLEAN, t \in BOOLEAN : PeerSkillOffer(v, t)
    \/ \E tn \in BOOLEAN : QuarantineSweep(tn)
    \/ ReadLegacySkillRow
    \/ \E ek \in {"none", "socket", "regular", "symlink"}, ok \in BOOLEAN :
           RpcStartAttempt(ek, ok)
    \/ \E sz \in {0, 2, 3, 7, 9}, pg \in {0, 10, 30}, ci \in {0, 2, 4, 6} :
           BoundedReadAttempt(sz, pg, ci)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

\* P-SANDBOX-01
InvSandboxPipeCap ==
    sbxBuf <= MaxOutCap

\* P-SANDBOX-02
InvSandboxNoLeak ==
    (sbxState \in {"idle", "done", "killed"}) => ~sbxContainerLive

\* P-FORKIMP-01
InvForkDidSafe ==
    impAccepted => impDidValid

\* P-FORKIMP-02
InvForkTarSafe ==
    impAccepted => (impMembersSafe /\ impDirMode = 700)

\* P-QUARSKILL-01
InvQuarSkillSafe ==
    /\ (quarState = "active") => (quarSkillValid /\ quarTsKind = "iso" /\ quarReadOk)
    /\ quarReadOk
    /\ legacyReadOk

\* P-RPCSOCK-01
InvRpcSockSafe ==
    /\ regularKept
    /\ rpcUp => (sockMode = 600 /\ slugOk /\ fsKind \in {"none", "socket"})

\* P-MEMBOUND-01
InvMemBoundSafe ==
    /\ nbBytes <= MaxOutCap
    /\ pdfPages <= 25
    /\ hookBytes <= MaxOutCap
    /\ evTruncExact

====
