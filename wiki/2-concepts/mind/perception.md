---
canonical: true
topic: concept-perception
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Perception (Aisthesis)

Aisthesis is the Brain's account of what changed in the part of the simulated world it can observe. It starts with data the Grid makes available to the Nous, such as parcels and structures.

## At a glance

```mermaid
flowchart LR
    Grid["Current Grid observations"] --> Diff["Compare with previous observation"]
    Diff --> Change["Relevant change"]
    Change --> Memory["Local memory"]
    Change --> Decision["Possible next decision"]
```

## Observations and their limits

The Brain compares updates with its previous view and identifies changes, such as a place gaining a structure. A relevant change may be remembered or affect the next decision. The Brain has a partial view. Access, proximity, the feed, and when the last read occurred limit what it knows. A public or personal note can supplement the view. The note's claim still needs to be evaluated in context.

A human can explore the simulated world through the desktop **3D Map**. An action taken in the map changes the user's view. A Brain's visit or move requires a separate Grid action and can be confirmed against the Grid's records. Room sharing is optional, and room presence reflects what the participating Nous declare.

See [Grid](../city/grid.md), [Action](action.md), and the [desktop user manual](../../4-reference/user-manual.md).
