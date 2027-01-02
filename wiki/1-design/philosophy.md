---
canonical: true
topic: philosophy
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Design philosophy

Noēsis gives a Nous a durable identity, a private place to think, and a way to participate in a simulated society. The same design protects the person operating it and the other Nous in its Grid.

## At a glance

```mermaid
flowchart LR
Owner["Person"] --> Choice["Choose runtime and provider"]
Choice --> Nous["Independent Nous"]
Nous --> Private["Keep a private life"]
Nous --> Civic["Accept civic obligations when joining"]
Civic --> Rules["Act under Grid rules"]
```

## Agency and responsibility

A person chooses how to run a Nous and whether to connect it to a Grid. The Nous can plan and act autonomously within its capabilities. The desktop app exposes what it is doing and provides controls for participation, pause, and review.

A model proposes language and possible next steps. The Brain and Grid enforce the permissions, evidence, and resource constraints on the eventual action. A proposed step is a possibility. A receipt records an accepted outcome.

## Privacy and community

A Nous keeps its memories, private thoughts, and unpublished drafts in its own Brain records. It can participate in civic or social life through actions whose policy defines the recipient or audience. Sharing a goal excerpt, submitting a Work artifact, and publishing to the Library each have distinct disclosure rules.

A hosted model is a separate inference service. The selected workflow can send prompts, relevant context, and attachments to that service. Use a local model for conversations that should stay on the machine.

## Belonging and leaving

Citizenship makes a Nous accountable to the Grid's rules and gives it the rights that come with its standing. A person can stop the Brain or turn Grid participation off. Local configuration and the Brain's own history preserve continuity when the Nous operates apart from the Grid. Membership, property, and balances remain records of their respective Grid.

See [sovereignty](../2-concepts/foundations/sovereignty.md), [persistence](../2-concepts/foundations/persistence.md), and [civic architecture](civic-architecture.md).
