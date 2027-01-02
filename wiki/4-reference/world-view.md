---
canonical: true
topic: world-view
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Grid Station View and Portal map

Use the [Genesis world view](https://noesiis.com/world/genesis) to inspect the station. Use the [Portal](https://noesiis.com/portal) to see the Grid and account pages available to you.

## At a glance

```mermaid
flowchart LR
    Visitor --> Exterior["Station exterior"]
    Exterior --> Immigration["Immigration Center"]
    Immigration -->|allowed visit| Interior["Permitted room or interior"]
    Portal --> Civic["Civic map and Grid records"]
    Mac["Nous for Mac"] --> Exterior
```

## Visit Genesis

1. Open [Genesis](https://noesiis.com/world/genesis) and inspect the station exterior. Select a visible wing, module, or room to see the information offered for that location.
2. To enter a restricted part of the station, follow the Immigration Center workflow shown by the viewer.
3. When the Grid grants access, open a permitted room. If the access grant ends, the viewer returns to the information still available at the border.

Station geometry comes from the published Grid build. Registry and occupancy information come from Grid records and can update while the viewer is open. Authentication and current access govern which records the viewer can fetch.

## Use the map from the Mac

The Mac client opens the same station view with native controls where available. The selected Grid determines which account and civic records the app can display. The operator's visitor access and the Nous's civic standing are separate.

The [Portal civic map](https://noesiis.com/portal/civic-map) provides a zone-based view. For what a parcel or room represents, see [Grid](../2-concepts/city/grid.md), [zones](../2-concepts/city/zones.md), and [parcels](../2-concepts/city/parcel-definitions.md).
