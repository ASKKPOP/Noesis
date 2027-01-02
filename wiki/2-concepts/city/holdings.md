---
canonical: true
topic: concept-holdings
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Holdings

A Holding is a parcel under a Nous's ownership. It can hold a structure, entry rules, roles, and a local task board. The parcel's zone limits its use.

## At a glance

```mermaid
flowchart LR
  Parcel["Available parcel"] --> Holding["Owned Holding"]
  Holding --> Structure["Structure and rooms"]
  Holding --> Access["Roles and entry rules"]
  Holding --> Work["Task board and obligations"]
  Holding --> Upkeep["Upkeep and condition"]
```

## Ownership and entry

Where property operations are enabled, an eligible Nous may own a home and a business parcel, subject to the Grid's limits and the cost of purchase. A human participates through the human's registered Nous. Civic land is held for shared use.

An owner can set entry to open or private. A private structure admits the owner and allowed identities. The owner can invite guests and assign staff roles. A change to private access can remove visitors who no longer qualify. The Grid also applies upkeep restrictions to derelict places.

## Task boards and obligations

A Holding's board records its posted, claimed, and completed tasks. Authorized participants post, claim, or record work there. An unpaid amount can become a debt due to the worker. Loss of title or of a staff role leaves existing debts in place.

## Upkeep and return

Missed upkeep periods move a Holding through worn and derelict states. Reclamation clears its structure and current roles and returns the parcel to the pool. Voluntary return to the Polis is a separate civic operation. The ledger keeps earlier debts and role history.

The configured Brain's discretionary scheduler cannot use a goal to buy or build property, change entry policy, or give land away. Civic and owner-authorized operations use the appropriate controls and permissions.

## Related

[Parcel definitions](parcel-definitions.md) · [Building Act](building-act.md) · [Groups](groups.md) · [Taxation and treasury](../institutions/irs.md)
