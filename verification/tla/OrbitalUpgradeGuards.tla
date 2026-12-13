------------------------ MODULE OrbitalUpgradeGuards ------------------------
(* OrbitalObjectStore one-time contract consumption and fail-closed skill gate.
   grid/src/economy/orbital-object-store.ts
   grid/src/db/schema.ts (migration v113: orbital_object_upgrades)

   P-ORBITAL-01: Each settled procurement contract is consumed at most once
     across createFromContract and upgradeFromContract; total creations plus
     upgrades never exceed settled contracts, and every active object's level
     equals 1 + the number of distinct settled contracts consumed to upgrade it.
   P-ORBITAL-02: upgradeFromContract fails closed — no upgrade succeeds when
     the audit chain is unavailable or the contract winner does not hold the
     required skill. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Contracts, Objects, MaxSteps

VARIABLES
    settled,
    createdBy,
    upgradedBy,
    objLevel,
    usedCount,
    unsafeUpgradeCount,
    step

vars == <<settled, createdBy, upgradedBy, objLevel, usedCount, unsafeUpgradeCount, step>>

None == "none"

Init ==
    /\ settled = {}
    /\ createdBy = [c \in Contracts |-> None]
    /\ upgradedBy = [c \in Contracts |-> None]
    /\ objLevel = [o \in Objects |-> 0]
    /\ usedCount = [c \in Contracts |-> 0]
    /\ unsafeUpgradeCount = 0
    /\ step = 0

Busy == step < MaxSteps

SettleContract(c) ==
    /\ Busy
    /\ c \notin settled
    /\ settled' = settled \cup {c}
    /\ step' = step + 1
    /\ UNCHANGED <<createdBy, upgradedBy, objLevel, usedCount, unsafeUpgradeCount>>

CreateFromContract(c, o) ==
    /\ Busy
    /\ c \in settled
    /\ objLevel[o] = 0
    /\ createdBy[c] = None
    /\ upgradedBy[c] = None
    /\ createdBy' = [createdBy EXCEPT ![c] = o]
    /\ objLevel' = [objLevel EXCEPT ![o] = 1]
    /\ usedCount' = [usedCount EXCEPT ![c] = @ + 1]
    /\ step' = step + 1
    /\ UNCHANGED <<settled, upgradedBy, unsafeUpgradeCount>>

UpgradeFromContract(c, o, auditAvailable, skillHeld) ==
    /\ Busy
    /\ c \in settled
    /\ objLevel[o] >= 1
    /\ auditAvailable = TRUE
    /\ skillHeld = TRUE
    /\ createdBy[c] = None
    /\ upgradedBy[c] = None
    /\ upgradedBy' = [upgradedBy EXCEPT ![c] = o]
    /\ objLevel' = [objLevel EXCEPT ![o] = @ + 1]
    /\ usedCount' = [usedCount EXCEPT ![c] = @ + 1]
    /\ unsafeUpgradeCount' =
        IF (~auditAvailable \/ ~skillHeld) THEN unsafeUpgradeCount + 1 ELSE unsafeUpgradeCount
    /\ step' = step + 1
    /\ UNCHANGED <<settled, createdBy>>

\* Rejected call (unsettled contract, missing object, already-used contract, missing audit or skill)
\* rolls back and leaves store state unchanged.
RejectAttempt ==
    /\ Busy
    /\ step' = step + 1
    /\ UNCHANGED <<settled, createdBy, upgradedBy, objLevel, usedCount, unsafeUpgradeCount>>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ (\E c \in Contracts : SettleContract(c))
    \/ (\E c \in Contracts, o \in Objects : CreateFromContract(c, o))
    \/ (\E c \in Contracts, o \in Objects, a \in BOOLEAN, sk \in BOOLEAN :
            UpgradeFromContract(c, o, a, sk))
    \/ RejectAttempt
    \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ settled \subseteq Contracts
    /\ createdBy \in [Contracts -> {None} \cup Objects]
    /\ upgradedBy \in [Contracts -> {None} \cup Objects]
    /\ objLevel \in [Objects -> 0..(MaxSteps + 1)]
    /\ usedCount \in [Contracts -> 0..MaxSteps]
    /\ unsafeUpgradeCount \in 0..MaxSteps
    /\ step \in 0..MaxSteps

\* P-ORBITAL-01: Every contract is consumed at most once across create & upgrade, and only if settled.
ContractConsumedAtMostOnce ==
    \A c \in Contracts :
        /\ usedCount[c] <= 1
        /\ ~(createdBy[c] # None /\ upgradedBy[c] # None)
        /\ (usedCount[c] > 0 => c \in settled)

\* P-ORBITAL-01: Total creations + upgrades never exceed the number of settled contracts.
UpgradeCountBounded ==
    Cardinality({c \in Contracts : createdBy[c] # None})
    + Cardinality({c \in Contracts : upgradedBy[c] # None})
    <= Cardinality(settled)

\* P-ORBITAL-01: Every active object's level equals 1 + distinct contracts consumed to upgrade it.
LevelMatchesDistinctUpgrades ==
    \A o \in Objects :
        objLevel[o] = 0 \/ objLevel[o] = 1 + Cardinality({c \in Contracts : upgradedBy[c] = o})

\* P-ORBITAL-02: No upgrade ever commits without audit availability and held skill.
FailClosedSkillGate ==
    unsafeUpgradeCount = 0

=============================================================================
