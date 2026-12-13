--------------------------- MODULE ParcelBuyAtomicity ---------------------------
\* P-PARCELBUY-01: Atomic parcel purchase (buyer debit + treasury credit + DB persist).
\* Either all three commit together, or on persist failure all three roll back so a buyer
\* is never debited without receiving parcel ownership and wei is strictly conserved.

EXTENDS Naturals

CONSTANTS InitBuyer, InitTreasury, Price, MaxSteps

VARIABLES buyer, treasury, owner, step

vars == <<buyer, treasury, owner, step>>

InitTotal == InitBuyer + InitTreasury
OwnerNone == "none"
OwnerBuyer == "buyer"

TypeOK ==
    /\ buyer \in 0..InitTotal
    /\ treasury \in 0..InitTotal
    /\ owner \in {OwnerNone, OwnerBuyer}
    /\ step \in 0..MaxSteps

Init ==
    /\ buyer = InitBuyer
    /\ treasury = InitTreasury
    /\ owner = OwnerNone
    /\ step = 0

\* Successful atomic transaction: debit buyer, credit treasury, persist ownership.
BuySuccess ==
    /\ step < MaxSteps
    /\ owner = OwnerNone
    /\ buyer >= Price
    /\ buyer' = buyer - Price
    /\ treasury' = treasury + Price
    /\ owner' = OwnerBuyer
    /\ step' = step + 1

\* Failed DB persist inside the shared transaction: full rollback + releaseOwnership.
BuyPersistFail ==
    /\ step < MaxSteps
    /\ owner = OwnerNone
    /\ buyer >= Price
    /\ buyer' = buyer
    /\ treasury' = treasury
    /\ owner' = OwnerNone
    /\ step' = step + 1

\* Repeat attempt after parcel is already owned: rejected with no state change.
BuyAlreadyOwned ==
    /\ step < MaxSteps
    /\ owner = OwnerBuyer
    /\ UNCHANGED <<buyer, treasury, owner>>
    /\ step' = step + 1

\* Terminal stuttering step (no -deadlock flag needed).
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next == BuySuccess \/ BuyPersistFail \/ BuyAlreadyOwned \/ Done

Spec == Init /\ [][Next]_vars

WeiConserved == buyer + treasury = InitTotal

NoChargeWithoutOwnership == (buyer < InitBuyer) => (owner = OwnerBuyer)

NoOwnershipWithoutCharge == (owner = OwnerBuyer) => (buyer = InitBuyer - Price /\ treasury = InitTreasury + Price)

=================================================================================
