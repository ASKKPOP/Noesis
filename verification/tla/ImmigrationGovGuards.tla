------------------------ MODULE ImmigrationGovGuards ------------------------
(*
 * P-IMM-CHAL-01, P-IMM-CHAL-02, P-GOV-ENACT-01, P-GOV-ENACT-02
 *
 * Models:
 *   1. Immigration ChallengeStore FIFO per-DID eviction + active-Nous DID gate
 *      (grid/src/immigration/challenge.ts, grid/src/api/routes/immigration.ts).
 *   2. Government v3 legislative state machine guards for enact, repeal, and cosponsor
 *      (grid/src/api/routes/gov.ts).
 *)
EXTENDS Naturals, Sequences

CONSTANTS Dids, ActiveNous, MaxPerDid, MaxOutstanding, Bills, MaxSteps

VARIABLES
    step,
    chalQueues,
    nextNonce,
    billStatus,
    billProposal,
    billCosponsors,
    lawStatus,
    enactCount,
    repealedBy

vars == <<step, chalQueues, nextNonce, billStatus, billProposal, billCosponsors, lawStatus, enactCount, repealedBy>>

RECURSIVE SumLen(_)
SumLen(S) ==
    IF S = {} THEN 0
    ELSE LET d == CHOOSE x \in S : TRUE
         IN Len(chalQueues[d]) + SumLen(S \ {d})

TotalNonces == SumLen(Dids)

Init ==
    /\ step = 0
    /\ chalQueues = [d \in Dids |-> <<>>]
    /\ nextNonce = 1
    /\ billStatus = [b \in Bills |-> "none"]
    /\ billProposal = [b \in Bills |-> "none"]
    /\ billCosponsors = [b \in Bills |-> 0]
    /\ lawStatus = [b \in Bills |-> "none"]
    /\ enactCount = [b \in Bills |-> 0]
    /\ repealedBy = [b \in Bills |-> "none"]

\* P-IMM-CHAL-01 & P-IMM-CHAL-02:
\* Unregistered / revoked / human DIDs are refused and allocate zero slots.
\* Active Nous DIDs at MaxPerDid FIFO-evict their oldest live nonce (never locked out).
RequestChallenge(d) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ IF d \notin ActiveNous THEN
           UNCHANGED <<chalQueues, nextNonce>>
       ELSE IF Len(chalQueues[d]) >= MaxPerDid THEN
           /\ chalQueues' = [chalQueues EXCEPT ![d] = Append(Tail(@), nextNonce)]
           /\ nextNonce' = nextNonce + 1
       ELSE IF TotalNonces < MaxOutstanding THEN
           /\ chalQueues' = [chalQueues EXCEPT ![d] = Append(@, nextNonce)]
           /\ nextNonce' = nextNonce + 1
       ELSE
           UNCHANGED <<chalQueues, nextNonce>>
    /\ UNCHANGED <<billStatus, billProposal, billCosponsors, lawStatus, enactCount, repealedBy>>

ConsumeChallenge(d) ==
    /\ step < MaxSteps
    /\ Len(chalQueues[d]) > 0
    /\ step' = step + 1
    /\ chalQueues' = [chalQueues EXCEPT ![d] = Tail(@)]
    /\ UNCHANGED <<nextNonce, billStatus, billProposal, billCosponsors, lawStatus, enactCount, repealedBy>>

\* P-GOV-ENACT-01 & P-GOV-ENACT-02:
DraftBill(b) ==
    /\ step < MaxSteps
    /\ billStatus[b] = "none"
    /\ step' = step + 1
    /\ billStatus' = [billStatus EXCEPT ![b] = "drafted"]
    /\ UNCHANGED <<chalQueues, nextNonce, billProposal, billCosponsors, lawStatus, enactCount, repealedBy>>

CosponsorBill(b) ==
    /\ step < MaxSteps
    /\ billStatus[b] \in {"drafted", "cosponsored"}
    /\ step' = step + 1
    /\ billCosponsors' = [billCosponsors EXCEPT ![b] = @ + 1]
    /\ billStatus' = [billStatus EXCEPT ![b] = "cosponsored"]
    /\ UNCHANGED <<chalQueues, nextNonce, billProposal, lawStatus, enactCount, repealedBy>>

OpenSession(b) ==
    /\ step < MaxSteps
    /\ billStatus[b] = "cosponsored"
    /\ step' = step + 1
    /\ billStatus' = [billStatus EXCEPT ![b] = "in_session"]
    /\ UNCHANGED <<chalQueues, nextNonce, billProposal, billCosponsors, lawStatus, enactCount, repealedBy>>

LinkProposal(b, outcome) ==
    /\ step < MaxSteps
    /\ billStatus[b] = "in_session"
    /\ billProposal[b] = "none"
    /\ outcome \in {"open", "rejected", "passed"}
    /\ step' = step + 1
    /\ billProposal' = [billProposal EXCEPT ![b] = outcome]
    /\ UNCHANGED <<chalQueues, nextNonce, billStatus, billCosponsors, lawStatus, enactCount, repealedBy>>

EnactBill(b, sup) ==
    /\ step < MaxSteps
    /\ billStatus[b] = "in_session"
    /\ billProposal[b] = "passed"
    /\ (sup = "none" \/ (sup \in Bills /\ lawStatus[sup] = "active"))
    /\ step' = step + 1
    /\ billStatus' = [billStatus EXCEPT ![b] = "enacted"]
    /\ lawStatus' = [lawStatus EXCEPT ![b] = "active"]
    /\ enactCount' = [enactCount EXCEPT ![b] = @ + 1]
    /\ UNCHANGED <<chalQueues, nextNonce, billProposal, billCosponsors, repealedBy>>

RepealLaw(b, repBill) ==
    /\ step < MaxSteps
    /\ lawStatus[b] = "active"
    /\ repBill \in Bills
    /\ billStatus[repBill] # "none"
    /\ step' = step + 1
    /\ lawStatus' = [lawStatus EXCEPT ![b] = "repealed"]
    /\ repealedBy' = [repealedBy EXCEPT ![b] = repBill]
    /\ UNCHANGED <<chalQueues, nextNonce, billStatus, billProposal, billCosponsors, enactCount>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ (\E d \in Dids : RequestChallenge(d) \/ ConsumeChallenge(d))
    \/ (\E b \in Bills :
           DraftBill(b)
        \/ CosponsorBill(b)
        \/ OpenSession(b)
        \/ (\E outcome \in {"open", "rejected", "passed"} : LinkProposal(b, outcome))
        \/ (\E sup \in Bills \cup {"none"} : EnactBill(b, sup))
        \/ (\E repBill \in Bills : RepealLaw(b, repBill)))
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ nextNonce \in 1..(MaxSteps + 1)
    /\ \A d \in Dids : Len(chalQueues[d]) <= MaxPerDid
    /\ \A b \in Bills :
        /\ billStatus[b] \in {"none", "drafted", "cosponsored", "in_session", "enacted"}
        /\ billProposal[b] \in {"none", "open", "rejected", "passed"}
        /\ billCosponsors[b] \in 0..MaxSteps
        /\ lawStatus[b] \in {"none", "active", "repealed"}
        /\ enactCount[b] \in 0..2
        /\ repealedBy[b] \in Bills \cup {"none"}

\* P-IMM-CHAL-01: unregistered / revoked / human DIDs never hold a challenge slot.
UnregisteredZeroSlots ==
    \A d \in Dids \ ActiveNous : Len(chalQueues[d]) = 0

\* P-IMM-CHAL-02: per-DID and global challenge counts stay bounded; FIFO eviction prevents lockout.
ChallengeBoundedNoLockout ==
    /\ \A d \in Dids : Len(chalQueues[d]) <= MaxPerDid
    /\ TotalNonces <= MaxOutstanding

\* P-GOV-ENACT-01: a bill is enacted at most once, and only from in_session with a passed proposal.
EnactSafety ==
    \A b \in Bills :
        /\ enactCount[b] <= 1
        /\ (billStatus[b] = "enacted" => billProposal[b] = "passed" /\ enactCount[b] = 1)
        /\ (lawStatus[b] # "none" => billStatus[b] = "enacted")

\* P-GOV-ENACT-02: a repealed law always references an existing repealing bill; cosponsor never fires on non-open bills.
RepealAndCosponsorSafety ==
    \A b \in Bills :
        /\ (lawStatus[b] = "repealed" => repealedBy[b] \in Bills /\ billStatus[repealedBy[b]] # "none")
        /\ (billStatus[b] = "none" => billCosponsors[b] = 0)
=============================================================================
