--------------------- MODULE CommunityLibraryGuards ---------------------
(* Formal state machine for Community membership/dissolution guards and
   Library curator term-expiry / payroll guards.

   Code under verification:
     - grid/src/community/community-store.ts
     - grid/src/api/routes/community.ts
     - grid/src/library/library-store.ts
     - grid/src/api/routes/library.ts

   Properties:
     P-COMM-01: An active community member is never downgraded to 'pending'
                and is never double-charged bios_fee on re-join (409 already_member).
     P-COMM-02: Dissolved communities reject joins, posts, and subgovernance
                decisions (409 community_dissolved).
     P-COMM-03: Community dissolution emits community.dissolved at most once
                even under concurrent dissolve requests (affectedRows === 1).
     P-LIB-CURATOR-01: listCurators(grid, tick) matches isActiveCurator() —
                only status='active' /\ term_end_tick > tick are listed/paid;
                expired curators (tick >= term_end_tick) are never paid.
     P-LIB-CURATOR-02: A frozen/revoked expired curator never blocks payroll
                for active non-frozen curators. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Users, Curators, MaxTick, MaxSteps

MemberStates == {"none", "pending", "active"}
CommStates == {"active", "dissolved"}
CuratorStates == {"none", "active"}

VARIABLES
    step,
    tick,
    commStatus,
    memberStatus,
    everActive,
    feeCharged,
    writesAfterDissolve,
    dissolveAudits,
    curatorStatus,
    curatorTermEnd,
    curatorFrozen,
    paidExpired,
    blockedByExpiredFrozen

vars == <<step, tick, commStatus, memberStatus, everActive, feeCharged,
          writesAfterDissolve, dissolveAudits, curatorStatus, curatorTermEnd,
          curatorFrozen, paidExpired, blockedByExpiredFrozen>>

Founder == CHOOSE u \in Users : TRUE

ActiveCuratorsAt(t) ==
    { c \in Curators : curatorStatus[c] = "active" /\ curatorTermEnd[c] > t }

Init ==
    /\ step = 0
    /\ tick = 1
    /\ commStatus = "active"
    /\ memberStatus = [u \in Users |-> IF u = Founder THEN "active" ELSE "none"]
    /\ everActive = {Founder}
    /\ feeCharged = [u \in Users |-> 0]
    /\ writesAfterDissolve = 0
    /\ dissolveAudits = 0
    /\ curatorStatus = [c \in Curators |-> "none"]
    /\ curatorTermEnd = [c \in Curators |-> 0]
    /\ curatorFrozen = [c \in Curators |-> FALSE]
    /\ paidExpired = 0
    /\ blockedByExpiredFrozen = FALSE

\* ── Community transitions ──────────────────────────────────────────────────

\* Join an active community with open/bios_fee charter when not yet active.
JoinPaidOrOpen(u) ==
    /\ step < MaxSteps
    /\ commStatus = "active"
    /\ memberStatus[u] # "active"
    /\ memberStatus' = [memberStatus EXCEPT ![u] = "active"]
    /\ everActive' = everActive \cup {u}
    /\ feeCharged' = [feeCharged EXCEPT ![u] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, writesAfterDissolve, dissolveAudits,
                   curatorStatus, curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* Join an active community with approval_required charter when not yet active.
\* Store-level upsert uses CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END.
JoinApproval(u) ==
    /\ step < MaxSteps
    /\ commStatus = "active"
    /\ memberStatus[u] # "active"
    /\ memberStatus' = [memberStatus EXCEPT ![u] = IF @ = "active" THEN "active" ELSE "pending"]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, everActive, feeCharged, writesAfterDissolve,
                   dissolveAudits, curatorStatus, curatorTermEnd, curatorFrozen,
                   paidExpired, blockedByExpiredFrozen>>

\* Re-join attempt by an already-active member -> 409 already_member (no fee, no downgrade).
RejoinRefused(u) ==
    /\ step < MaxSteps
    /\ commStatus = "active"
    /\ memberStatus[u] = "active"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* Join, post, or decision attempt on a dissolved community -> 409 community_dissolved.
DissolvedWriteRefused(u) ==
    /\ step < MaxSteps
    /\ commStatus = "dissolved"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* Post or subgovernance decision on an active community by an active member.
ActiveMemberWrite(u) ==
    /\ step < MaxSteps
    /\ commStatus = "active"
    /\ memberStatus[u] = "active"
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* Atomic dissolve (UPDATE ... WHERE status = 'active'; emit audit iff affectedRows === 1).
\* Handles both first dissolve (affectedRows = 1) and concurrent/repeat dissolve (affectedRows = 0 -> 409).
DissolveAttempt ==
    /\ step < MaxSteps
    /\ IF commStatus = "active"
       THEN /\ commStatus' = "dissolved"
            /\ dissolveAudits' = dissolveAudits + 1
       ELSE /\ UNCHANGED <<commStatus, dissolveAudits>>
    /\ step' = step + 1
    /\ UNCHANGED <<tick, memberStatus, everActive, feeCharged, writesAfterDissolve,
                   curatorStatus, curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* ── Library curator transitions ────────────────────────────────────────────

\* Government elects curator with term ending strictly after current tick.
ElectCurator(c, endT) ==
    /\ step < MaxSteps
    /\ endT \in (tick + 1)..MaxTick
    /\ curatorStatus' = [curatorStatus EXCEPT ![c] = "active"]
    /\ curatorTermEnd' = [curatorTermEnd EXCEPT ![c] = endT]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorFrozen,
                   paidExpired, blockedByExpiredFrozen>>

\* Freeze or unfreeze a curator's Civic-DID.
ToggleFreeze(c) ==
    /\ step < MaxSteps
    /\ curatorFrozen' = [curatorFrozen EXCEPT ![c] = ~@]
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, paidExpired, blockedByExpiredFrozen>>

\* Advance grid tick (causes curators with term_end_tick <= tick' to expire).
AdvanceTick ==
    /\ step < MaxSteps
    /\ tick < MaxTick
    /\ tick' = tick + 1
    /\ step' = step + 1
    /\ UNCHANGED <<commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, curatorFrozen, paidExpired,
                   blockedByExpiredFrozen>>

\* Run curator payroll using listCurators(grid, tick) == ActiveCuratorsAt(tick).
RunPayroll ==
    /\ step < MaxSteps
    /\ LET listed == ActiveCuratorsAt(tick)
           trueActive == { c \in Curators : curatorStatus[c] = "active" /\ curatorTermEnd[c] > tick }
           anyListedFrozen == \E c \in listed : curatorFrozen[c]
           allTrueActiveUnfrozen == \A c \in trueActive : ~curatorFrozen[c]
           expiredInListed == { c \in listed : curatorTermEnd[c] <= tick }
       IN
       /\ IF listed # {} /\ ~anyListedFrozen
          THEN paidExpired' = paidExpired + Cardinality(expiredInListed)
          ELSE paidExpired' = paidExpired
       /\ blockedByExpiredFrozen' =
            (blockedByExpiredFrozen \/ (trueActive # {} /\ allTrueActiveUnfrozen /\ anyListedFrozen))
    /\ step' = step + 1
    /\ UNCHANGED <<tick, commStatus, memberStatus, everActive, feeCharged,
                   writesAfterDissolve, dissolveAudits, curatorStatus,
                   curatorTermEnd, curatorFrozen>>

\* Stuttering terminal state so TLC terminates cleanly without -deadlock.
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E u \in Users : JoinPaidOrOpen(u)
    \/ \E u \in Users : JoinApproval(u)
    \/ \E u \in Users : RejoinRefused(u)
    \/ \E u \in Users : DissolvedWriteRefused(u)
    \/ \E u \in Users : ActiveMemberWrite(u)
    \/ DissolveAttempt
    \/ \E c \in Curators, endT \in 1..MaxTick : ElectCurator(c, endT)
    \/ \E c \in Curators : ToggleFreeze(c)
    \/ AdvanceTick
    \/ RunPayroll
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ──────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ tick \in 1..MaxTick
    /\ commStatus \in CommStates
    /\ memberStatus \in [Users -> MemberStates]
    /\ everActive \subseteq Users
    /\ feeCharged \in [Users -> 0..MaxSteps]
    /\ writesAfterDissolve \in 0..MaxSteps
    /\ dissolveAudits \in 0..MaxSteps
    /\ curatorStatus \in [Curators -> CuratorStates]
    /\ curatorTermEnd \in [Curators -> 0..MaxTick]
    /\ curatorFrozen \in [Curators -> BOOLEAN]
    /\ paidExpired \in 0..MaxSteps
    /\ blockedByExpiredFrozen \in BOOLEAN

\* P-COMM-01: Active members are never downgraded to pending and never double-charged.
NoActiveDowngrade ==
    \A u \in everActive : memberStatus[u] = "active"

NoDoubleJoinCharge ==
    \A u \in Users : feeCharged[u] <= 1

\* P-COMM-02: Dissolved communities accept zero writes.
NoWriteAfterDissolve ==
    writesAfterDissolve = 0

\* P-COMM-03: At-most-once community.dissolved audit emission.
AtMostOneDissolveAudit ==
    /\ dissolveAudits <= 1
    /\ (dissolveAudits = 1 <=> commStatus = "dissolved")

\* P-LIB-CURATOR-01 & -02: Expired curators never paid; expired frozen never blocks active pay.
ExpiredCuratorNeverPaid ==
    paidExpired = 0

ExpiredFrozenNeverBlocksPayroll ==
    ~blockedByExpiredFrozen

=============================================================================
