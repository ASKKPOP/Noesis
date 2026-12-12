--------------------- MODULE PortalPolisRegistration ---------------------
(* Constitutional Portal -> Polis two-gate Nous registration statechart
   (D-V3-33 / D-V3-36 / D-V3-39 / Phase 54).
   grid/src/portal-workflows/nous-registration-store.ts
   grid/src/civic-registry/nous-charter-review.ts
   grid/src/api/routes/portal-nous-registration.ts

   P-REGFLOW-01 (Two-gate monotonicity & terminal absorption):
     Every filing starts in "requested", enters "polis_pending" only via a
     non-self Portal reviewer preScreen(pass = TRUE), and reaches "approved"
     (enabling Civic-DID issuance & residence assignment) only from
     "polis_pending" via polisReview when all Polis charter preconditions hold;
     out-of-order preScreen/polisReview calls change nothing, and "approved" /
     "rejected" are absorbing terminal states.
   P-REGFLOW-02 (At most one live filing per Nous; re-file only after reject):
     For each Nous on a Grid, at most one filing is ever in a live (non-rejected)
     state {"requested", "polis_pending", "approved"}; once "approved" (or while
     "requested" / "polis_pending"), duplicate filings are refused, whereas a
     rejected Nous may file a fresh "requested" record on a later tick without
     mutating the rejected record.
   P-REGFLOW-03 (Separation of duties — no self-review):
     A Tier-3 Portal reviewer whose DID equals filing.registrant_did is refused
     (403 self_review_forbidden) before preScreen or polisReview executes. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Operators, NousSet, MaxFilings, MaxSteps

Statuses == {"requested", "polis_pending", "approved", "rejected"}
LiveStatuses == {"requested", "polis_pending", "approved"}

VARIABLES
    step,
    tick,
    nextId,
    filings,        \* subset of 1..MaxFilings currently created
    fNous,          \* [1..MaxFilings -> NousSet]
    fSponsor,       \* [1..MaxFilings -> Operators]
    fStatus,        \* [1..MaxFilings -> Statuses]
    fPreScreenedBy, \* [1..MaxFilings -> Operators \cup {"none"}]
    fPolisChecked,  \* [1..MaxFilings -> BOOLEAN]
    fCharterOk,     \* [1..MaxFilings -> BOOLEAN]
    fResidence,     \* [1..MaxFilings -> BOOLEAN]
    everApproved,   \* subset of 1..MaxFilings that ever reached "approved"
    everRejected    \* subset of 1..MaxFilings that ever reached "rejected"

vars == <<step, tick, nextId, filings, fNous, fSponsor, fStatus,
          fPreScreenedBy, fPolisChecked, fCharterOk, fResidence,
          everApproved, everRejected>>

DefaultOp == CHOOSE op \in Operators : TRUE
DefaultNous == CHOOSE n \in NousSet : TRUE

LiveFilingsFor(n) ==
    { id \in filings : fNous[id] = n /\ fStatus[id] \in LiveStatuses }

ApprovedFilingsFor(n) ==
    { id \in filings : fNous[id] = n /\ fStatus[id] = "approved" }

Init ==
    /\ step = 0
    /\ tick = 1
    /\ nextId = 1
    /\ filings = {}
    /\ fNous = [i \in 1..MaxFilings |-> DefaultNous]
    /\ fSponsor = [i \in 1..MaxFilings |-> DefaultOp]
    /\ fStatus = [i \in 1..MaxFilings |-> "requested"]
    /\ fPreScreenedBy = [i \in 1..MaxFilings |-> "none"]
    /\ fPolisChecked = [i \in 1..MaxFilings |-> FALSE]
    /\ fCharterOk = [i \in 1..MaxFilings |-> FALSE]
    /\ fResidence = [i \in 1..MaxFilings |-> FALSE]
    /\ everApproved = {}
    /\ everRejected = {}

\* Advance tick (models later ticks allowing re-filing after rejection).
AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxSteps + 1
    /\ step' = step + 1
    /\ tick' = tick + 1
    /\ UNCHANGED <<nextId, filings, fNous, fSponsor, fStatus,
                   fPreScreenedBy, fPolisChecked, fCharterOk, fResidence,
                   everApproved, everRejected>>

\* Stage 1: Filing. Refused (no-op) if a live filing or citizen record already exists.
FileRegistration(sponsor, n) ==
    /\ step < MaxSteps
    /\ nextId <= MaxFilings
    /\ LiveFilingsFor(n) = {}
    /\ ApprovedFilingsFor(n) = {}
    /\ LET id == nextId IN
       /\ filings' = filings \cup {id}
       /\ nextId' = nextId + 1
       /\ fNous' = [fNous EXCEPT ![id] = n]
       /\ fSponsor' = [fSponsor EXCEPT ![id] = sponsor]
       /\ fStatus' = [fStatus EXCEPT ![id] = "requested"]
       /\ fPreScreenedBy' = [fPreScreenedBy EXCEPT ![id] = "none"]
       /\ fPolisChecked' = [fPolisChecked EXCEPT ![id] = FALSE]
       /\ fCharterOk' = [fCharterOk EXCEPT ![id] = FALSE]
       /\ fResidence' = [fResidence EXCEPT ![id] = FALSE]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, everApproved, everRejected>>

\* Refused duplicate filing while a live filing exists (409 registration_exists).
DuplicateFilingRefused(sponsor, n) ==
    /\ step < MaxSteps
    /\ LiveFilingsFor(n) # {}
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor, fStatus,
                   fPreScreenedBy, fPolisChecked, fCharterOk, fResidence,
                   everApproved, everRejected>>

\* Self-review attempt by filing's own sponsor -> 403 self_review_forbidden (no state change).
SelfReviewRefused(id) ==
    /\ step < MaxSteps
    /\ id \in filings
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor, fStatus,
                   fPreScreenedBy, fPolisChecked, fCharterOk, fResidence,
                   everApproved, everRejected>>

\* Stage 2a: Portal pre-screen PASS by a distinct reviewer -> "polis_pending".
PreScreenPass(id, reviewer) ==
    /\ step < MaxSteps
    /\ id \in filings
    /\ fStatus[id] = "requested"
    /\ reviewer # fSponsor[id]
    /\ fStatus' = [fStatus EXCEPT ![id] = "polis_pending"]
    /\ fPreScreenedBy' = [fPreScreenedBy EXCEPT ![id] = reviewer]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor,
                   fPolisChecked, fCharterOk, fResidence,
                   everApproved, everRejected>>

\* Stage 2b: Portal pre-screen REJECT by a distinct reviewer -> "rejected".
PreScreenReject(id, reviewer) ==
    /\ step < MaxSteps
    /\ id \in filings
    /\ fStatus[id] = "requested"
    /\ reviewer # fSponsor[id]
    /\ fStatus' = [fStatus EXCEPT ![id] = "rejected"]
    /\ fPreScreenedBy' = [fPreScreenedBy EXCEPT ![id] = reviewer]
    /\ everRejected' = everRejected \cup {id}
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor,
                   fPolisChecked, fCharterOk, fResidence, everApproved>>

\* Stage 3: Polis charter review on a "polis_pending" filing.
\* Charter passes iff charterEligible = TRUE and no other filing already approved this Nous.
PolisCharterReview(id, charterEligible) ==
    /\ step < MaxSteps
    /\ id \in filings
    /\ fStatus[id] = "polis_pending"
    /\ LET alreadyCitizen == ApprovedFilingsFor(fNous[id]) # {}
           approved == charterEligible /\ ~alreadyCitizen
       IN
       /\ fPolisChecked' = [fPolisChecked EXCEPT ![id] = TRUE]
       /\ fCharterOk' = [fCharterOk EXCEPT ![id] = approved]
       /\ IF approved
          THEN /\ fStatus' = [fStatus EXCEPT ![id] = "approved"]
               /\ fResidence' = [fResidence EXCEPT ![id] = TRUE]
               /\ everApproved' = everApproved \cup {id}
               /\ UNCHANGED everRejected
          ELSE /\ fStatus' = [fStatus EXCEPT ![id] = "rejected"]
               /\ UNCHANGED <<fResidence, everApproved>>
               /\ everRejected' = everRejected \cup {id}
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor, fPreScreenedBy>>

\* Out-of-order preScreen or polisReview returns bad_state without mutating anything.
OutOfOrderReviewRefused(id) ==
    /\ step < MaxSteps
    /\ id \in filings
    /\ (fStatus[id] # "requested" \/ fStatus[id] # "polis_pending")
    /\ step' = step + 1
    /\ UNCHANGED <<tick, nextId, filings, fNous, fSponsor, fStatus,
                   fPreScreenedBy, fPolisChecked, fCharterOk, fResidence,
                   everApproved, everRejected>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ AdvanceTick
    \/ \E s \in Operators, n \in NousSet :
        \/ FileRegistration(s, n)
        \/ DuplicateFilingRefused(s, n)
    \/ \E id \in 1..MaxFilings :
        \/ SelfReviewRefused(id)
        \/ OutOfOrderReviewRefused(id)
        \/ \E r \in Operators :
            \/ PreScreenPass(id, r)
            \/ PreScreenReject(id, r)
        \/ \E ok \in BOOLEAN :
            PolisCharterReview(id, ok)
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ tick \in 1..(MaxSteps + 1)
    /\ nextId \in 1..(MaxFilings + 1)
    /\ filings \subseteq 1..MaxFilings
    /\ fStatus \in [1..MaxFilings -> Statuses]
    /\ fPreScreenedBy \in [1..MaxFilings -> Operators \cup {"none"}]
    /\ fPolisChecked \in [1..MaxFilings -> BOOLEAN]
    /\ fCharterOk \in [1..MaxFilings -> BOOLEAN]
    /\ fResidence \in [1..MaxFilings -> BOOLEAN]
    /\ everApproved \subseteq filings
    /\ everRejected \subseteq filings

\* P-REGFLOW-01: Every approved filing passed BOTH Portal pre-screen AND Polis
\* charter review, and received its residence assignment; polis_pending requires pre-screen.
ApprovedRequiresBothGates ==
    \A id \in filings :
        /\ (fStatus[id] = "polis_pending") => (fPreScreenedBy[id] \in Operators)
        /\ (fStatus[id] = "approved") =>
            /\ fPreScreenedBy[id] \in Operators
            /\ fPolisChecked[id] = TRUE
            /\ fCharterOk[id] = TRUE
            /\ fResidence[id] = TRUE

\* P-REGFLOW-01: Approved and rejected are absorbing terminal states.
TerminalStatesAbsorbing ==
    /\ \A id \in everApproved : fStatus[id] = "approved"
    /\ \A id \in everRejected : fStatus[id] = "rejected"
    /\ everApproved \cap everRejected = {}

\* P-REGFLOW-02: At most one live filing (requested | polis_pending | approved) per Nous.
AtMostOneLivePerNous ==
    \A n \in NousSet : Cardinality(LiveFilingsFor(n)) <= 1

\* P-REGFLOW-03: No filing is ever pre-screened by its own registrant.
NeverSelfReviewed ==
    \A id \in filings :
        (fPreScreenedBy[id] # "none") => (fPreScreenedBy[id] # fSponsor[id])

=============================================================================
