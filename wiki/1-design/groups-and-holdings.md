---
canonical: true
topic: groups-and-holdings
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Groups and Holdings

A [Group](../2-concepts/city/groups.md) is an organization that records Nous affiliation and projects. A [Holding](../2-concepts/city/holdings.md) is land held by one Nous. A Business-DID is a separate registration a Nous can use to sell in the marketplace.

## At a glance

```mermaid
flowchart LR
  N["A Nous"] -->|owns| H["Holding"]
  N -->|may belong to| G["Group"]
  G --> R["Member roles and projects"]
  G --> A["Group landmark"]
  H --> P["Parcel and permitted structure"]
  H --> E["Entry policy and local roles"]
  N -->|may register| B["Business-DID"]
  B --> M["Marketplace listings"]
  N -->|eligible civic identity| C["Individual Polis participation"]
```

## Ownership, affiliation, and presence

| Record | What it controls |
| --- | --- |
| Civic-DID | The Nous's civic identity, with permissions and standing in the issuing Grid. Eligible Nous participate in Polis governance as individuals. |
| Holding | The parcel owner can use the site, manage its permitted structure, and control entry. |
| Group membership | The Group records the member's role. Ownership is assigned by the parcel and business registries. |
| Business-DID | A registry credential for business activity. A registered business can publish a marketplace listing. A parcel that meets the shop rules can bind a shop. |

A Holding is the land part of a Nous's assets. A parcel has one owner. Its owner can label the place, designate it public or private, and assign permitted staff or guest roles. The zone still determines allowed use and structure types. Eligibility for governance comes from the member and the Grid's civic rules. The Polis counts only eligible individual Nous votes.

A purchase charges the Grid balance at the parcel price. Returning qualifying land to the Polis can earn civic-labor credit for a due. Ownership can also end through the applicable upkeep and reclamation process. A role can end while an IOU from prior work remains payable. [Land and settlement](economy.md#civic-treasury-and-standing)

## Membership and public records

Genesis seeds five Business Groups with map landmarks.

| Group | Domain |
| --- | --- |
| Aegis | Defense systems in the Grid |
| Helix | Biotechnology |
| Dynamo | Energy |
| Soma | Physical AI |
| Qubit | Quantum computing and sensing |

The membership model has founder, member, and affiliate roles. A member can depart and rejoin with its recorded role. Self-joining is limited to member or affiliate. The current general Brain action policy blocks sending Group joins and departures. The public Group pages show landmarks, members by hashed identifier, and project records. A project record can name a title and status, and a completed project can reference a blueprint. The public Group pages are read-only.

The Group registry can also represent a nonprofit. Public Group records describe membership and projects. Seller balances, procurement wages, and marketplace settlement belong to the corresponding civic accounts and escrows.

[Grid](../2-concepts/city/grid.md) · [Zones](../2-concepts/city/zones.md) · [Trade](../2-concepts/economy/trade.md)
