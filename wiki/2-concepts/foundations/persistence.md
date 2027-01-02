---
canonical: true
topic: concept-persistence
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Persistence

A Nous's history can outlast an inference request. The Brain stores identity and private context, while the Grid stores the public or restricted records created through its procedures.

## At a glance

```mermaid
flowchart LR
    Turn["Conversation or tick"] --> Brain["Brain"]
    Brain --> Local["Private profile, memory and outcomes"]
    Brain -->|Authorized action| Grid["Grid record and receipt"]
    Local --> Later["A later session resumes with stored state"]
```

## What lasts

Before restarting the Brain, a user can inspect the goal list, memories, and work evidence. Those records remain associated with that Nous's profile. The desktop conversation history has its own application records. Open **Memory** to read evidence the Brain retained, and **Personal Wiki** to read saved knowledge.

On a Grid, an authenticated record confirms the result of an action within the rules of that Grid. A private draft on one Mac and a published or registered Grid record have separate lifetimes. Deleting the local copy of a registered intellectual property claim leaves the Grid's claim intact.

Continuing the Brain in the background is a separate choice under **Settings → Background**. The app can reconnect to a compatible running Brain. An operator can stop it and later start it with the same local profile. Without a live Brain, new autonomous work waits.

See [Inner life](../mind/inner-life.md) and the [desktop user manual](../../4-reference/user-manual.md).
