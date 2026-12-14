---------------- MODULE WaveI2GridRunnerDialogueLibGroups ----------------
(*
  Wave-I2 Grid Runtime, Dialogue, Library, and Group Security & State-Integrity Model.

  Stateful Class-A specification verifying:
    - P-RUNNER-WHISPER-01: NousRunner.executeActions whisper_send enforces non-null object envelope,
                           sender ownership (from_did = nousDid), and size bounds, pins from_did & tick,
                           and breaks (never returns) on malformed/spoofed/oversized/dropped whispers
                           so sibling actions in the BrainAction[] batch always execute.
    - P-DIALOGUE-BOUND-01: DialogueAggregator filters whisperObs strictly to the active sliding window
                           [tick - WindowTicks + 1, tick] so ancient whispers outside the window never
                           unlock minExchanges, while bounding pair buffers, whisper buffers, and
                           delivered dialogue caches to CacheCap.
    - P-LIB-PAY-01:        POST /api/v1/library/curators/pay requires legislative disbursement auth
                           (rejecting missing and court-conviction-only JWTs with 403) and emits
                           irs.disbursement_authorized strictly with committed disbursements (zero
                           orphaned irs.disbursement_authorized events on 402 insufficient treasury).
    - P-LIB-BOUND-01:      LibraryStore / library routes enforce pre-hash title/body bounds (exact
                           stored-to-hashed equality), reject phantom (404) and self-citations (409)
                           with zero citation_count or lore.cited drift, and reject missing/self-linked
                           curation targets with zero library.entry_curated events.
    - P-GROUPMEM-01:       NousRunner self-leave accepts only reason = "voluntary" (never "removed"),
                           and GroupStore enforces this.gridName active-group ownership, suppresses
                           duplicate group.member_joined on already-active members, and requires
                           active membership in leaveGroup (preserving activeMembers = joins - leaves).
*)

EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxSteps,
    WindowTicks,
    MinExchanges,
    CacheCap,
    CuratorRate,
    InitTreasury

Actors == {1, 2}
RunnerNous == 1
Grids == {"genesis", "mars"}
EnvKinds == {"valid", "malformed", "oversized"}
AuthKinds == {"none", "court_only", "legislation"}
LeaveReasons == {"voluntary", "removed"}

VARIABLES
    step,
    clockTick,
    \* 1. Runner whisper_send & batch continuation (P-RUNNER-WHISPER-01)
    whispersRouted,
    lastWhisperSender,
    lastWhisperTick,
    batchFollowupsDesired,
    batchFollowupsExecuted,
    \* 2. DialogueAggregator sliding window & bounded caches (P-DIALOGUE-BOUND-01)
    whisperTicks,
    spokePairTicks,
    trackedPairs,
    deliveredCount,
    lastEmittedTick,
    lastEmittedUsedTicks,
    \* 3. Library curators/pay legislative auth & atomic audit parity (P-LIB-PAY-01)
    treasuryBal,
    curatorPaidTotal,
    irsAuthCount,
    irsExecCount,
    lastPayLegRefValid,
    \* 4. Library contribute / cite / curate bounds & integrity (P-LIB-BOUND-01)
    libEntryAuthor,
    libHashMatchesStored,
    libCitations,
    libCiteAuditCount,
    libCurateAuditCount,
    lastSelfCitationAccepted,
    lastPhantomCiteAccepted,
    lastBadCurateAccepted,
    \* 5. GroupStore grid-scoped active membership & voluntary self-leave (P-GROUPMEM-01)
    groupMemberStatus,
    groupJoinEvents,
    groupLeaveEvents,
    lastSelfLeaveReason

vars == <<
    step, clockTick,
    whispersRouted, lastWhisperSender, lastWhisperTick,
    batchFollowupsDesired, batchFollowupsExecuted,
    whisperTicks, spokePairTicks, trackedPairs, deliveredCount,
    lastEmittedTick, lastEmittedUsedTicks,
    treasuryBal, curatorPaidTotal, irsAuthCount, irsExecCount, lastPayLegRefValid,
    libEntryAuthor, libHashMatchesStored, libCitations, libCiteAuditCount,
    libCurateAuditCount, lastSelfCitationAccepted, lastPhantomCiteAccepted, lastBadCurateAccepted,
    groupMemberStatus, groupJoinEvents, groupLeaveEvents, lastSelfLeaveReason
>>

runnerVars == <<whispersRouted, lastWhisperSender, lastWhisperTick, batchFollowupsDesired, batchFollowupsExecuted>>
dialogueVars == <<whisperTicks, spokePairTicks, trackedPairs, deliveredCount, lastEmittedTick, lastEmittedUsedTicks>>
libPayVars == <<treasuryBal, curatorPaidTotal, irsAuthCount, irsExecCount, lastPayLegRefValid>>
libBoundVars == <<libEntryAuthor, libHashMatchesStored, libCitations, libCiteAuditCount, libCurateAuditCount, lastSelfCitationAccepted, lastPhantomCiteAccepted, lastBadCurateAccepted>>
groupVars == <<groupMemberStatus, groupJoinEvents, groupLeaveEvents, lastSelfLeaveReason>>

CapSet(S, cap) ==
    IF Cardinality(S) <= cap THEN S
    ELSE LET minElem == CHOOSE x \in S : \A y \in S : x <= y
         IN S \ {minElem}

Init ==
    /\ step = 0
    /\ clockTick = 2
    /\ whispersRouted = 0
    /\ lastWhisperSender = 0
    /\ lastWhisperTick = 0
    /\ batchFollowupsDesired = 0
    /\ batchFollowupsExecuted = 0
    /\ whisperTicks = {1}              \* Ancient/initial whisper at tick 1
    /\ spokePairTicks = {}
    /\ trackedPairs = 1
    /\ deliveredCount = 0
    /\ lastEmittedTick = 0
    /\ lastEmittedUsedTicks = {}
    /\ treasuryBal = InitTreasury
    /\ curatorPaidTotal = 0
    /\ irsAuthCount = 0
    /\ irsExecCount = 0
    /\ lastPayLegRefValid = TRUE
    /\ libEntryAuthor = [e \in Actors |-> 0]
    /\ libHashMatchesStored = TRUE
    /\ libCitations = 0
    /\ libCiteAuditCount = 0
    /\ libCurateAuditCount = 0
    /\ lastSelfCitationAccepted = FALSE
    /\ lastPhantomCiteAccepted = FALSE
    /\ lastBadCurateAccepted = FALSE
    /\ groupMemberStatus = [a \in Actors |-> "none"]
    /\ groupJoinEvents = 0
    /\ groupLeaveEvents = 0
    /\ lastSelfLeaveReason = "none"

\* ---------------------------------------------------------------------------
\* 1. NousRunner executeActions: [whisper_send, followup_speak] (P-RUNNER-WHISPER-01)
\* ---------------------------------------------------------------------------
RunnerExecBatch(envKind, sender, rateOk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET envValid == (envKind = "valid") /\ (sender = RunnerNous)
           accepted == envValid /\ rateOk
       IN /\ IF accepted
             THEN /\ whispersRouted' = whispersRouted + 1
                  /\ lastWhisperSender' = RunnerNous
                  /\ lastWhisperTick' = clockTick
             ELSE UNCHANGED <<whispersRouted, lastWhisperSender, lastWhisperTick>>
          \* Non-aborting break: sibling action in the same BrainAction[] batch always runs!
          /\ batchFollowupsDesired' = batchFollowupsDesired + 1
          /\ batchFollowupsExecuted' = batchFollowupsExecuted + 1
    /\ UNCHANGED <<clockTick, dialogueVars, libPayVars, libBoundVars, groupVars>>

\* ---------------------------------------------------------------------------
\* 2. DialogueAggregator tick advance, whisper/spoke ingest & drain (P-DIALOGUE-BOUND-01)
\* ---------------------------------------------------------------------------
AdvanceAndTwoSpokeDialogue(whisperMode) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET nextTick == clockTick + 2
           minTick == nextTick - WindowTicks + 1
           prunedW == {t \in whisperTicks : t >= minTick}
           nextW ==
               IF whisperMode = "in_window"
               THEN CapSet(prunedW \cup {nextTick - 2}, CacheCap)
               ELSE IF whisperMode = "same_tick"
               THEN CapSet(prunedW \cup {nextTick}, CacheCap)
               ELSE whisperTicks
           newSpokes == {nextTick - 1, nextTick}
           \* Active sliding-window filter in drainPending
           activeWhispers == {t \in nextW : t >= minTick /\ t <= nextTick}
           combined == newSpokes \cup activeWhispers
           emits == Cardinality(combined) >= MinExchanges
       IN /\ clockTick' = nextTick
          /\ whisperTicks' = nextW
          /\ spokePairTicks' = newSpokes
          /\ trackedPairs' = IF trackedPairs < CacheCap THEN trackedPairs + 1 ELSE CacheCap
          /\ IF emits
             THEN /\ deliveredCount' = IF deliveredCount < CacheCap THEN deliveredCount + 1 ELSE CacheCap
                  /\ lastEmittedTick' = nextTick
                  /\ lastEmittedUsedTicks' = combined
             ELSE UNCHANGED <<deliveredCount, lastEmittedTick, lastEmittedUsedTicks>>
    /\ UNCHANGED <<runnerVars, libPayVars, libBoundVars, groupVars>>

\* ---------------------------------------------------------------------------
\* 3. POST /api/v1/library/curators/pay (P-LIB-PAY-01)
\* ---------------------------------------------------------------------------
CuratorsPay(authKind, curatorCount) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET totalCost == CuratorRate * curatorCount
           hasLegAuth == (authKind = "legislation")
           canAfford == (treasuryBal >= totalCost)
       IN IF hasLegAuth /\ canAfford
          THEN /\ treasuryBal' = treasuryBal - totalCost
               /\ curatorPaidTotal' = curatorPaidTotal + curatorCount
               /\ irsAuthCount' = irsAuthCount + curatorCount
               /\ irsExecCount' = irsExecCount + curatorCount
               /\ lastPayLegRefValid' = TRUE
          ELSE \* 403 (missing/court_only auth) or 402 (insufficient treasury): ZERO orphaned authorized events
               UNCHANGED libPayVars
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libBoundVars, groupVars>>

\* ---------------------------------------------------------------------------
\* 4. Library contribute / cite / curate bounds & integrity (P-LIB-BOUND-01)
\* ---------------------------------------------------------------------------
LibContribute(entrySlot, author, sizeOk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF sizeOk /\ libEntryAuthor[entrySlot] = 0
       THEN /\ libEntryAuthor' = [libEntryAuthor EXCEPT ![entrySlot] = author]
            /\ libHashMatchesStored' = TRUE
       ELSE UNCHANGED <<libEntryAuthor, libHashMatchesStored>>
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libPayVars,
                   libCitations, libCiteAuditCount, libCurateAuditCount,
                   lastSelfCitationAccepted, lastPhantomCiteAccepted, lastBadCurateAccepted, groupVars>>

LibCite(entrySlot, citer) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET owner == libEntryAuthor[entrySlot]
       IN IF owner = 0
          THEN UNCHANGED libBoundVars \* 404 entry_not_found: zero citation/audit
          ELSE IF owner = citer
               THEN UNCHANGED libBoundVars \* 409 self_citation_forbidden: zero citation/audit
               ELSE /\ libCitations' = libCitations + 1
                    /\ libCiteAuditCount' = libCiteAuditCount + 1
                    /\ UNCHANGED <<libEntryAuthor, libHashMatchesStored, libCurateAuditCount,
                                   lastSelfCitationAccepted, lastPhantomCiteAccepted, lastBadCurateAccepted>>
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libPayVars, groupVars>>

LibCurateLink(entrySlot, relatedSlot) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF libEntryAuthor[entrySlot] # 0 /\ libEntryAuthor[relatedSlot] # 0 /\ entrySlot # relatedSlot
       THEN /\ libCurateAuditCount' = libCurateAuditCount + 1
            /\ UNCHANGED <<libEntryAuthor, libHashMatchesStored, libCitations, libCiteAuditCount,
                           lastSelfCitationAccepted, lastPhantomCiteAccepted, lastBadCurateAccepted>>
       ELSE UNCHANGED libBoundVars
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libPayVars, groupVars>>

\* ---------------------------------------------------------------------------
\* 5. GroupStore grid-scoped active membership & voluntary self-leave (P-GROUPMEM-01)
\* ---------------------------------------------------------------------------
GroupJoin(grid, member) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF grid # "genesis"
       THEN UNCHANGED groupVars \* Cross-grid group_not_active: zero DB/audit mutation
       ELSE IF groupMemberStatus[member] = "active"
            THEN UNCHANGED groupVars \* Already active: zero duplicate group.member_joined
            ELSE /\ groupMemberStatus' = [groupMemberStatus EXCEPT ![member] = "active"]
                 /\ groupJoinEvents' = groupJoinEvents + 1
                 /\ UNCHANGED <<groupLeaveEvents, lastSelfLeaveReason>>
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libPayVars, libBoundVars>>

RunnerSelfLeaveGroup(grid, member, reason) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF reason # "voluntary" \/ grid # "genesis" \/ groupMemberStatus[member] # "active"
       THEN UNCHANGED groupVars
       ELSE /\ groupMemberStatus' = [groupMemberStatus EXCEPT ![member] = "departed"]
            /\ groupLeaveEvents' = groupLeaveEvents + 1
            /\ lastSelfLeaveReason' = reason
            /\ UNCHANGED groupJoinEvents
    /\ UNCHANGED <<clockTick, runnerVars, dialogueVars, libPayVars, libBoundVars>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E ek \in EnvKinds, s \in Actors, rOk \in BOOLEAN : RunnerExecBatch(ek, s, rOk)
    \/ \E wm \in {"none", "in_window", "same_tick"} : AdvanceAndTwoSpokeDialogue(wm)
    \/ \E ak \in AuthKinds, n \in {1, 2} : CuratorsPay(ak, n)
    \/ \E slot \in Actors, auth \in Actors, ok \in BOOLEAN : LibContribute(slot, auth, ok)
    \/ \E slot \in Actors, citer \in Actors : LibCite(slot, citer)
    \/ \E s1 \in Actors, s2 \in Actors : LibCurateLink(s1, s2)
    \/ \E g \in Grids, m \in Actors : GroupJoin(g, m)
    \/ \E g \in Grids, m \in Actors, r \in LeaveReasons : RunnerSelfLeaveGroup(g, m, r)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ===========================================================================
\* Invariants
\* ===========================================================================

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ clockTick \in Nat
    /\ whispersRouted \in 0..MaxSteps
    /\ lastWhisperSender \in {0, RunnerNous}
    /\ lastWhisperTick \in Nat
    /\ batchFollowupsDesired \in 0..MaxSteps
    /\ batchFollowupsExecuted \in 0..MaxSteps
    /\ whisperTicks \subseteq Nat
    /\ spokePairTicks \subseteq Nat
    /\ trackedPairs \in 0..CacheCap
    /\ deliveredCount \in 0..CacheCap
    /\ lastEmittedTick \in Nat
    /\ lastEmittedUsedTicks \subseteq Nat
    /\ treasuryBal \in 0..InitTreasury
    /\ curatorPaidTotal \in Nat
    /\ irsAuthCount \in Nat
    /\ irsExecCount \in Nat
    /\ lastPayLegRefValid \in BOOLEAN
    /\ libEntryAuthor \in [Actors -> {0} \cup Actors]
    /\ libHashMatchesStored \in BOOLEAN
    /\ libCitations \in 0..MaxSteps
    /\ libCiteAuditCount \in 0..MaxSteps
    /\ libCurateAuditCount \in 0..MaxSteps
    /\ lastSelfCitationAccepted \in BOOLEAN
    /\ lastPhantomCiteAccepted \in BOOLEAN
    /\ lastBadCurateAccepted \in BOOLEAN
    /\ groupMemberStatus \in [Actors -> {"none", "active", "departed"}]
    /\ groupJoinEvents \in 0..MaxSteps
    /\ groupLeaveEvents \in 0..MaxSteps
    /\ lastSelfLeaveReason \in {"none", "voluntary", "removed"}

\* P-RUNNER-WHISPER-01: Only runner-owned valid whispers route, and rejected/dropped whispers never abort batch siblings.
InvRunnerWhisper01 ==
    /\ lastWhisperSender \in {0, RunnerNous}
    /\ batchFollowupsExecuted = batchFollowupsDesired

\* P-DIALOGUE-BOUND-01: Ancient whispers outside [tick - WindowTicks + 1, tick] never unlock minExchanges; caches stay bounded.
InvDialogueBound01 ==
    /\ trackedPairs <= CacheCap
    /\ Cardinality(whisperTicks) <= CacheCap
    /\ deliveredCount <= CacheCap
    /\ (lastEmittedTick > 0 =>
        /\ Cardinality(lastEmittedUsedTicks) >= MinExchanges
        /\ \A t \in lastEmittedUsedTicks :
            t >= lastEmittedTick - WindowTicks + 1 /\ t <= lastEmittedTick)

\* P-LIB-PAY-01: Legislative auth required and zero orphaned irs.disbursement_authorized on 402/403; total wei conserved.
InvLibPay01 ==
    /\ irsAuthCount = irsExecCount
    /\ irsExecCount = curatorPaidTotal
    /\ treasuryBal + (curatorPaidTotal * CuratorRate) = InitTreasury
    /\ (irsAuthCount > 0 => lastPayLegRefValid = TRUE)

\* P-LIB-BOUND-01: Pre-hash title/body bounds preserve stored-hash equality; zero phantom/self-citations or bad curations.
InvLibBound01 ==
    /\ libHashMatchesStored = TRUE
    /\ libCitations = libCiteAuditCount
    /\ lastSelfCitationAccepted = FALSE
    /\ lastPhantomCiteAccepted = FALSE
    /\ lastBadCurateAccepted = FALSE

\* P-GROUPMEM-01: Active members equal joins minus leaves; cross-grid & non-active leaves rejected; self-leave is voluntary-only.
InvGroupMem01 ==
    /\ Cardinality({m \in Actors : groupMemberStatus[m] = "active"}) = groupJoinEvents - groupLeaveEvents
    /\ groupJoinEvents >= groupLeaveEvents
    /\ lastSelfLeaveReason \in {"none", "voluntary"}

=============================================================================
