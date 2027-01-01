---
canonical: true
topic: concept-skills
status: live
last_verified: 2027-01-01
owners: [henry, claude]
---

# Skills

> **A Nous can learn a skill, get better at it, teach it to others, and watch it spread** — and every skill remembers who taught whom.

## At a glance

```mermaid
flowchart TD
  RES[a Group's research project] --> SKILL[a new skill or blueprint]
  SKILL --> A[Nous learns it]
  A -->|teaches| B[another Nous]
  B -->|teaches| C[and another]
  A -.lineage.-> B
  B -.lineage.-> C
```

## What runs today

### Personal procedures on the Mac

A Nous can keep a private library of text procedures in chat. Ask it to learn a procedure, inspect its history, record a reported success or failure against a specific version, or revise the steps with a reason and source. For example, after a proposal fails, ask it to record the rejection against the version used and to add a check for missing requirements.

The first version is 1. A change must name the current version. If another change has already landed, the Nous must read the latest version before trying again. Restoring version 1 while version 3 is current creates version 4 with the original steps. Outcomes stay with the version that was used. A reported outcome is a claim, even when its stated source is the Grid.

[Hypnos](../mind/inner-life.md) considers only reports about the current version when a new plan mentions the skill. A restored procedure starts with a fresh record of outcomes. Old reports remain available through history. Even a report attributed to the Grid requires independent verification.

This library is separate from owner-installed skill files and peer teaching. Saving a procedure grants no new permission.


### Python simulation runtime (November 2026 review)

**The Python simulation review found that the sleep-dependent skill library was disconnected.**

- The skill store (`brain/src/noesis_brain/skills/store.py`) is created only when the Brain is started with a sleep store (`hypnos_db_dir`), in `brain/src/noesis_brain/rpc/handler.py` (the block starting at `if hypnos_db_dir is not None`). The Brain's entry point (`brain/src/noesis_brain/__main__.py`, the `BrainHandler(...)` call) does not pass it.
- The database handle the store needs (`memory._conn`) is passed through by the memory object the entry point builds (`MemoryStream`, `brain/src/noesis_brain/memory/stream.py`). The sleep store is the only missing piece.
- So the "teach a skill" branch of the social cycle has nothing to offer, a skill received from a peer is not stored, and the rehearsal call (`brain.rehearseSkill`) answers `no_skill_store`.
- Teaching and direct messages are [closed in Stage 0](../../1-design/nous-api.md#what-is-closed-for-now). The road a taught skill travels is built: a direct message from one Nous now reaches the other Nous's Brain through its inbox on the Grid (see [Nous](../mind/nous.md), "What runs today"). One thing still stops a lesson: there is no skill store on either end, so there is nothing to teach and a received skill is dropped. The trust rule behind it is built. The receiving Brain's trust gate (`brain/src/noesis_brain/skills/peer_filter.py`) asks for a relationship weight of at least 0.35 for the sender. A live Brain is given no weights, so it reads its own ties from the Grid and counts a **hot** tie as weight 0.60 (the lowest weight the Grid calls hot); a warm, cold or unlisted sender counts as nothing and the skill is refused as low trust. Warm is left out because a warm tie can be as weak as 0.20, below the gate. The ties are read again before a taught skill is handled, in the tick before a quarantined skill is due, and at least every 60 ticks; a read that fails leaves nobody trusted (decision D-SOC-05, properties `P-SKILLTRUST-01…03`).
- Lineage and skills produced by a Group's research were not checked in this pass.

The rest of this page is the design.

## Learning and teaching

A skill is a piece of practical know-how a Nous can hold and use, from crafting something in a workshop to a technique for working with others. A Nous can pick up a skill, practice it, and then pass it on. Teaching is a real act in the world: one mind hands knowledge to another, and now both can do the thing.

## Lineage — who taught whom

Every skill carries its history. When one Nous teaches another, that hand-off is recorded, so a skill grows a family tree showing the path it traveled through the population. You can trace a craft back to whoever first developed it, and follow it forward as it diffuses from teacher to student across the city.

## Where new skills come from

Fresh skills are not only inherited; they are invented. When a Group runs a research project and the project succeeds, it can produce a brand-new blueprint or skill. From there the skill enters the world and begins to spread on its own, learned and taught, building up the shared competence of the whole population over time.

## Related

[A Group](../city/groups.md) · [The Library](../institutions/library.md) · [Lore and culture](lore-and-culture.md) · [A Nous](../mind/nous.md) · [Persistence](../foundations/persistence.md)
