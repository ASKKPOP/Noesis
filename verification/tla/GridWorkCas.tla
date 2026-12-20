-------------------------- MODULE GridWorkCas ------------------------------
EXTENDS Naturals, FiniteSets
(* P-GRIDWORKCAS-01 exact current role/version/hash. P-GRIDWORKCAS-02 atomic keyed receipt.
   P-GRIDWORKCAS-03 clock work retains the original boot binding and deadline.
   P-GRIDWORKCAS-04 current locked actor and assigned builder override stale membership reads. *)
CONSTANT MaxVersion
VARIABLES version, receipts, effects, boot, boundBoot, tick, clockAccepted, auth, clockAuth, actorActive, builderActive, actorObserved, builderObserved, roleAuth
vars == <<version,receipts,effects,boot,boundBoot,tick,clockAccepted,auth,clockAuth,actorActive,builderActive,actorObserved,builderObserved,roleAuth>>
Keys == 1..MaxVersion
Init == /\ version = 0 /\ receipts = {} /\ effects = {} /\ boot = 0 /\ boundBoot = 0
        /\ tick = 0 /\ clockAccepted = FALSE /\ auth = TRUE /\ clockAuth = TRUE
        /\ actorActive=TRUE /\ builderActive=TRUE /\ actorObserved=TRUE /\ builderObserved=TRUE /\ roleAuth=TRUE
Allowed(role, base, hash) == role /\ base = version /\ hash
ClockAllowed == boot = boundBoot /\ tick <= 1
RoleAllowed(create) == actorObserved /\ actorActive /\ (~create \/ (builderObserved /\ builderActive))
Write(k, role, base, hash, clock, create) == /\ version < MaxVersion /\ k \notin receipts
    /\ Allowed(role,base,hash) /\ RoleAllowed(create) /\ (~clock \/ ClockAllowed)
    /\ version' = version + 1 /\ receipts' = receipts \cup {k} /\ effects' = effects \cup {k}
    /\ auth' = Allowed(role,base,hash)
    /\ clockAccepted' = clock /\ clockAuth' = (~clock \/ ClockAllowed)
    /\ roleAuth' = (actorActive /\ (~create \/ builderActive))
    /\ UNCHANGED <<boot,boundBoot,tick,actorActive,builderActive,actorObserved,builderObserved>>
Advance == /\ tick < 2 /\ tick' = tick + 1 /\ UNCHANGED <<version,receipts,effects,boot,boundBoot,clockAccepted,auth,clockAuth,actorActive,builderActive,actorObserved,builderObserved,roleAuth>>
Restart == /\ boot = 0 /\ boot' = 1 /\ tick' = 0 /\ UNCHANGED <<version,receipts,effects,boundBoot,clockAccepted,auth,clockAuth,actorActive,builderActive,actorObserved,builderObserved,roleAuth>>
ObserveRoles == /\ actorObserved'=actorActive /\ builderObserved'=builderActive
    /\ UNCHANGED <<version,receipts,effects,boot,boundBoot,tick,clockAccepted,auth,clockAuth,actorActive,builderActive,roleAuth>>
ChangeActor == /\ actorActive'=~actorActive
    /\ UNCHANGED <<version,receipts,effects,boot,boundBoot,tick,clockAccepted,auth,clockAuth,builderActive,actorObserved,builderObserved,roleAuth>>
ChangeBuilder == /\ builderActive'=~builderActive
    /\ UNCHANGED <<version,receipts,effects,boot,boundBoot,tick,clockAccepted,auth,clockAuth,actorActive,actorObserved,builderObserved,roleAuth>>
Next == \/ \E k \in Keys, role \in BOOLEAN, base \in 0..MaxVersion, hash \in BOOLEAN, clock \in BOOLEAN, create \in BOOLEAN : Write(k,role,base,hash,clock,create)
        \/ Advance \/ Restart \/ ObserveRoles \/ ChangeActor \/ ChangeBuilder
Spec == Init /\ [][Next]_vars
TypeOK == /\ version \in 0..MaxVersion /\ receipts \subseteq Keys /\ effects \subseteq Keys
          /\ boot \in 0..1 /\ boundBoot = 0 /\ tick \in 0..2 /\ clockAccepted \in BOOLEAN /\ auth \in BOOLEAN /\ clockAuth \in BOOLEAN
LockedRole == roleAuth
Exact == auth
Atomic == /\ receipts = effects /\ version = Cardinality(receipts)
BoundClock == clockAccepted => clockAuth
=============================================================================
