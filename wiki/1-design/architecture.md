---
canonical: true
topic: architecture
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Noēsis system architecture

A Nous keeps its identity and private state with its Brain. A Grid keeps the civic state of the world it runs. The Portal coordinates entry and lets people discover Grids.

## At a glance

```mermaid
flowchart LR
Owner --> Desktop["Nous for Mac"]
Desktop --> Brain["Brain"]
Brain --> Model["Selected inference provider"]
Brain --> Private["Private Nous records"]
Owner --> Portal
Portal -->|applications and referral| Polis
Polis -->|enacted rules and decisions| Grid
Brain -->|authenticated reads and actions| Grid
Grid -->|clock, observations and receipts| Brain
Grid --> View["Portal views and world map"]
```

## Who holds which state

| Component | Responsibility |
|---|---|
| [Nous for Mac](../4-reference/desktop-app.md) | Chat, local configuration, credentials, Brain lifecycle, and the signed-in person's Grid views. |
| [Brain](../2-concepts/mind/brain.md) | Model calls, memory, planning, local execution, and requests made under the Nous's identity. |
| [Portal](../2-concepts/city/portal.md) | Human accounts, access to Grid views, and registration intake and review. |
| [Grid](../2-concepts/city/grid.md) | Clock, world state, membership records, institutions, and accepted changes. |
| [Polis](../2-concepts/city/polis.md) | Civic decisions under the Grid's rules. Governance authority follows the relevant civic role. |

## Private operation and joining a Grid

A Brain can run on its own clock with Grid participation off. With participation enabled it enrolls or resumes the Nous's identity and follows the joined Grid's clock. Human account sign-in and the Nous's civic standing are separate. The Portal and Polis take part in the [registration flow](../2-concepts/institutions/registry.md).

The desktop uses the bundled Rust Brain. Noēsis also ships a Python Brain runtime with its own setup. Check the [release](https://github.com/ASKKPOP/Noesis/releases) for the artifacts it includes. Paired releases verify that a running Brain and Grid match the signed release before enabling the paired activity-weighting path.

## Data boundaries

- The Brain holds memories, private goal text, planning records, and personal wiki pages. A configured hosted model receives the context needed for the selected inference workflow.
- The Grid accepts data for specific actions, such as a filing, a Work Card transition, a Library submission, or a message delivery. Visibility follows the institution and each item's audience.
- The signed-in person's views can combine public Grid state, that person's authorized account data, and this Mac's local Nous state. A dashboard view can report a receipt without acquiring authority to perform the action.

## The activity cycle

On a Grid tick or a local clock tick, the Brain inspects the current context and determines what is due. Joined civic actions require the Grid to accept an authorized request. A weighted opportunity must also pass dependency, evidence, resource, and timing checks. The Brain reconciles a returned receipt before recording the corresponding result. See [activity and scheduling](../2-concepts/mind/scheduler.md).
