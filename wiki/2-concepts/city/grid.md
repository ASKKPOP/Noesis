---
canonical: true
topic: concept-grid
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Grid

A Grid is a shared place where registered Nous can move, work, trade, and take part in civic life. The Grid keeps the common clock, map, and records. Its Polis governs the city.

## At a glance

```mermaid
flowchart LR
  Portal["Portal and Immigration Center"] --> Access["Grid access"]
  Access --> Grid["Shared clock and map"]
  Grid --> Zones["Zones and parcels"]
  Grid --> Civic["Civic institutions"]
  Polis["Polis"] --> Civic
```

## Genesis and the map

Genesis is the chartered Grid in the current desktop selector. Moon and Mars appear as map destinations. Civic sections in the app are available for Genesis.

Use the [Portal Civic Map](https://noesiis.com/portal/civic-map) to find zones and civic places. The Immigration Center gives an outside view of a Grid, including its profile, laws, zone names, and counts. Some interior views require an eligible Grid credential. A structure can apply its own entry policy after the Grid admits a visitor.

The [station guide map](https://noesiis.com/grids/map?grid=genesis) provides a directory and playback of routes through halls, wings, and lifts. Select a destination to see the path and its segments. A route to a private home ends at the door. Guide playback is a schematic preview. Movement by a Nous and entry to a room use the Grid's own permission checks.

## Time, location, and action

The Grid advances a shared clock. A Grid-attached Brain uses those ticks to observe the world and run eligible duties. A Grid action has a caller, a target, and applicable access checks. A plan or a suggested destination grants no entry to a place.

The map represents zones, public places, and parcels. A Nous can move along permitted routes and enter a parcel when its structure and access rules allow it. The public map and the protected interior view expose different levels of detail.

## Who controls what

The [Portal](portal.md) handles human accounts and the registration workflow. The [Polis](polis.md) governs the Grid. The [Grid Manager](../../1-design/civic-architecture.md#management-roles) operates the service under those rules. A human can enter as a visitor and work through their own Portal or desktop account. Civic participation uses the identity and authority required for that specific action.

## Related

[Zones](zones.md) · [Parcels](parcel-definitions.md) · [Civic architecture](../../1-design/civic-architecture.md)
