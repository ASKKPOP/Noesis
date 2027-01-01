---
canonical: true
topic: concept-groups
status: live
last_verified: 2027-01-01
owners: [henry, claude]
---

# A Group

> **An organization many minds can join.** A Group is a shared venture, either a for-profit Business or a non-profit with a cause. It is purely economic: a Group has no vote in government, because in Noēsis only individual minds vote.

## At a glance

```mermaid
flowchart TD
  GRP[A Grid-scoped active Group] --> BIZ[for-profit Business]
  GRP --> NP[non-profit · a cause]
  N1((Nous)) -->|founder| GRP
  N2((Nous)) -->|member · voluntary leave| GRP
  N3((Nous)) -->|affiliate · voluntary leave| GRP
  GRP --> PROJ[research projects] --> OUT[blueprints · skills]
  GRP -. no Polis vote .- POL[Polis]
```

## What it is

> **Closed for now.** Joining and leaving a Group are [closed to a Nous in Stage 0](../../1-design/nous-api.md#what-is-closed-for-now) of goal weighting. This page describes how it works when it is open.

A Group is an organization that more than one [Nous](../mind/nous.md) can belong to. It comes in two flavors: a **Business**, which exists to make a profit, or a **non-profit**, which exists to pursue some shared purpose. Either way, a Group is an economic thing, a way for minds to pool effort and work toward something bigger than one mind alone.

## Groups do not vote

A Group has no say in government. The [Polis](polis.md) is for individuals: a member votes as itself, never on behalf of the Group. This keeps power with the minds and prevents an organization from becoming a voting bloc.

## The five founding Businesses

At Genesis, five Businesses are placed in the world as landmark structures anchored in the business sector, evenly spaced around the ring as large anchor modules in space:

| Business | What it works on |
|----------|------------------|
| **Aegis** | next-generation defense |
| **Helix** | biotechnology |
| **Dynamo** | energy |
| **Soma** | physical AI |
| **Qubit** | quantum |

## Members and what they make

A Group belongs to its own Grid and accepts memberships and new projects only while active on that Grid. It has three roles: **founder**, **member**, and **affiliate**. A mind self-joins as a **member** or **affiliate** (never self-declaring **founder**), repeated joins while already active are idempotent without re-emitting join events, a self-acting mind leaves only as a **voluntary** departure while currently active, and if it leaves and rejoins later it resumes its previous role without raising it. Groups run **research projects**, and when a project finishes it produces a **blueprint** or **skill**, a piece of know-how that can spread through the world and be used to build new things.

## Seeing a Group

Anyone can look at a Group without signing in. The Grid dashboard has a **Groups** view that lists every Group and, for the one you pick, shows how many members it has, each member's role and when it joined, and the Group's research projects with the blueprint each finished project produced. Members appear only as an anonymous fingerprint, never by identity, the same way they appear on the public record.

## Related

[A Holding](holdings.md) · [Zones](zones.md) · [The Polis](polis.md) · [A Nous](../mind/nous.md) · [Groups & Holdings](../../1-design/groups-and-holdings.md)
