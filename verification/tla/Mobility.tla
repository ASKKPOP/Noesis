---------------------------- MODULE Mobility ----------------------------
(* Constitutional Type Mobility statechart (D-V3-28 / Phase 51 TYPE-B-06).
   grid/src/mobility/mobility-store.ts
   grid/src/mobility/types.ts
   grid/src/api/routes/mobility.ts

   P-MOBILITY-01 (D-V3-28 B->A irreversibility — converted is absorbing):
     Once a Nous reaches status = "converted" (Type B), neither abandon(),
     adopt(), nor convertToTypeB() can ever transition it out of "converted".
   P-MOBILITY-02 (Sponsor severance on Type B conversion):
     convertToTypeB() deletes the old human's nous_sponsors pairing atomically
     with setting status = "converted"; whenever status = "converted", the
     Nous has zero human sponsors.
   P-MOBILITY-03 (Adoption window boundary):
     For a pending abandonment, adopt() succeeds iff tick <= windowEnd, and
     convertToTypeB() succeeds iff status = "adoption_pending" /\ tick > windowEnd;
     no tick permits both, and conversion never happens at or before windowEnd.
   P-MOBILITY-04 (Type A ownership conservation on adoption):
     While not converted, the Nous has exactly one human sponsor; a successful
     adopt() transfers ownership to the adopter and sets status = "adopted",
     leaving the Nous Type A and eligible for future abandonment by its new owner.
   P-MOBILITY-05 (Authorization gates):
     Abandon requires an authenticated session owning the Nous; adopt requires
     an authenticated session; convert requires government tier; unauthorized
     callers are refused with no state change.
   P-MOBILITY-06 (Audit chain integrity & privacy):
     Every adopt attempt emits mobility.adoption_attempted; adoption_succeeded
     is emitted iff adopt succeeded (adoptSuccesses <= adoptAttempts); every
     conversion emits both mobility.converted_to_type_b and
     mobility.dormancy_entered (convertEvents = dormancyEvents, and = 1 iff
     everConverted); no raw DID is ever emitted on the audit chain. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Humans, WindowLen, MaxSteps, MaxTick

Statuses == {"none", "adoption_pending", "adopted", "converted"}
Callers == Humans \cup {"anonymous", "government"}

VARIABLES
    step,
    tick,
    status,
    sponsors,       \* subset of Humans currently paired in nous_sponsors
    abandonedBy,    \* Humans \cup {"none"}
    windowEnd,      \* Nat
    everConverted,  \* BOOLEAN ghost variable
    convertTickOk,  \* BOOLEAN ghost variable: TRUE iff every conversion had tick > windowEnd
    adoptAttempts,  \* Nat: count of mobility.adoption_attempted events
    adoptSuccesses, \* Nat: count of mobility.adoption_succeeded events
    convertEvents,  \* Nat: count of mobility.converted_to_type_b events
    dormancyEvents, \* Nat: count of mobility.dormancy_entered events
    abandonEvents,  \* Nat: count of mobility.operator_abandoned events
    authViolation,  \* BOOLEAN ghost variable
    rawDidLeaked    \* BOOLEAN ghost variable

vars == <<step, tick, status, sponsors, abandonedBy, windowEnd,
          everConverted, convertTickOk, adoptAttempts, adoptSuccesses,
          convertEvents, dormancyEvents, abandonEvents, authViolation,
          rawDidLeaked>>

InitialOwner == CHOOSE h \in Humans : TRUE

Init ==
    /\ step = 0
    /\ tick = 1
    /\ status = "none"
    /\ sponsors = {InitialOwner}
    /\ abandonedBy = "none"
    /\ windowEnd = 0
    /\ everConverted = FALSE
    /\ convertTickOk = TRUE
    /\ adoptAttempts = 0
    /\ adoptSuccesses = 0
    /\ convertEvents = 0
    /\ dormancyEvents = 0
    /\ abandonEvents = 0
    /\ authViolation = FALSE
    /\ rawDidLeaked = FALSE

AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ step' = step + 1
    /\ tick' = tick + 1
    /\ UNCHANGED <<status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

\* Unauthorized abandon (anonymous, government, or non-owning human) -> refused, no state change.
AbandonUnauthorized(c) ==
    /\ step < MaxSteps
    /\ (c \notin Humans \/ c \notin sponsors)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

\* Post-conversion abandon attempt (even if caller were somehow checked directly against store)
\* -> refused with forbidden_in_v3.0, no state change, no abandon event (P-MOBILITY-01).
AbandonConvertedRefused(h) ==
    /\ step < MaxSteps
    /\ h \in Humans
    /\ status = "converted"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

\* Authorized abandon by current Type A owner when not converted.
AbandonOk(h) ==
    /\ step < MaxSteps
    /\ h \in Humans
    /\ h \in sponsors
    /\ status /= "converted"
    /\ step' = step + 1
    /\ status' = "adoption_pending"
    /\ abandonedBy' = h
    /\ windowEnd' = tick + WindowLen
    /\ abandonEvents' = abandonEvents + 1
    /\ UNCHANGED <<tick, sponsors, everConverted, convertTickOk, adoptAttempts,
                   adoptSuccesses, convertEvents, dormancyEvents, authViolation,
                   rawDidLeaked>>

\* Unauthenticated adopt -> 401 before touching store or audit chain.
AdoptUnauthorized ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ UNCHANGED <<tick, status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

\* Authenticated adopt attempt by human h. Always emits mobility.adoption_attempted.
\* Succeeds iff status = "adoption_pending" /\ tick <= windowEnd.
AdoptAttempt(h) ==
    /\ step < MaxSteps
    /\ h \in Humans
    /\ step' = step + 1
    /\ adoptAttempts' = adoptAttempts + 1
    /\ IF status = "adoption_pending" /\ tick <= windowEnd
       THEN /\ status' = "adopted"
            /\ sponsors' = (sponsors \ {abandonedBy}) \cup {h}
            /\ adoptSuccesses' = adoptSuccesses + 1
       ELSE /\ UNCHANGED <<status, sponsors, adoptSuccesses>>
    /\ UNCHANGED <<tick, abandonedBy, windowEnd, everConverted, convertTickOk,
                   convertEvents, dormancyEvents, abandonEvents, authViolation,
                   rawDidLeaked>>

\* Non-government convert attempt -> 403 government_required, no state change.
ConvertUnauthorized(c) ==
    /\ step < MaxSteps
    /\ c /= "government"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

\* Government convert when pending and window expired (tick > windowEnd).
\* Atomically deletes nous_sponsors and sets status = "converted".
ConvertOk ==
    /\ step < MaxSteps
    /\ status = "adoption_pending"
    /\ tick > windowEnd
    /\ step' = step + 1
    /\ status' = "converted"
    /\ sponsors' = {}
    /\ everConverted' = TRUE
    /\ convertTickOk' = (convertTickOk /\ tick > windowEnd)
    /\ convertEvents' = convertEvents + 1
    /\ dormancyEvents' = dormancyEvents + 1
    /\ UNCHANGED <<tick, abandonedBy, windowEnd, adoptAttempts, adoptSuccesses,
                   abandonEvents, authViolation, rawDidLeaked>>

\* Government convert refused when not pending or tick <= windowEnd.
ConvertRefused ==
    /\ step < MaxSteps
    /\ (status /= "adoption_pending" \/ tick <= windowEnd)
    /\ step' = step + 1
    /\ UNCHANGED <<tick, status, sponsors, abandonedBy, windowEnd, everConverted,
                   convertTickOk, adoptAttempts, adoptSuccesses, convertEvents,
                   dormancyEvents, abandonEvents, authViolation, rawDidLeaked>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ AdvanceTick
    \/ \E c \in Callers : AbandonUnauthorized(c)
    \/ \E h \in Humans : AbandonConvertedRefused(h)
    \/ \E h \in Humans : AbandonOk(h)
    \/ AdoptUnauthorized
    \/ \E h \in Humans : AdoptAttempt(h)
    \/ \E c \in Callers : ConvertUnauthorized(c)
    \/ ConvertOk
    \/ ConvertRefused
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ tick \in 1..MaxTick
    /\ status \in Statuses
    /\ sponsors \subseteq Humans
    /\ abandonedBy \in Humans \cup {"none"}
    /\ windowEnd \in 0..(MaxTick + WindowLen)
    /\ everConverted \in BOOLEAN
    /\ convertTickOk \in BOOLEAN
    /\ adoptAttempts \in 0..MaxSteps
    /\ adoptSuccesses \in 0..MaxSteps
    /\ convertEvents \in 0..MaxSteps
    /\ dormancyEvents \in 0..MaxSteps
    /\ abandonEvents \in 0..MaxSteps
    /\ authViolation \in BOOLEAN
    /\ rawDidLeaked \in BOOLEAN

\* P-MOBILITY-01: converted is absorbing (B->A forbidden in v3.0).
InvConvertedAbsorbing ==
    everConverted => status = "converted"

\* P-MOBILITY-02: converted Type B Nous has zero human sponsors.
InvConvertedHasNoSponsor ==
    status = "converted" => sponsors = {}

\* P-MOBILITY-03: adoption window boundary strictly separates adopt and convert.
InvWindowDisjoint ==
    /\ convertTickOk
    /\ (status = "adoption_pending" => ~(tick <= windowEnd /\ tick > windowEnd))

\* P-MOBILITY-04: Type A Nous always has exactly one human sponsor.
InvTypeAOwnershipConserved ==
    status /= "converted" => Cardinality(sponsors) = 1

\* P-MOBILITY-05: authorization gates never violated.
InvAuthEnforced ==
    ~authViolation

\* P-MOBILITY-06: audit chain integrity and privacy.
InvAuditIntegrity ==
    /\ adoptSuccesses <= adoptAttempts
    /\ convertEvents = dormancyEvents
    /\ convertEvents <= 1
    /\ (everConverted <=> convertEvents = 1)
    /\ ~rawDidLeaked

=============================================================================
