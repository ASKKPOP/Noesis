--------------------------- MODULE GovBill ---------------------------
(* Constitutional Polis Legislation state machine (Phase 46 / CIVGOV-01..06).
   Covers:
     grid/src/gov/gov-bill-store.ts
     grid/src/api/routes/gov.ts

   P-GOVBILL-01 (Distinct non-author co-sponsors & threshold eligibility):
     A bill's author can never co-sponsor their own bill, no Civic-DID can
     co-sponsor the same bill twice, cosponsor_count equals the exact cardinality
     of distinct non-author co-sponsors, and a bill reaches "cosponsored" only
     once cosponsor_count >= Threshold.
   P-GOVBILL-02 (Debate session opening gate):
     A debate session opens only for a bill in "cosponsored" status, immediately
     moves the bill to "in_session", and sets debate_deadline_tick > opened_at_tick.
   P-GOVBILL-03 (Debate window & session close absorption):
     Debate arguments are accepted only while the session is "open" and
     tick <= debate_deadline_tick; closing an "open" session records its outcome
     ("advanced_to_vote" or "withdrawn"), permanently transitions it to "closed",
     and links proposal_id on the bill only when outcome = "advanced_to_vote".
   P-GOVBILL-04 (Law enactment & repeal absorption):
     Enacting a law creates an "active" law linked to an existing bill and marks
     that bill "enacted"; repealing succeeds only for an "active" law,
     permanently moves it to "repealed" with repealing_bill_id and
     repealed_at_tick set, and ActiveLaws contains exclusively "active" laws.
   P-GOVBILL-05 (Hash-only audit parity):
     Every accepted bill, session, or law mutation emits exactly one matching
     gov.* audit event with hash-only fields (no raw text/title/argument leak),
     while refused mutations and debate arguments emit zero audit events. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Citizens, Proposals, Threshold, DebateWindow, MaxSteps

BillStatuses == {"none", "drafted", "cosponsored", "in_session", "enacted"}
SessionStatuses == {"none", "open", "closed"}
SessionOutcomes == {"none", "advanced_to_vote", "withdrawn"}
LawStatuses == {"none", "active", "repealed"}

VARIABLES
    step,
    tick,
    billStatus,        \* BillStatuses
    billAuthor,        \* Citizens \cup {"none"}
    cosponsors,        \* SUBSET Citizens
    cosponsorCount,    \* 0..Cardinality(Citizens)
    billProposalId,    \* Proposals \cup {"none"}
    sessionStatus,     \* SessionStatuses
    sessionOpenedTick, \* Nat
    sessionDeadline,   \* Nat
    sessionOutcome,    \* SessionOutcomes
    sessionClosedTick, \* Nat
    everClosedSession, \* BOOLEAN
    argCount,          \* Nat (number of accepted debate arguments)
    lawStatus,         \* LawStatuses
    lawEnactedTick,    \* Nat
    lawRepealedTick,   \* Nat
    everRepealedLaw,   \* BOOLEAN
    auditCount,        \* Nat (total gov.* audit events emitted)
    acceptedMutCount,  \* Nat (total accepted audited mutations)
    auditLeakedRaw     \* BOOLEAN (TRUE iff any raw text/DID entered audit)

vars == <<step, tick, billStatus, billAuthor, cosponsors, cosponsorCount,
          billProposalId, sessionStatus, sessionOpenedTick, sessionDeadline,
          sessionOutcome, sessionClosedTick, everClosedSession, argCount,
          lawStatus, lawEnactedTick, lawRepealedTick, everRepealedLaw,
          auditCount, acceptedMutCount, auditLeakedRaw>>

Init ==
    /\ step = 0
    /\ tick = 1
    /\ billStatus = "none"
    /\ billAuthor = "none"
    /\ cosponsors = {}
    /\ cosponsorCount = 0
    /\ billProposalId = "none"
    /\ sessionStatus = "none"
    /\ sessionOpenedTick = 0
    /\ sessionDeadline = 0
    /\ sessionOutcome = "none"
    /\ sessionClosedTick = 0
    /\ everClosedSession = FALSE
    /\ argCount = 0
    /\ lawStatus = "none"
    /\ lawEnactedTick = 0
    /\ lawRepealedTick = 0
    /\ everRepealedLaw = FALSE
    /\ auditCount = 0
    /\ acceptedMutCount = 0
    /\ auditLeakedRaw = FALSE

AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxSteps + 2
    /\ step' = step + 1
    /\ tick' = tick + 1
    /\ UNCHANGED <<billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 1. Draft bill (civic_did_required)
DraftBill(author) ==
    /\ step < MaxSteps
    /\ billStatus = "none"
    /\ billStatus' = "drafted"
    /\ billAuthor' = author
    /\ cosponsors' = {}
    /\ cosponsorCount' = 0
    /\ billProposalId' = "none"
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, sessionStatus, sessionOpenedTick, sessionDeadline,
                   sessionOutcome, sessionClosedTick, everClosedSession,
                   argCount, lawStatus, lawEnactedTick, lawRepealedTick,
                   everRepealedLaw, auditLeakedRaw>>

\* 2a. Co-sponsor bill (accepted: distinct non-author Civic-DID)
CosponsorBill(c) ==
    /\ step < MaxSteps
    /\ billStatus # "none"
    /\ c # billAuthor
    /\ c \notin cosponsors
    /\ LET newSet == cosponsors \cup {c}
           newCount == cosponsorCount + 1
       IN /\ cosponsors' = newSet
          /\ cosponsorCount' = newCount
          /\ billStatus' = IF billStatus = "drafted" /\ newCount >= Threshold
                           THEN "cosponsored"
                           ELSE billStatus
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billAuthor, billProposalId, sessionStatus,
                   sessionOpenedTick, sessionDeadline, sessionOutcome,
                   sessionClosedTick, everClosedSession, argCount,
                   lawStatus, lawEnactedTick, lawRepealedTick,
                   everRepealedLaw, auditLeakedRaw>>

\* 2b. Co-sponsor refused (self-cosponsor or duplicate -> 422 / 409, no state/audit change)
CosponsorRefused(c) ==
    /\ step < MaxSteps
    /\ billStatus # "none"
    /\ (c = billAuthor \/ c \in cosponsors)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 3a. Open debate session (government_only; requires bill.status = "cosponsored")
OpenSession ==
    /\ step < MaxSteps
    /\ billStatus = "cosponsored"
    /\ sessionStatus = "none"
    /\ billStatus' = "in_session"
    /\ sessionStatus' = "open"
    /\ sessionOpenedTick' = tick
    /\ sessionDeadline' = tick + DebateWindow
    /\ sessionOutcome' = "none"
    /\ sessionClosedTick' = 0
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, everClosedSession, argCount,
                   lawStatus, lawEnactedTick, lawRepealedTick,
                   everRepealedLaw, auditLeakedRaw>>

\* 3b. Open session refused (bill not cosponsored -> 422, no state/audit change)
OpenSessionRefused ==
    /\ step < MaxSteps
    /\ billStatus # "cosponsored"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 4a. Post debate argument (accepted: session open & tick <= deadline; NOT audit-chained)
PostArgument ==
    /\ step < MaxSteps
    /\ sessionStatus = "open"
    /\ tick <= sessionDeadline
    /\ argCount' = argCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 4b. Post debate argument refused (closed or past deadline -> 422)
PostArgumentRefused ==
    /\ step < MaxSteps
    /\ (sessionStatus # "open" \/ tick > sessionDeadline)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 5a. Close debate session (government_only; requires sessionStatus = "open")
CloseSession(outcome, prop) ==
    /\ step < MaxSteps
    /\ sessionStatus = "open"
    /\ outcome \in {"advanced_to_vote", "withdrawn"}
    /\ sessionStatus' = "closed"
    /\ sessionOutcome' = outcome
    /\ sessionClosedTick' = tick
    /\ everClosedSession' = TRUE
    /\ billProposalId' = IF outcome = "advanced_to_vote" /\ prop \in Proposals
                         THEN prop
                         ELSE billProposalId
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   sessionOpenedTick, sessionDeadline, argCount,
                   lawStatus, lawEnactedTick, lawRepealedTick,
                   everRepealedLaw, auditLeakedRaw>>

\* 5b. Close session refused (not open -> 422, no state/audit change)
CloseSessionRefused ==
    /\ step < MaxSteps
    /\ sessionStatus # "open"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* 6. Enact law (government_only; requires existing bill)
EnactLaw ==
    /\ step < MaxSteps
    /\ billStatus # "none"
    /\ lawStatus = "none"
    /\ lawStatus' = "active"
    /\ lawEnactedTick' = tick
    /\ billStatus' = "enacted"
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawRepealedTick,
                   everRepealedLaw, auditLeakedRaw>>

\* 7a. Repeal law (government_only; requires lawStatus = "active")
RepealLaw ==
    /\ step < MaxSteps
    /\ lawStatus = "active"
    /\ lawStatus' = "repealed"
    /\ lawRepealedTick' = tick
    /\ everRepealedLaw' = TRUE
    /\ auditCount' = auditCount + 1
    /\ acceptedMutCount' = acceptedMutCount + 1
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawEnactedTick,
                   auditLeakedRaw>>

\* 7b. Repeal law refused (not active -> 422, no state/audit change)
RepealLawRefused ==
    /\ step < MaxSteps
    /\ lawStatus # "active"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, billStatus, billAuthor, cosponsors, cosponsorCount,
                   billProposalId, sessionStatus, sessionOpenedTick,
                   sessionDeadline, sessionOutcome, sessionClosedTick,
                   everClosedSession, argCount, lawStatus, lawEnactedTick,
                   lawRepealedTick, everRepealedLaw, auditCount,
                   acceptedMutCount, auditLeakedRaw>>

\* Explicit terminal stuttering so TLC completes without -deadlock.
Done == step = MaxSteps /\ UNCHANGED vars

Next ==
    \/ AdvanceTick
    \/ \E a \in Citizens : DraftBill(a)
    \/ \E c \in Citizens : CosponsorBill(c)
    \/ \E c \in Citizens : CosponsorRefused(c)
    \/ OpenSession
    \/ OpenSessionRefused
    \/ PostArgument
    \/ PostArgumentRefused
    \/ \E o \in {"advanced_to_vote", "withdrawn"}, p \in Proposals \cup {"none"} : CloseSession(o, p)
    \/ CloseSessionRefused
    \/ EnactLaw
    \/ RepealLaw
    \/ RepealLawRefused
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ tick \in 1..(MaxSteps + 2)
    /\ billStatus \in BillStatuses
    /\ billAuthor \in Citizens \cup {"none"}
    /\ cosponsors \subseteq Citizens
    /\ cosponsorCount \in 0..Cardinality(Citizens)
    /\ billProposalId \in Proposals \cup {"none"}
    /\ sessionStatus \in SessionStatuses
    /\ sessionOutcome \in SessionOutcomes
    /\ lawStatus \in LawStatuses
    /\ everClosedSession \in BOOLEAN
    /\ everRepealedLaw \in BOOLEAN
    /\ auditLeakedRaw \in BOOLEAN

\* P-GOVBILL-01: no self-cosponsor, exact distinct count, threshold gate
CosponsorIntegrity ==
    /\ billAuthor \notin cosponsors
    /\ cosponsorCount = Cardinality(cosponsors)
    /\ (billStatus \in {"cosponsored", "in_session"} => cosponsorCount >= Threshold)

\* P-GOVBILL-02: session opens only from cosponsored, deadline strictly after open tick
SessionGateIntegrity ==
    /\ (sessionStatus # "none" =>
           /\ billStatus \in {"in_session", "enacted"}
           /\ cosponsorCount >= Threshold
           /\ sessionDeadline > sessionOpenedTick)

\* P-GOVBILL-03: closed session absorbing, proposal_id linked only on advanced_to_vote
SessionCloseAndProposalIntegrity ==
    /\ (everClosedSession => sessionStatus = "closed")
    /\ (sessionStatus = "closed" => sessionOutcome \in {"advanced_to_vote", "withdrawn"})
    /\ (billProposalId # "none" =>
           sessionStatus = "closed" /\ sessionOutcome = "advanced_to_vote")
    /\ (argCount > 0 => sessionStatus # "none")

\* P-GOVBILL-04: law enactment & repeal absorption
LawLifecycleIntegrity ==
    /\ (lawStatus # "none" => billStatus = "enacted" /\ lawEnactedTick > 0)
    /\ (everRepealedLaw => lawStatus = "repealed" /\ lawRepealedTick >= lawEnactedTick)
    /\ (lawStatus = "active" => lawRepealedTick = 0)

\* P-GOVBILL-05: audit parity and hash-only privacy
AuditParityAndPrivacy ==
    /\ auditCount = acceptedMutCount
    /\ auditLeakedRaw = FALSE
======================================================================
