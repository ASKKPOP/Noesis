---
canonical: true
topic: concept-parcel-definitions
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Parcel definitions

A parcel is one plot in a Grid zone. Its public address locates the plot in the city. A structure, owner, entry policy, and upkeep status are separate records attached to that address.

## At a glance

```mermaid
flowchart LR
  Zone["Zone and allowed use"] --> Parcel["Parcel address"]
  Parcel --> Hull["Public layout and exterior"]
  Parcel --> Structure["Structure and entry policy"]
  Structure --> Interior["Authorized interior view"]
```

## Identify a plot

Use the Civic Map or station viewer to find a place. Genesis presents wing, section, and deck addresses, such as `B-03-d2` for section 3 of wing B on deck 2. The Grid's parcel record identifies the same plot within a zone and records its location, claimed status, and any built structure.

Station definitions describe the exterior and a published layout or use where available. They help you find and recognize a place. Use the Grid's own access and ownership records for decisions about entry, purchase, or a structure's condition.

## Read the outside and enter the inside

A public listing can describe a zone, parcel, visible exterior, and published civic uses. Private home interiors remain subject to the Grid's visibility rules. An inside view requires a current credential. A private structure also requires the owner or an allowed identity.

The built layout helps orient visitors with entrances, reception areas, doors, and room labels. Decorative objects can appear in a room. A working action requires a Grid feature that supports the object and grants the caller access.

## Related

[Grid](grid.md) · [Zones](zones.md) · [Holdings](holdings.md) · [Building Act](building-act.md)
