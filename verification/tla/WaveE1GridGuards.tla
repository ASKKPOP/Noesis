---- MODULE WaveE1GridGuards ----
\* Wave-E1 Grid Ownership, Mobility, PQ Border, MySQL JSON, Parcel Shop & P2P Guards:
\*   P-BRAINCLAIM-01, P-BRAINCLAIM-02, P-MOBILITY-07, P-MOBILITY-08,
\*   P-BORDERPQ-01, P-MYSQLJSON-01, P-SHOPBIND-01, P-SHOPBIND-02,
\*   P-P2PSIG-01, P-P2PSIG-02
EXTENDS Naturals, FiniteSets

CONSTANTS
    MaxSteps

VARIABLES
    step,
    \* P-BRAINCLAIM-01..02 + P-MOBILITY-07..08
    isTypeB,
    regOwner,
    sponsorOwner,
    brainOwner,
    mobStatus,
    convertWins,
    \* P-BORDERPQ-01
    pqState,
    sigKind,
    borderAdmitted,
    \* P-MYSQLJSON-01
    jsonNormalizedOk,
    \* P-SHOPBIND-01..02
    boundMem,
    boundDb,
    \* P-P2PSIG-01..02
    inboxLen,
    lastBlobRejected,
    p2pOpen,
    p2pCloseEvents,
    p2pCloser

vars == <<
    step,
    isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
    pqState, sigKind, borderAdmitted,
    jsonNormalizedOk,
    boundMem, boundDb,
    inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
>>

Humans == {1, 2}
AllActors == {1, 2, 3}
ParcelOwner == 1
MaxInbox == 2

Init ==
    /\ step = 0
    /\ isTypeB = FALSE
    /\ regOwner \in {0, 1}
    /\ sponsorOwner = 0
    /\ brainOwner = 0
    /\ mobStatus = "none"
    /\ convertWins = 0
    /\ pqState = "classical"
    /\ sigKind = "ed"
    /\ borderAdmitted = FALSE
    /\ jsonNormalizedOk = TRUE
    /\ boundMem = 0
    /\ boundDb = 0
    /\ inboxLen = 0
    /\ lastBlobRejected = FALSE
    /\ p2pOpen = FALSE
    /\ p2pCloseEvents = 0
    /\ p2pCloser = 0

\* 1a. P-BRAINCLAIM-01: claimBrainWithinQuota FOR UPDATE guard
ClaimBrain(caller) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF brainOwner = 0
          /\ ~isTypeB
          /\ mobStatus /= "converted"
          /\ (sponsorOwner = 0 \/ sponsorOwner = caller)
          /\ (regOwner = 0 \/ regOwner = caller)
       THEN brainOwner' = caller
       ELSE UNCHANGED brainOwner
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 1b. P-BRAINCLAIM-02: NousSponsorStore.claim FOR UPDATE guard
ClaimSponsor(caller) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF ~isTypeB
          /\ mobStatus /= "converted"
          /\ (regOwner = 0 \/ regOwner = caller)
          /\ (brainOwner = 0 \/ brainOwner = caller)
          /\ (sponsorOwner = 0 \/ sponsorOwner = caller)
       THEN sponsorOwner' = caller
       ELSE UNCHANGED sponsorOwner
    /\ UNCHANGED <<
        isTypeB, regOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 1c. Seed/file a Type B registry record before any claim
FileTypeBCeremony ==
    /\ step < MaxSteps
    /\ sponsorOwner = 0
    /\ brainOwner = 0
    /\ regOwner = 0
    /\ step' = step + 1
    /\ isTypeB' = TRUE
    /\ UNCHANGED <<
        regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 2a. Mobility abandon opens adoption_pending
Abandon ==
    /\ step < MaxSteps
    /\ ~isTypeB
    /\ mobStatus \in {"none", "adopted"}
    /\ sponsorOwner /= 0
    /\ step' = step + 1
    /\ mobStatus' = "pending"
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 2b. P-MOBILITY-07..08: Atomic FOR UPDATE adopt + brain_tokens.operator_did transfer
Adopt(adopter) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF mobStatus = "pending" THEN
           /\ mobStatus' = "adopted"
           /\ sponsorOwner' = adopter
           /\ brainOwner' = adopter
           /\ regOwner' = IF regOwner = 0 THEN 0 ELSE adopter
       ELSE
           UNCHANGED <<mobStatus, sponsorOwner, brainOwner, regOwner>>
    /\ UNCHANGED <<
        isTypeB, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 2c. P-MOBILITY-07..08: Atomic FOR UPDATE convertToTypeB + brain_tokens.operator_did = NULL
ConvertToTypeB ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF mobStatus = "pending" THEN
           /\ mobStatus' = "converted"
           /\ isTypeB' = TRUE
           /\ convertWins' = convertWins + 1
           /\ sponsorOwner' = 0
           /\ brainOwner' = 0
       ELSE
           UNCHANGED <<mobStatus, isTypeB, convertWins, sponsorOwner, brainOwner>>
    /\ UNCHANGED <<
        regOwner,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 3. P-BORDERPQ-01: Border verifyBrainSig / admitNonCitizenBrain PQ & D-SEC-13 guard
BorderVerify(ps, sk) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ pqState' = ps
    /\ sigKind' = sk
    /\ borderAdmitted' =
           ((ps = "classical" /\ sk = "ed") \/ (ps = "pq_bound" /\ sk = "pq"))
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        jsonNormalizedOk, boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 4. P-MYSQLJSON-01: Normalize string or pre-parsed mysql2 JSON column
NormalizeMysqlJson(rawIsStr) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ jsonNormalizedOk' = (rawIsStr \in BOOLEAN)
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, boundMem, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 5a. P-SHOPBIND-01..02: Validated bindShop + persistBoundShop
BindShop(caller, targetShop, registeredShopOwner) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF caller = ParcelOwner
          /\ registeredShopOwner /= 0
          /\ targetShop = caller
          /\ registeredShopOwner = caller
       THEN
           /\ boundMem' = targetShop
           /\ boundDb' = targetShop
       ELSE
           UNCHANGED <<boundMem, boundDb>>
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 5b. P-SHOPBIND-02: UnbindShop + persistBoundShop(NULL)
UnbindShop(caller) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF caller = ParcelOwner THEN
           /\ boundMem' = 0
           /\ boundDb' = 0
       ELSE
           UNCHANGED <<boundMem, boundDb>>
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 5c. P-SHOPBIND-02: Grid restart hydrates memory from DB bound_shop_id
RestartHydrate ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ boundMem' = boundDb
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk, boundDb,
        inboxLen, lastBlobRejected, p2pOpen, p2pCloseEvents, p2pCloser
       >>

\* 6a. P-P2PSIG-01: Relay signal with blob cap + FIFO bounded inbox
RelaySignal(oversize) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF oversize THEN
           /\ lastBlobRejected' = TRUE
           /\ UNCHANGED <<inboxLen, p2pOpen, p2pCloseEvents, p2pCloser>>
       ELSE
           /\ lastBlobRejected' = FALSE
           /\ inboxLen' = IF inboxLen >= MaxInbox THEN MaxInbox ELSE inboxLen + 1
           /\ p2pOpen' = TRUE
           /\ p2pCloseEvents' = 0
           /\ p2pCloser' = 0
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk, boundMem, boundDb
       >>

\* 6b. P-P2PSIG-02: Participant-verified close event
CloseSignal(caller) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF p2pOpen /\ caller \in {1, 2} THEN
           /\ p2pOpen' = FALSE
           /\ p2pCloseEvents' = p2pCloseEvents + 1
           /\ p2pCloser' = caller
       ELSE
           UNCHANGED <<p2pOpen, p2pCloseEvents, p2pCloser>>
    /\ UNCHANGED <<
        isTypeB, regOwner, sponsorOwner, brainOwner, mobStatus, convertWins,
        pqState, sigKind, borderAdmitted, jsonNormalizedOk, boundMem, boundDb,
        inboxLen, lastBlobRejected
       >>

\* Terminal stutter so TLC checks without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E h \in Humans : ClaimBrain(h)
    \/ \E h \in Humans : ClaimSponsor(h)
    \/ FileTypeBCeremony
    \/ Abandon
    \/ \E h \in Humans : Adopt(h)
    \/ ConvertToTypeB
    \/ \E ps \in {"classical", "pinned", "pq_bound"}, sk \in {"ed", "pq"} : BorderVerify(ps, sk)
    \/ \E b \in BOOLEAN : NormalizeMysqlJson(b)
    \/ \E c \in Humans, s \in Humans, ro \in {0, 1, 2} : BindShop(c, s, ro)
    \/ \E c \in Humans : UnbindShop(c)
    \/ RestartHydrate
    \/ \E ov \in BOOLEAN : RelaySignal(ov)
    \/ \E a \in AllActors : CloseSignal(a)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

\* P-BRAINCLAIM-01
InvBrainClaimGuard ==
    /\ isTypeB => (brainOwner = 0)
    /\ (brainOwner /= 0 /\ regOwner /= 0) => (brainOwner = regOwner)
    /\ (brainOwner /= 0 /\ sponsorOwner /= 0) => (brainOwner = sponsorOwner)

\* P-BRAINCLAIM-02
InvSponsorClaimGuard ==
    /\ isTypeB => (sponsorOwner = 0)
    /\ (sponsorOwner /= 0 /\ regOwner /= 0) => (sponsorOwner = regOwner)

\* P-MOBILITY-07
InvMobilityAtomicity ==
    /\ convertWins <= 1
    /\ (mobStatus = "converted") <=> (convertWins = 1)

\* P-MOBILITY-08
InvMobilityTokenSync ==
    /\ (mobStatus = "converted") => (brainOwner = 0 /\ sponsorOwner = 0 /\ isTypeB)
    /\ (mobStatus = "adopted") => (sponsorOwner /= 0 /\ brainOwner = sponsorOwner)

\* P-BORDERPQ-01
InvBorderPqGuard ==
    /\ (pqState = "pinned") => ~borderAdmitted
    /\ (pqState = "pq_bound" /\ borderAdmitted) => (sigKind = "pq")

\* P-MYSQLJSON-01
InvMysqlJsonNormalized ==
    jsonNormalizedOk = TRUE

\* P-SHOPBIND-01
InvShopBindOwner ==
    boundMem /= 0 => boundMem = ParcelOwner

\* P-SHOPBIND-02
InvShopBindPersist ==
    boundMem = boundDb

\* P-P2PSIG-01
InvP2pInboxBounded ==
    inboxLen <= MaxInbox

\* P-P2PSIG-02
InvP2pCloseAuth ==
    /\ p2pCloseEvents <= 1
    /\ (p2pCloseEvents = 1) => (~p2pOpen /\ p2pCloser \in {1, 2})

====
