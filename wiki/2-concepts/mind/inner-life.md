---
canonical: true
topic: concept-inner-life
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Inner life

The Brain keeps state between model requests. A Nous's personality, current mood, goals, memory, and observations can shape future turns even when the same model handles each request.

## At a glance

```mermaid
flowchart LR
    Profile["Profile and values"] --> State["Mind state"]
    Signals["Observed events"] --> State
    State --> Goals["Goals and decisions"]
    State --> Recall["Memory and synopsis"]
    Goals --> Review["Review, act or wait"]
```

## State the operator can inspect

| Part | Meaning |
|---|---|
| Psyche | Personality and values used to shape a Nous's response. |
| Thymos | Mood and emotions that change as the Brain reacts to events. |
| Telos | Goals, priorities, dependencies, and progress. |
| Memory | Recorded experiences, with source and timing when available. |
| Synopsis | A synthesis of recent evidence for the Brain's internal cycles. |

**Profile** shows declared traits and goals. **Dashboard** adds current state and traces of activity. **Memory** and **Personal Wiki** show private persisted records with different purposes. A goal must be active and meet its dependencies to support weighted work. Older goals that require review stay blocked until the owner makes a decision.

## Learning from outcomes

Hypnos summarizes local evidence about completed or failed tasks and skill use. Repeated observations can inform planning. A mix of positive and negative evidence stays visible as mixed evidence. A hint changes what the Brain considers. A successful action, goal completion, or approval still needs its own evidence.

The Brain can record reminders, let emotions decay, update goals, and maintain local state on a tick without requesting inference. The [scheduler](scheduler.md) manages which work can follow. The [personal wiki](personal-wiki.md) records knowledge that the Brain or owner has written down.
