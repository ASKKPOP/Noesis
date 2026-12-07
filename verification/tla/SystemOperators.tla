--------------------------- MODULE SystemOperators ---------------------------
(* System users of system.noesiis.com, added and removed by a super user (2026-12-06):
   P-SYSOPS-01 … -05. The allowlist maps a DID to a grant [op, tier, src]: src "env" for the
   super users of GRID_OPERATOR_DIDS (read from .env at boot, never changed from the site), src
   "db" for the rows of the system_operators table. mergeOperatorGrants(env, rows) builds the
   allowlist at boot: every env grant unchanged plus a "db" grant per row whose DID is not an env
   DID. The add route (caller, DID, tier), the remove route (caller, operator id) and the list
   route each answer an env caller only (403 super_user_required); add refuses an env DID (409
   super_user) or a DID already a system user (409 already_operator); remove refuses an unknown
   operator id (404 not_found) and an env grant (403 super_user_fixed). A successful add or remove
   writes its row, its allowlist entry and ONE audit event; a refusal writes nothing.

   Every DID may call every route: the super users, the db system users, and strangers with no
   grant. `allow` is its own variable that the routes mutate, so AllowIsMerge (the allowlist always
   equals what a restart would rebuild from .env and the table) says something.

   Able to fail: OpenAdd = TRUE (any caller may add) breaks OkOnlySuper and OnlySuperWrites;
   AddOverEnv = TRUE (add takes an env DID) breaks EnvFixed, TableDisjointEnv and AllowIsMerge;
   RemoveEnv = TRUE (remove takes an env grant) breaks EnvFixed and AllowIsMerge;
   AuditOnRefuse = TRUE (a refused call still writes an audit event) breaks AuditCount and
   RefusedWritesNothing (each alone). *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Dids,      \* every DID that may call or be named
          Env,       \* GRID_OPERATOR_DIDS: the super users, fixed for the run
          Tiers,     \* the permission tiers a system user may get (H1..H5)
          EnvTier,   \* the tier an env grant carries
          MaxIds,    \* how many operator ids the table may issue (the bound)
          None,
          OpenAdd, AddOverEnv, RemoveEnv, AuditOnRefuse

ASSUME Env \subseteq Dids /\ Dids \subseteq Nat

DbBase == 100                                  \* db operator ids: 100, 101, …; env ids: the DID itself
DbIds == {DbBase + i : i \in 0..MaxIds}        \* includes one id that is never issued (unknown)
OpIds == Dids \cup DbIds
Added == "operator.system_operator_added"
Removed == "operator.system_operator_removed"

EnvGrant(d) == [op |-> d, tier |-> EnvTier, src |-> "env"]
Row == [op : DbIds, tier : Tiers]
Grant == [op : OpIds, tier : Tiers \cup {EnvTier}, src : {"env", "db"}]

(* P-SYSOPS-05: mergeOperatorGrants(env, rows). *)
Merge(t) == [d \in Dids |->
                IF d \in Env THEN EnvGrant(d)
                ELSE IF t[d] = None THEN None
                ELSE [op |-> t[d].op, tier |-> t[d].tier, src |-> "db"]]

VARIABLES table,   \* system_operators: DID -> row, or None
          allow,   \* the in-memory allowlist: DID -> grant, or None
          audit,   \* the audit events this feature appended, in order
          nextId,  \* the next db operator id (DbBase + nextId)
          last     \* this step's call: [caller, kind, ok, did, tier, op], None after a restart

vars == <<table, allow, audit, nextId, last>>

IsSuper(c) == allow[c] # None /\ allow[c].src = "env"

TypeOK ==
    /\ table \in [Dids -> Row \cup {None}]
    /\ allow \in [Dids -> Grant \cup {None}]
    /\ audit \in Seq({Added, Removed})
    /\ nextId \in 0..MaxIds
    /\ last \in [caller : Dids, kind : {"add", "remove", "list"}, ok : BOOLEAN,
                 did : Dids \cup {None}, tier : Tiers \cup {EnvTier}, op : OpIds] \cup {None}

Init ==
    /\ table = [d \in Dids |-> None]
    /\ allow = Merge(table)
    /\ audit = <<>>
    /\ nextId = 0
    /\ last = None

(* POST add: caller c names DID d (the email's DID) and tier t. *)
Add(c, d, t) ==
    LET id == DbBase + nextId
        ok == /\ IsSuper(c) \/ OpenAdd
              /\ ~(allow[d] # None /\ allow[d].src = "env" /\ ~AddOverEnv)
              /\ ~(allow[d] # None /\ allow[d].src = "db")
    IN /\ nextId < MaxIds
       /\ IF ok
            THEN /\ table' = [table EXCEPT ![d] = [op |-> id, tier |-> t]]
                 /\ allow' = [allow EXCEPT ![d] = [op |-> id, tier |-> t, src |-> "db"]]
                 /\ nextId' = nextId + 1
                 /\ audit' = Append(audit, Added)
            ELSE /\ UNCHANGED <<table, allow, nextId>>
                 /\ audit' = IF AuditOnRefuse THEN Append(audit, Added) ELSE audit
       /\ last' = [caller |-> c, kind |-> "add", ok |-> ok, did |-> d, tier |-> t, op |-> id]

(* DELETE remove: caller c names operator id o. *)
Remove(c, o) ==
    LET found == {d \in Dids : allow[d] # None /\ allow[d].op = o}
        d0 == IF found = {} THEN None ELSE CHOOSE d \in found : TRUE
        ok == /\ IsSuper(c)
              /\ found # {}
              /\ allow[d0].src = "db" \/ RemoveEnv
    IN /\ IF ok
            THEN /\ table' = [table EXCEPT ![d0] = None]
                 /\ allow' = [allow EXCEPT ![d0] = None]
                 /\ audit' = Append(audit, Removed)
            ELSE /\ UNCHANGED <<table, allow>>
                 /\ audit' = IF AuditOnRefuse THEN Append(audit, Removed) ELSE audit
       /\ UNCHANGED nextId
       /\ last' = [caller |-> c, kind |-> "remove", ok |-> ok, did |-> d0, tier |-> EnvTier, op |-> o]

(* GET list: read-only. *)
List(c) ==
    /\ UNCHANGED <<table, allow, audit, nextId>>
    /\ last' = [caller |-> c, kind |-> "list", ok |-> IsSuper(c), did |-> None, tier |-> EnvTier, op |-> c]

(* The Grid restarts: the allowlist is rebuilt from .env and the table. *)
Restart ==
    /\ allow' = Merge(table)
    /\ last' = None
    /\ UNCHANGED <<table, audit, nextId>>

Next ==
    \/ \E c \in Dids, d \in Dids, t \in Tiers : Add(c, d, t)
    \/ \E c \in Dids, o \in OpIds : Remove(c, o)
    \/ \E c \in Dids : List(c)
    \/ Restart

Spec == Init /\ [][Next]_vars

Count(e) == Cardinality({i \in 1..Len(audit) : audit[i] = e})

(* P-SYSOPS-02: an env grant is always there and never changes. *)
EnvFixed == \A d \in Env : allow[d] = EnvGrant(d)

(* P-SYSOPS-02: no env DID is ever stored as a system user. *)
TableDisjointEnv == \A d \in Env : table[d] = None

(* P-SYSOPS-05: the allowlist is always what mergeOperatorGrants(env, table) gives. *)
AllowIsMerge == allow = Merge(table)

(* P-SYSOPS-01: the allowlist's super users are exactly GRID_OPERATOR_DIDS. *)
SuperIsEnv == \A c \in Dids : IsSuper(c) <=> c \in Env

(* P-SYSOPS-01: every call that succeeded came from a super user. *)
OkOnlySuper == last # None /\ last.ok => last.caller \in Env

(* Operator ids name one grant each. *)
OpIdsUnique == \A a, b \in Dids : allow[a] # None /\ allow[b] # None /\ allow[a].op = allow[b].op => a = b

(* P-SYSOPS-04: one "added" event per issued id, and added − removed = the system users stored. *)
AuditCount ==
    /\ Count(Added) = nextId
    /\ Count(Added) = Count(Removed) + Cardinality({d \in Dids : table[d] # None})

Okay == last' # None /\ last'.ok

(* P-SYSOPS-01, -04: a refused call writes nothing — no row, no allowlist change, no audit event. *)
RefusedWritesNothing == [][last' # None /\ ~last'.ok => UNCHANGED <<table, allow, audit, nextId>>]_vars

(* P-SYSOPS-01: only a super user's successful call changes the table, the allowlist or the audit. *)
OnlySuperWrites ==
    [][(table' # table \/ allow' # allow \/ audit' # audit) => Okay /\ last'.caller \in Env]_vars

(* P-SYSOPS-02: a successful add sets exactly that DID, to the given tier with source "db". *)
AddExact ==
    [][Okay /\ last'.kind = "add" =>
        /\ allow[last'.did] = None
        /\ allow'[last'.did] = [op |-> last'.op, tier |-> last'.tier, src |-> "db"]
        /\ table'[last'.did] = [op |-> last'.op, tier |-> last'.tier]
        /\ \A x \in Dids \ {last'.did} : allow'[x] = allow[x] /\ table'[x] = table[x]]_vars

(* P-SYSOPS-03: a successful remove deletes exactly that db grant, from allowlist and table. *)
RemoveExact ==
    [][Okay /\ last'.kind = "remove" =>
        /\ allow[last'.did] # None /\ allow[last'.did].op = last'.op /\ allow[last'.did].src = "db"
        /\ allow' = [allow EXCEPT ![last'.did] = None]
        /\ table' = [table EXCEPT ![last'.did] = None]]_vars

(* P-SYSOPS-03: removing an operator id no grant has changes nothing. *)
RemoveUnknown ==
    [][last' # None /\ last'.kind = "remove" /\ ~(\E d \in Dids : allow[d] # None /\ allow[d].op = last'.op)
        => UNCHANGED <<table, allow, audit, nextId>>]_vars

(* P-SYSOPS-04: a successful add or remove appends exactly one event of its type; others none. *)
AuditOnePerChange ==
    [][/\ Len(audit') = Len(audit) + (IF Okay /\ last'.kind \in {"add", "remove"} THEN 1 ELSE 0)
       /\ SubSeq(audit', 1, Len(audit)) = audit
       /\ Okay /\ last'.kind = "add" => audit'[Len(audit')] = Added
       /\ Okay /\ last'.kind = "remove" => audit'[Len(audit')] = Removed]_vars

=============================================================================
