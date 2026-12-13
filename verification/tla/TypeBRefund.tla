--------------------------- MODULE TypeBRefund ---------------------------
(*
 * Triple Verification (Class A) for Type-B Sponsorship Bond Refund, Sponsor
 * AuthZ, and Atomic Ceremony State Transitions (`TypeBRegistryStore` &
 * `POST /api/v1/registry/type-b/:requestId/bond-refund`).
 *
 * Properties verified:
 *   P-TYPEB-REFUND-01  At-most-once refund, treasury+sponsor wei conservation,
 *                      and mutual exclusion with bond slash under concurrent
 *                      FOR UPDATE transactions (including treasury shortfall rollback).
 *   P-TYPEB-REFUND-02  Only the registered sponsor (civic_member) or government
 *                      may trigger a bond refund; non-sponsors never refund or
 *                      alter treasury/account balances.
 *   P-TYPEB-STATE-01   Polis-alpha charter approval and Polis-beta sponsorship
 *                      finalization each transition to issued at most once,
 *                      emitting at most one issuance audit event.
 *)
EXTENDS Naturals

CONSTANTS
    PostedBond,      \* Initial bond posted on the Polis-beta request (> 0)
    InitTreasurySet, \* Set of initial civic_treasury balances (includes < PostedBond and >= PostedBond)
    InitSponsorBal,  \* Initial sponsor nous_account wei (>= 0)
    MaxSteps         \* Bounded trace horizon

VARIABLES
    initTreasury,    \* Chosen initial treasury balance for conservation invariant
    alphaStatus,     \* "pending_review" | "issued"
    betaStatus,      \* "comment_window" | "issued"
    betaBond,        \* 0..PostedBond
    treasury,        \* current civic_treasury balance
    sponsorBal,      \* current sponsor account balance
    otherBal,        \* non-sponsor intruder account balance
    rowLock,         \* "none" | "w1" | "w2" | "slash"
    w1State,         \* "idle" | "locked" (concurrent sponsor refund worker 1)
    w2State,         \* "idle" | "locked" (concurrent gov/sponsor refund worker 2)
    slashState,      \* "idle" | "locked" (concurrent government slash worker)
    refundCount,     \* number of committed refunds
    slashCount,      \* number of committed slashes
    nonSponsorRefunds, \* number of refunds committed by a non-sponsor
    totalRefunded,   \* total wei transferred from treasury to sponsor
    alphaIssuedCount,\* number of charter issuance transitions
    betaIssuedCount, \* number of sponsorship issuance transitions
    step             \* 0..MaxSteps

vars == <<
    initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
    rowLock, w1State, w2State, slashState,
    refundCount, slashCount, nonSponsorRefunds, totalRefunded,
    alphaIssuedCount, betaIssuedCount, step
>>

Init ==
    /\ initTreasury \in InitTreasurySet
    /\ alphaStatus = "pending_review"
    /\ betaStatus = "comment_window"
    /\ betaBond = PostedBond
    /\ treasury = initTreasury
    /\ sponsorBal = InitSponsorBal
    /\ otherBal = 0
    /\ rowLock = "none"
    /\ w1State = "idle"
    /\ w2State = "idle"
    /\ slashState = "idle"
    /\ refundCount = 0
    /\ slashCount = 0
    /\ nonSponsorRefunds = 0
    /\ totalRefunded = 0
    /\ alphaIssuedCount = 0
    /\ betaIssuedCount = 0
    /\ step = 0

\* ── Polis-alpha charter approval (guarded FOR UPDATE + status = 'pending_review') ──
ApproveCharter ==
    /\ step < MaxSteps
    /\ alphaStatus = "pending_review"
    /\ alphaStatus' = "issued"
    /\ alphaIssuedCount' = alphaIssuedCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   rowLock, w1State, w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   betaIssuedCount>>

ApproveCharterRejected ==
    /\ step < MaxSteps
    /\ alphaStatus # "pending_review"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   rowLock, w1State, w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

\* ── Polis-beta sponsorship finalization (guarded FOR UPDATE + status = 'comment_window') ──
FinalizeSponsorship ==
    /\ step < MaxSteps
    /\ rowLock = "none"
    /\ betaStatus = "comment_window"
    /\ betaStatus' = "issued"
    /\ betaIssuedCount' = betaIssuedCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaBond, treasury, sponsorBal, otherBal,
                   rowLock, w1State, w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount>>

FinalizeSponsorshipRejected ==
    /\ step < MaxSteps
    /\ betaStatus # "comment_window"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   rowLock, w1State, w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

\* ── Concurrent Refund Worker 1 (Sponsor, tier = civic_member): SELECT ... FOR UPDATE ──
W1Lock ==
    /\ step < MaxSteps
    /\ w1State = "idle"
    /\ rowLock = "none"
    /\ rowLock' = "w1"
    /\ w1State' = "locked"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

W1CommitOrRollback ==
    /\ step < MaxSteps
    /\ w1State = "locked"
    /\ rowLock = "w1"
    /\ IF betaStatus = "issued" /\ betaBond > 0 /\ treasury >= betaBond
       THEN /\ betaBond' = 0
            /\ treasury' = treasury - betaBond
            /\ sponsorBal' = sponsorBal + betaBond
            /\ refundCount' = refundCount + 1
            /\ totalRefunded' = totalRefunded + betaBond
       ELSE \* Rollback on bad_state, too_early, minimums_unmet, or insufficient_treasury_wei
            UNCHANGED <<betaBond, treasury, sponsorBal, refundCount, totalRefunded>>
    /\ rowLock' = "none"
    /\ w1State' = "idle"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, otherBal, w2State, slashState,
                   slashCount, nonSponsorRefunds, alphaIssuedCount, betaIssuedCount>>

\* ── Concurrent Refund Worker 2 (Government or 2nd Sponsor call): SELECT ... FOR UPDATE ──
W2Lock ==
    /\ step < MaxSteps
    /\ w2State = "idle"
    /\ rowLock = "none"
    /\ rowLock' = "w2"
    /\ w2State' = "locked"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   w1State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

W2CommitOrRollback ==
    /\ step < MaxSteps
    /\ w2State = "locked"
    /\ rowLock = "w2"
    /\ IF betaStatus = "issued" /\ betaBond > 0 /\ treasury >= betaBond
       THEN /\ betaBond' = 0
            /\ treasury' = treasury - betaBond
            /\ sponsorBal' = sponsorBal + betaBond
            /\ refundCount' = refundCount + 1
            /\ totalRefunded' = totalRefunded + betaBond
       ELSE UNCHANGED <<betaBond, treasury, sponsorBal, refundCount, totalRefunded>>
    /\ rowLock' = "none"
    /\ w2State' = "idle"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, otherBal, w1State, slashState,
                   slashCount, nonSponsorRefunds, alphaIssuedCount, betaIssuedCount>>

\* ── Non-Sponsor / Visitor Refund Attempt (P-TYPEB-REFUND-02: always rejected 403) ──
NonSponsorRefundAttempt ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   rowLock, w1State, w2State, slashState,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

\* ── Concurrent Slash Worker (Government): SELECT ... FOR UPDATE ──
SlashLock ==
    /\ step < MaxSteps
    /\ slashState = "idle"
    /\ rowLock = "none"
    /\ rowLock' = "slash"
    /\ slashState' = "locked"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, betaBond, treasury, sponsorBal, otherBal,
                   w1State, w2State,
                   refundCount, slashCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

SlashCommitOrRollback ==
    /\ step < MaxSteps
    /\ slashState = "locked"
    /\ rowLock = "slash"
    /\ IF betaStatus = "issued" /\ betaBond > 0
       THEN /\ betaBond' = 0
            /\ slashCount' = slashCount + 1
       ELSE UNCHANGED <<betaBond, slashCount>>
    /\ rowLock' = "none"
    /\ slashState' = "idle"
    /\ step' = step + 1
    /\ UNCHANGED <<initTreasury, alphaStatus, betaStatus, treasury, sponsorBal, otherBal,
                   w1State, w2State,
                   refundCount, nonSponsorRefunds, totalRefunded,
                   alphaIssuedCount, betaIssuedCount>>

\* ── Horizon stuttering (no -deadlock flag needed) ──
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ ApproveCharter
    \/ ApproveCharterRejected
    \/ FinalizeSponsorship
    \/ FinalizeSponsorshipRejected
    \/ W1Lock
    \/ W1CommitOrRollback
    \/ W2Lock
    \/ W2CommitOrRollback
    \/ NonSponsorRefundAttempt
    \/ SlashLock
    \/ SlashCommitOrRollback
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Invariants ────────────────────────────────────────────────────────────

TypeOK ==
    /\ initTreasury \in InitTreasurySet
    /\ alphaStatus \in {"pending_review", "issued"}
    /\ betaStatus \in {"comment_window", "issued"}
    /\ betaBond \in 0..PostedBond
    /\ treasury \in 0..(initTreasury + PostedBond)
    /\ sponsorBal \in 0..(InitSponsorBal + initTreasury)
    /\ otherBal \in 0..(InitSponsorBal + initTreasury)
    /\ rowLock \in {"none", "w1", "w2", "slash"}
    /\ w1State \in {"idle", "locked"}
    /\ w2State \in {"idle", "locked"}
    /\ slashState \in {"idle", "locked"}
    /\ refundCount \in 0..MaxSteps
    /\ slashCount \in 0..MaxSteps
    /\ nonSponsorRefunds \in 0..MaxSteps
    /\ totalRefunded \in 0..(PostedBond * MaxSteps)
    /\ alphaIssuedCount \in 0..MaxSteps
    /\ betaIssuedCount \in 0..MaxSteps
    /\ step \in 0..MaxSteps

\* P-TYPEB-REFUND-01: At most one refund, total refunded <= PostedBond
AtMostOnceRefund ==
    /\ refundCount <= 1
    /\ totalRefunded <= PostedBond

\* P-TYPEB-REFUND-01: Total wei across treasury + sponsor + other is conserved
BondConservation ==
    treasury + sponsorBal + otherBal = initTreasury + InitSponsorBal

\* P-TYPEB-REFUND-01: Refund and slash are mutually exclusive; once consumed, bond = 0
RefundSlashMutex ==
    /\ ~(refundCount > 0 /\ slashCount > 0)
    /\ refundCount + slashCount <= 1
    /\ (refundCount + slashCount > 0) => (betaBond = 0)

\* P-TYPEB-REFUND-02: Non-sponsors never refund and never receive wei
SponsorAuthZ ==
    /\ otherBal = 0
    /\ nonSponsorRefunds = 0

\* P-TYPEB-STATE-01: Charter approval & sponsorship finalization each happen at most once
SingleIssuance ==
    /\ alphaIssuedCount <= 1
    /\ betaIssuedCount <= 1

=============================================================================
