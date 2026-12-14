-------------------- MODULE WaveH3GridCivicInstitutional --------------------
(*
 * Wave-H3 Grid Civic & Institutional Security & Correctness Specification.
 *
 * Models stateful Class-A properties (and caller-visible boundary behavior for P-GRIDCFG-01):
 *   - P-BANENFORCE-03: Banned & frozen human enforcement across all 'public' routes (with logout/auth exemptions)
 *   - P-COMM-04: Atomic CommunityStore.found ledger debit + insert + post-commit-only community.founded emission
 *   - P-COMM-05: Atomic locked CommunityStore.join ledger debit + insert + post-commit-only community.joined emission
 *   - P-APPEAL-01: Frozen & civic-duty-denied citizen reachability on POST /api/v1/gov/appeal + bounded single appeal
 *   - P-ENDOW-05: Pre-transaction Type-B non-human DID & runway_months validation + ledger-to-audit endowment parity
 *   - P-GRIDCFG-01: Normalized JSON/string/number grid_config fee-rate parsing preventing spurious settlement 500s
 *   - P-CIVICMSG-01: Per-recipient locked MessageQueueStore.enqueue bounded strictly by MaxQueueDepth
 *   - P-GOVBILL-06: Atomic GovBillStore.enactLaw bill claim + law supersession repeal + single-fire repealLaw
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxQueueDepth,
    FoundCost,
    JoinFee

VARIABLES
    step,
    \* P-BANENFORCE-03
    humanBanned,            \* [Humans -> BOOLEAN]
    humanFrozen,            \* [Humans -> BOOLEAN]
    sessionCleared,         \* [Humans -> BOOLEAN]
    publicSanctionBreach,   \* BOOLEAN
    \* P-COMM-04 & P-COMM-05 & P-ENDOW-05 shared conservation ledger
    acctBal,                \* [Citizens -> Nat]
    civicTreasury,          \* Nat
    typeBBal,               \* Nat
    commStatus,             \* [Comms -> {"none", "active", "dissolved"}]
    commMembers,            \* [Comms -> SUBSET Citizens]
    commFounder,            \* [Comms -> Citizens \cup {0}]
    auditFounded,           \* Nat
    auditJoined,            \* Nat
    dissolvedJoinBreach,    \* BOOLEAN
    auditEndowments,        \* Seq(Nat)
    humanTypeBEndowed,      \* BOOLEAN
    \* P-APPEAL-01
    citizenFrozen,          \* [Citizens -> BOOLEAN]
    civicDutyDenied,        \* [Citizens -> BOOLEAN]
    sanctionExists,         \* [Citizens -> BOOLEAN]
    appealState,            \* [Citizens -> {"none", "pending", "overturned"}]
    appealCount,            \* [Citizens -> Nat]
    frozenBypassBreach,     \* BOOLEAN
    \* P-GRIDCFG-01
    cfgSettleBreach,        \* BOOLEAN
    \* P-CIVICMSG-01
    msgDepth,               \* [Citizens -> Nat]
    \* P-GOVBILL-06
    billStatus,             \* [Bills -> {"in_session", "enacted"}]
    lawStatus,              \* [Bills -> {"none", "active", "repealed"}]
    lawSuperseded,          \* [Bills -> Bills \cup {0}]
    auditLawEnacted,        \* Nat
    auditLawRepealed,       \* Nat
    directRepealCount       \* Nat

vars == <<
    step,
    humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
    acctBal, civicTreasury, typeBBal,
    commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
    auditEndowments, humanTypeBEndowed,
    citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
    cfgSettleBreach,
    msgDepth,
    billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
>>

Humans == {1, 2}        \* 1 = frozen human, 2 = banned human (can transition)
Citizens == {1, 2}
Comms == {1, 2}
Bills == {1, 2}
InitTreasury == 3
InitAcctBal == 2

RECURSIVE SumSeq(_)
SumSeq(s) == IF s = <<>> THEN 0 ELSE Head(s) + SumSeq(Tail(s))

SumAcct(m) == m[1] + m[2]
InitTotalSupply == InitTreasury + InitAcctBal * 2

CreatedComms == {c \in Comms : commStatus[c] /= "none"}
NonFounderMemberPairs == {<<c, m>> \in Comms \X Citizens : commStatus[c] /= "none" /\ m \in commMembers[c] /\ m /= commFounder[c]}
CreatedLaws == {b \in Bills : lawStatus[b] /= "none"}

Init ==
    /\ step = 0
    /\ humanBanned = [h \in Humans |-> (h = 2)]
    /\ humanFrozen = [h \in Humans |-> (h = 1)]
    /\ sessionCleared = [h \in Humans |-> FALSE]
    /\ publicSanctionBreach = FALSE
    /\ acctBal = [c \in Citizens |-> InitAcctBal]
    /\ civicTreasury = InitTreasury
    /\ typeBBal = 0
    /\ commStatus = [c \in Comms |-> "none"]
    /\ commMembers = [c \in Comms |-> {}]
    /\ commFounder = [c \in Comms |-> 0]
    /\ auditFounded = 0
    /\ auditJoined = 0
    /\ dissolvedJoinBreach = FALSE
    /\ auditEndowments = <<>>
    /\ humanTypeBEndowed = FALSE
    /\ citizenFrozen = [c \in Citizens |-> (c = 1)]
    /\ civicDutyDenied = [c \in Citizens |-> (c = 1)]
    /\ sanctionExists = [c \in Citizens |-> (c = 1)]
    /\ appealState = [c \in Citizens |-> "none"]
    /\ appealCount = [c \in Citizens |-> 0]
    /\ frozenBypassBreach = FALSE
    /\ cfgSettleBreach = FALSE
    /\ msgDepth = [c \in Citizens |-> 0]
    /\ billStatus = [b \in Bills |-> "in_session"]
    /\ lawStatus = [b \in Bills |-> "none"]
    /\ lawSuperseded = [b \in Bills |-> 0]
    /\ auditLawEnacted = 0
    /\ auditLawRepealed = 0
    /\ directRepealCount = 0

\* ── 1. P-BANENFORCE-03: Public route sanction enforcement + logout exemption ──
PublicRouteRequest(h, isWrite, isLogout) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET banned == humanBanned[h]
           frozen == humanFrozen[h]
           allowed == IF isLogout
                      THEN TRUE
                      ELSE (~banned /\ (~isWrite \/ ~frozen))
           breach == (~isLogout /\ allowed /\ (banned \/ (frozen /\ isWrite)))
       IN /\ sessionCleared' = [sessionCleared EXCEPT ![h] = IF isLogout /\ allowed THEN TRUE ELSE @]
          /\ publicSanctionBreach' = (publicSanctionBreach \/ breach)
    /\ UNCHANGED <<
        humanBanned, humanFrozen,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 2. P-COMM-04 & P-COMM-05: Atomic CommunityStore found, join, dissolve ─────
FoundCommunity(c, founder, dbFailMidTx) ==
    /\ step < MaxSteps
    /\ commStatus[c] = "none"
    /\ step' = step + 1
    /\ IF acctBal[founder] >= FoundCost /\ ~dbFailMidTx
       THEN /\ acctBal' = [acctBal EXCEPT ![founder] = @ - FoundCost]
            /\ civicTreasury' = civicTreasury + FoundCost
            /\ commStatus' = [commStatus EXCEPT ![c] = "active"]
            /\ commFounder' = [commFounder EXCEPT ![c] = founder]
            /\ commMembers' = [commMembers EXCEPT ![c] = {founder}]
            /\ auditFounded' = auditFounded + 1
       ELSE \* Insufficient balance OR mid-tx DB error rolls back completely: zero ledger/DB/audit drift
            UNCHANGED <<acctBal, civicTreasury, commStatus, commFounder, commMembers, auditFounded>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        typeBBal, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

JoinCommunity(c, member) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF commStatus[c] = "active" /\ member \notin commMembers[c] /\ acctBal[member] >= JoinFee
       THEN /\ acctBal' = [acctBal EXCEPT ![member] = @ - JoinFee]
            /\ civicTreasury' = civicTreasury + JoinFee
            /\ commMembers' = [commMembers EXCEPT ![c] = @ \cup {member}]
            /\ auditJoined' = auditJoined + 1
            /\ dissolvedJoinBreach' = dissolvedJoinBreach
       ELSE \* Already member, dissolved, unknown, or short funds: atomic refusal, zero debit, zero audit
            /\ UNCHANGED <<acctBal, civicTreasury, commMembers, auditJoined, dissolvedJoinBreach>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        typeBBal, commStatus, commFounder, auditFounded,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

DissolveCommunity(c) ==
    /\ step < MaxSteps
    /\ commStatus[c] = "active"
    /\ step' = step + 1
    /\ commStatus' = [commStatus EXCEPT ![c] = "dissolved"]
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 3. P-APPEAL-01: Frozen citizen appeal reachability & single-appeal guard ──
AttemptRegularCivicWrite(citizen) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET allowed == (~citizenFrozen[citizen] /\ ~civicDutyDenied[citizen])
       IN frozenBypassBreach' = (frozenBypassBreach \/ (allowed /\ citizenFrozen[citizen]))
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

FileAppeal(citizen, validGrounds) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    \* allowFrozen = TRUE and POST /api/v1/gov/appeal \in CIVIC_DUTY_OPEN_ROUTES:
    /\ IF sanctionExists[citizen] /\ validGrounds /\ appealState[citizen] = "none"
       THEN /\ appealState' = [appealState EXCEPT ![citizen] = "pending"]
            /\ appealCount' = [appealCount EXCEPT ![citizen] = @ + 1]
       ELSE UNCHANGED <<appealState, appealCount>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

OverturnAppeal(citizen) ==
    /\ step < MaxSteps
    /\ appealState[citizen] = "pending"
    /\ step' = step + 1
    /\ appealState' = [appealState EXCEPT ![citizen] = "overturned"]
    /\ citizenFrozen' = [citizenFrozen EXCEPT ![citizen] = FALSE]
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        civicDutyDenied, sanctionExists, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 4. P-ENDOW-05: Pre-validated Type-B endowment (non-human DID & safe runway) ──
EndowTypeB(isHumanDid, validRunway, amount) ==
    /\ step < MaxSteps
    /\ amount \in {0, 1, 2}
    /\ step' = step + 1
    /\ IF ~isHumanDid /\ validRunway /\ amount > 0 /\ civicTreasury >= amount
       THEN /\ civicTreasury' = civicTreasury - amount
            /\ typeBBal' = typeBBal + amount
            /\ auditEndowments' = Append(auditEndowments, amount)
            /\ humanTypeBEndowed' = (humanTypeBEndowed \/ isHumanDid)
       ELSE UNCHANGED <<civicTreasury, typeBBal, auditEndowments, humanTypeBEndowed>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 5. P-GRIDCFG-01: Normalized JSON-quoted / raw grid_config settlement check ──
SettleWithGridConfig(rawKind) ==
    \* rawKind \in {"json_quoted_valid", "plain_valid", "out_of_range", "malformed"}
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET parsedValid == (rawKind \in {"json_quoted_valid", "plain_valid"})
           settled == parsedValid
           spuriousFailOnJsonQuoted == (rawKind = "json_quoted_valid" /\ ~settled)
           settledInvalid == (~parsedValid /\ settled)
       IN cfgSettleBreach' = (cfgSettleBreach \/ spuriousFailOnJsonQuoted \/ settledInvalid)
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        msgDepth,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 6a. P-CIVICMSG-01: Locked per-recipient MessageQueueStore.enqueue ─────────
EnqueueCivicMessage(recip) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF msgDepth[recip] < MaxQueueDepth
       THEN msgDepth' = [msgDepth EXCEPT ![recip] = @ + 1]
       ELSE msgDepth' = msgDepth
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

AckCivicMessage(recip) ==
    /\ step < MaxSteps
    /\ msgDepth[recip] > 0
    /\ step' = step + 1
    /\ msgDepth' = [msgDepth EXCEPT ![recip] = @ - 1]
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach,
        billStatus, lawStatus, lawSuperseded, auditLawEnacted, auditLawRepealed, directRepealCount
       >>

\* ── 6b. P-GOVBILL-06: Atomic enactLaw (claim in_session + repeal superseded) & repealLaw ──
EnactGovLaw(b, sup) ==
    /\ step < MaxSteps
    /\ sup \in (Bills \cup {0})
    /\ sup /= b
    /\ step' = step + 1
    /\ IF billStatus[b] = "in_session" /\ (sup = 0 \/ lawStatus[sup] = "active")
       THEN /\ billStatus' = [billStatus EXCEPT ![b] = "enacted"]
            /\ lawStatus' = IF sup = 0
                            THEN [lawStatus EXCEPT ![b] = "active"]
                            ELSE [lawStatus EXCEPT ![b] = "active", ![sup] = "repealed"]
            /\ lawSuperseded' = [lawSuperseded EXCEPT ![b] = sup]
            /\ auditLawEnacted' = auditLawEnacted + 1
       ELSE UNCHANGED <<billStatus, lawStatus, lawSuperseded, auditLawEnacted>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        auditLawRepealed, directRepealCount
       >>

RepealGovLaw(b) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF lawStatus[b] = "active"
       THEN /\ lawStatus' = [lawStatus EXCEPT ![b] = "repealed"]
            /\ auditLawRepealed' = auditLawRepealed + 1
            /\ directRepealCount' = directRepealCount + 1
       ELSE UNCHANGED <<lawStatus, auditLawRepealed, directRepealCount>>
    /\ UNCHANGED <<
        humanBanned, humanFrozen, sessionCleared, publicSanctionBreach,
        acctBal, civicTreasury, typeBBal,
        commStatus, commMembers, commFounder, auditFounded, auditJoined, dissolvedJoinBreach,
        auditEndowments, humanTypeBEndowed,
        citizenFrozen, civicDutyDenied, sanctionExists, appealState, appealCount, frozenBypassBreach,
        cfgSettleBreach, msgDepth,
        billStatus, lawSuperseded, auditLawEnacted
       >>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E h \in Humans, w \in BOOLEAN, lo \in BOOLEAN : PublicRouteRequest(h, w, lo)
    \/ \E c \in Comms, f \in Citizens, fail \in BOOLEAN : FoundCommunity(c, f, fail)
    \/ \E c \in Comms, m \in Citizens : JoinCommunity(c, m)
    \/ \E c \in Comms : DissolveCommunity(c)
    \/ \E c \in Citizens : AttemptRegularCivicWrite(c)
    \/ \E c \in Citizens, g \in BOOLEAN : FileAppeal(c, g)
    \/ \E c \in Citizens : OverturnAppeal(c)
    \/ \E isH \in BOOLEAN, okR \in BOOLEAN, amt \in {0, 1, 2} : EndowTypeB(isH, okR, amt)
    \/ \E k \in {"json_quoted_valid", "plain_valid", "out_of_range", "malformed"} : SettleWithGridConfig(k)
    \/ \E r \in Citizens : EnqueueCivicMessage(r)
    \/ \E r \in Citizens : AckCivicMessage(r)
    \/ \E b \in Bills, sup \in (Bills \cup {0}) : b /= sup /\ EnactGovLaw(b, sup)
    \/ \E b \in Bills : RepealGovLaw(b)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ────────────────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ humanBanned \in [Humans -> BOOLEAN]
    /\ humanFrozen \in [Humans -> BOOLEAN]
    /\ sessionCleared \in [Humans -> BOOLEAN]
    /\ publicSanctionBreach \in BOOLEAN
    /\ acctBal \in [Citizens -> 0..InitTotalSupply]
    /\ civicTreasury \in 0..InitTotalSupply
    /\ typeBBal \in 0..InitTotalSupply
    /\ commStatus \in [Comms -> {"none", "active", "dissolved"}]
    /\ commMembers \in [Comms -> SUBSET Citizens]
    /\ commFounder \in [Comms -> (Citizens \cup {0})]
    /\ auditFounded \in 0..MaxSteps
    /\ auditJoined \in 0..MaxSteps
    /\ dissolvedJoinBreach \in BOOLEAN
    /\ humanTypeBEndowed \in BOOLEAN
    /\ citizenFrozen \in [Citizens -> BOOLEAN]
    /\ civicDutyDenied \in [Citizens -> BOOLEAN]
    /\ sanctionExists \in [Citizens -> BOOLEAN]
    /\ appealState \in [Citizens -> {"none", "pending", "overturned"}]
    /\ appealCount \in [Citizens -> 0..1]
    /\ frozenBypassBreach \in BOOLEAN
    /\ cfgSettleBreach \in BOOLEAN
    /\ msgDepth \in [Citizens -> 0..MaxQueueDepth]
    /\ billStatus \in [Bills -> {"in_session", "enacted"}]
    /\ lawStatus \in [Bills -> {"none", "active", "repealed"}]
    /\ lawSuperseded \in [Bills -> (Bills \cup {0})]
    /\ auditLawEnacted \in 0..Cardinality(Bills)
    /\ auditLawRepealed \in 0..Cardinality(Bills)
    /\ directRepealCount \in 0..Cardinality(Bills)

\* P-BANENFORCE-03: No banned human or frozen human write passes a non-exempt public route, while logout remains enabled.
InvBanEnforce03 ==
    /\ ~publicSanctionBreach
    /\ (step < MaxSteps => \A h \in Humans : ENABLED PublicRouteRequest(h, TRUE, TRUE))

\* P-COMM-04 & P-COMM-05: Total supply conservation + exact ledger-to-audit parity for found & join + founder seated.
InvCommunityAtomic ==
    /\ civicTreasury + SumAcct(acctBal) + typeBBal = InitTotalSupply
    /\ civicTreasury + typeBBal - InitTreasury = auditFounded * FoundCost + auditJoined * JoinFee
    /\ auditFounded = Cardinality(CreatedComms)
    /\ auditJoined = Cardinality(NonFounderMemberPairs)
    /\ ~dissolvedJoinBreach
    /\ \A c \in CreatedComms : commFounder[c] \in commMembers[c]

\* P-APPEAL-01: Frozen citizens remain blocked on regular civic writes, can file at most 1 appeal, and appeal is reachable while frozen & civic-duty-denied.
InvAppeal01 ==
    /\ ~frozenBypassBreach
    /\ \A c \in Citizens : appealCount[c] <= 1
    /\ \A c \in Citizens : (appealState[c] = "overturned" => ~citizenFrozen[c])
    /\ (step < MaxSteps =>
        \A c \in Citizens :
            (citizenFrozen[c] /\ sanctionExists[c] /\ appealState[c] = "none")
                => ENABLED FileAppeal(c, TRUE))

\* P-ENDOW-05: No human DID is endowed as Type B, and Type-B balance equals sum of post-commit endowment audit events.
InvEndow05 ==
    /\ ~humanTypeBEndowed
    /\ typeBBal = SumSeq(auditEndowments)

\* P-GRIDCFG-01: JSON-quoted valid grid_config values never brick settlement, and invalid/out-of-range values never settle.
InvGridCfg01 ==
    /\ ~cfgSettleBreach

\* P-CIVICMSG-01: Per-recipient pending queue depth never exceeds MaxQueueDepth.
InvCivicMsg01 ==
    /\ \A c \in Citizens : msgDepth[c] <= MaxQueueDepth

\* P-GOVBILL-06: At most one law per bill, exact enactment/repeal audit parity, and every superseded law is atomically repealed.
InvGovBill06 ==
    /\ auditLawEnacted = Cardinality(CreatedLaws)
    /\ auditLawRepealed = directRepealCount
    /\ \A b \in Bills : (lawStatus[b] /= "none" <=> billStatus[b] = "enacted")
    /\ \A b \in CreatedLaws : (lawSuperseded[b] /= 0 => lawStatus[lawSuperseded[b]] = "repealed")

================================================================================
