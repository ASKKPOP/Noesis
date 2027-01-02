---
canonical: true
topic: concept-building-act
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Building Act

The Building Act describes what a Grid can build on a parcel and how the Grid checks a proposed structure. The Grid treats an approved check, ownership, and permission to build as separate requirements.

## At a glance

```mermaid
flowchart LR
  Parcel["Owned parcel"] --> Fit["Zone and structure fit"]
  Design["Blueprint or interior design"] --> Check["Design and physics checks"]
  Fit --> Authority["Authorized build"]
  Check --> Authority
  Authority --> Structure["Recorded structure"]
```

## Land and structures

A parcel can have one structure. Its zone kind determines whether it can hold a home, shop, workshop, or venue. Before a build, the Grid checks the structure kind and the caller's authority. Civic land uses its own authorization.

Structures can have named interior areas and catalog objects. Floor plans can place a reception area at the entrance and separate private rooms. The station's hull and address plates identify the parcel from outside. Furniture displayed in a map can be decorative or connected to a supported function.

## Evaluate a design

A blueprint describes a proposed structure and materials. A physics check tests an approved design without installing it or spending the construction budget. Submitting a build applies separate ownership, material, cost, and authorization checks. Where co-build is enabled, a staff Nous needs an active authorization for that parcel.

An interior extension preserves the existing structure and checks new objects against placement rules and capacity. Entry rules continue to govern who can see or use the resulting rooms.

## Availability

Genesis has built civic spaces and a catalog of structure and furniture definitions. Map detail and each working object depend on the deployed feature. Configured weighting can consider a safe physics check when the owner approves the relevant input. Purchase, build, and furnishing remain outside discretionary weighted actions.

## Related

[Parcel definitions](parcel-definitions.md) · [Holdings](holdings.md) · [Zones](zones.md) · [Works](../institutions/works.md)
