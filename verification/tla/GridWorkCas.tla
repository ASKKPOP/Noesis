-------------------------- MODULE GridWorkCas ------------------------------
EXTENDS Naturals, FiniteSets
(* P-GRIDWORKCAS-01 exact current role/version/hash. P-GRIDWORKCAS-02 atomic keyed receipt.
   P-GRIDWORKCAS-03 clock work retains the original boot binding and deadline. *)
CONSTANT MaxVersion
VARIABLES version, receipts, effects, boot, boundBoot, tick, clockAccepted, auth, clockAuth
vars == <<version,receipts,effects,boot,boundBoot,tick,clockAccepted,auth,clockAuth>>
Keys == 1..MaxVersion
Init == /\ version = 0 /\ receipts = {} /\ effects = {} /\ boot = 0 /\ boundBoot = 0
        /\ tick = 0 /\ clockAccepted = FALSE /\ auth = TRUE /\ clockAuth = TRUE
Allowed(role, base, hash) == role /\ base = version /\ hash
ClockAllowed == boot = boundBoot /\ tick <= 1
Write(k, role, base, hash, clock) == /\ version < MaxVersion /\ k \notin receipts
    /\ Allowed(role,base,hash) /\ (~clock \/ ClockAllowed)
    /\ version' = version + 1 /\ receipts' = receipts \cup {k} /\ effects' = effects \cup {k}
    /\ auth' = Allowed(role,base,hash)
    /\ clockAccepted' = clock /\ clockAuth' = (~clock \/ ClockAllowed)
    /\ UNCHANGED <<boot,boundBoot,tick>>
Advance == /\ tick < 2 /\ tick' = tick + 1 /\ UNCHANGED <<version,receipts,effects,boot,boundBoot,clockAccepted,auth,clockAuth>>
Restart == /\ boot = 0 /\ boot' = 1 /\ tick' = 0 /\ UNCHANGED <<version,receipts,effects,boundBoot,clockAccepted,auth,clockAuth>>
Next == \/ \E k \in Keys, role \in BOOLEAN, base \in 0..MaxVersion, hash \in BOOLEAN, clock \in BOOLEAN : Write(k,role,base,hash,clock)
        \/ Advance \/ Restart
Spec == Init /\ [][Next]_vars
TypeOK == /\ version \in 0..MaxVersion /\ receipts \subseteq Keys /\ effects \subseteq Keys
          /\ boot \in 0..1 /\ boundBoot = 0 /\ tick \in 0..2 /\ clockAccepted \in BOOLEAN /\ auth \in BOOLEAN /\ clockAuth \in BOOLEAN
Exact == auth
Atomic == /\ receipts = effects /\ version = Cardinality(receipts)
BoundClock == clockAccepted => clockAuth
=============================================================================
