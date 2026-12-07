------------------------------ MODULE ExileRegister ------------------------------
(* D-POL-03 (2026-12-04). Model of grid/src/portal-identity/register.ts (recordSanctionOnRegister,
   liftExileFromRegister) and grid/src/court/court-store.ts decide() for an overturned appeal.
   One Nous, several exile sanctions of it in one Grid; each may be executed, appealed, and the
   appeal overturned or upheld, in any order, with overturns of different sanctions racing.
   An overturn is one transaction: it marks the appeal overturned, reads the Nous's other standing
   exiles under FOR UPDATE (rows locked: modelled as one atomic step) and deletes the register row
   only if none stands.
   P-COURT-07: the Nous is on the register exactly while one of its exiles stands (executed and not
   overturned). *)
EXTENDS Naturals, FiniteSets

CONSTANTS Exiles

VARIABLES executed, overturned, appealed, registered

vars == <<executed, overturned, appealed, registered>>

TypeOK == executed \subseteq Exiles /\ overturned \subseteq Exiles /\ appealed \subseteq Exiles /\ registered \in BOOLEAN

Init == executed = {} /\ overturned = {} /\ appealed = {} /\ registered = FALSE

Standing == executed \ overturned

\* recordSanction: the exile is executed and written to the register (idempotent per Nous and Grid).
Execute(e) == e \notin executed /\ executed' = executed \cup {e} /\ registered' = TRUE
    /\ UNCHANGED <<overturned, appealed>>

\* fileAppeal: only the sanctioned Nous, once per sanction, of an executed one.
Appeal(e) == e \in executed /\ e \notin appealed /\ appealed' = appealed \cup {e}
    /\ UNCHANGED <<executed, overturned, registered>>

\* decide (overturned): mark overturned; lift the row unless another exile stands (one transaction).
Overturn(e) == e \in appealed /\ e \notin overturned
    /\ overturned' = overturned \cup {e}
    /\ registered' = (registered /\ (Standing \ {e}) # {})
    /\ UNCHANGED <<executed, appealed>>

Next == \E e \in Exiles : Execute(e) \/ Appeal(e) \/ Overturn(e)

Spec == Init /\ [][Next]_vars

\* P-COURT-07
RegisterMatchesStanding == registered = (Standing # {})
=============================================================================
