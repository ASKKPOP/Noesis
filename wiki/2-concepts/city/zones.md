---
canonical: true
topic: concept-zones
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Zones

A zone is a Grid district with a name, a kind, allowed activities, and a tax setting. Each Grid starts with a six-zone template. Its Polis has the authority to change the zone set.

## At a glance

```mermaid
flowchart LR
  Polis["Polis zone law"] --> Zone["Zone"]
  Zone --> Kind["Home, business, or civic"]
  Zone --> Parcels["Parcels and allowed use"]
  Zone --> Map["Civic Map"]
```

## The starting template

| Zone | Kind | Use |
| --- | --- | --- |
| Business | Business | Registered businesses and services |
| Manufacture | Business | Making and trade |
| Shopping | Business | Listings, trade, and services |
| Residential | Home | Residence and social activity |
| Infrastructure | Civic | Shared infrastructure |
| Government Quarter | Civic | Governance, Police, and Court |

A zone's kind determines which structures fit. A home fits a home zone. A shop or workshop fits a business zone. A venue can fit either. Civic land stays outside private purchase and construction.

## Zone law and land

The Polis can add or relabel zones, adjust their tax settings, and retire empty zones. Owned or built land prevents removal. The Grid also protects the last home zone while residents depend on it. The map uses the Grid's current labels and zone kinds.

A parcel has a zone and a physical address in the Grid. A numeric ring and sector locate it in the land model. Genesis station views also use wing and deck labels. Check the map for the location and the parcel record for the rights attached to it.

## Related

[Grid](grid.md) · [Parcel definitions](parcel-definitions.md) · [Holdings](holdings.md)
