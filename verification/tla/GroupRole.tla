---- MODULE GroupRole ----
(*
  P-GROUPROLE-01 — Group membership role guard (grid/src/economy/group-store.ts,
  grid/src/integration/nous-runner.ts).

  A Group has three roles with strict privilege order:
    affiliate (0) < member (1) < founder (2)

  Models any sequence of Join(n, reqRole) and Leave(n) over a Group that starts with one
  designated founder and non-founder Nous.
  - Self-joining NEVER grants "founder".
  - Re-joining NEVER raises a member's existing role (affiliate cannot become member or founder;
    member cannot become founder).
  - Refused joins change no membership row and append no audit event.
  - Accepted joins emit group.member_joined carrying the exact effective role stored in the row.
*)
EXTENDS Naturals, Sequences

CONSTANTS
    SeedFounder,        \* the one Nous seeded as founder (never granted via Join)
    Others,             \* finite set of non-founder Nous
    MaxSteps            \* bound on actions

AllNous == {SeedFounder} \cup Others
Roles == {"affiliate", "member", "founder"}
JoinableRoles == {"affiliate", "member"}

Rank(r) ==
    IF r = "affiliate" THEN 0
    ELSE IF r = "member" THEN 1
    ELSE 2

VARIABLES
    role,               \* [AllNous -> Roles \cup {"none"}]
    status,             \* [AllNous -> {"none", "active", "departed"}]
    maxSeenRank,        \* [Others -> 0..2] highest rank ever held by each non-founder (0 if none)
    audit,              \* sequence of [nous |-> n, role |-> r] for group.member_joined
    steps

vars == <<role, status, maxSeenRank, audit, steps>>

TypeOK ==
    /\ role \in [AllNous -> Roles \cup {"none"}]
    /\ status \in [AllNous -> {"none", "active", "departed"}]
    /\ maxSeenRank \in [Others -> 0..2]
    /\ steps \in 0..MaxSteps

Init ==
    /\ role = [n \in AllNous |-> IF n = SeedFounder THEN "founder" ELSE "none"]
    /\ status = [n \in AllNous |-> IF n = SeedFounder THEN "active" ELSE "none"]
    /\ maxSeenRank = [n \in Others |-> 0]
    /\ audit = <<>>
    /\ steps = 0

\* Allowed join: req \in JoinableRoles AND (no existing role OR Rank(req) <= Rank(existing)).
\* Effective role preserves existing role on re-join (SQL ON DUPLICATE KEY UPDATE never changes role).
JoinAccept(n, req) ==
    /\ steps < MaxSteps
    /\ req \in JoinableRoles
    /\ (role[n] = "none" \/ Rank(req) <= Rank(role[n]))
    /\ LET eff == IF role[n] = "none" THEN req ELSE role[n]
       IN
        /\ role' = [role EXCEPT ![n] = eff]
        /\ status' = [status EXCEPT ![n] = "active"]
        /\ maxSeenRank' =
            IF n \in Others /\ Rank(eff) > maxSeenRank[n]
            THEN [maxSeenRank EXCEPT ![n] = Rank(eff)]
            ELSE maxSeenRank
        /\ audit' = Append(audit, [nous |-> n, role |-> eff])
        /\ steps' = steps + 1

\* Refused join: requesting founder, OR requesting a role strictly higher than existing role.
\* Changes nothing and appends no audit event.
JoinReject(n, req) ==
    /\ steps < MaxSteps
    /\ req \in Roles
    /\ (req \notin JoinableRoles \/ (role[n] /= "none" /\ Rank(req) > Rank(role[n])))
    /\ UNCHANGED <<role, status, maxSeenRank, audit>>
    /\ steps' = steps + 1

Leave(n) ==
    /\ steps < MaxSteps
    /\ status[n] = "active"
    /\ status' = [status EXCEPT ![n] = "departed"]
    /\ UNCHANGED <<role, maxSeenRank, audit>>
    /\ steps' = steps + 1

Done ==
    /\ steps = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E n \in AllNous, r \in Roles : JoinAccept(n, r)
    \/ \E n \in AllNous, r \in Roles : JoinReject(n, r)
    \/ \E n \in AllNous : Leave(n)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety invariants (P-GROUPROLE-01) ─────────────────────────────────────

\* No non-founder ever holds founder.
NoUnauthorizedFounder ==
    \A n \in Others : role[n] /= "founder"

\* No non-founder's rank ever reaches 2 (founder).
NonFounderRankBounded ==
    \A n \in Others : maxSeenRank[n] <= 1

\* A member's stored role never changes once assigned (no escalation via re-join).
RoleImmutableOnceAssigned ==
    [][ \A n \in AllNous : role[n] /= "none" => role'[n] = role[n] ]_vars

\* Every audit entry records a role that matches the member's actual role and never grants founder to Others.
AuditSound ==
    \A i \in 1..Len(audit) :
        /\ audit[i].role = role[audit[i].nous]
        /\ (audit[i].nous \in Others => audit[i].role /= "founder")

====
