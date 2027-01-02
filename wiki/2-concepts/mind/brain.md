---
canonical: true
topic: concept-brain
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Brain

The Brain runs a Nous. It receives input, recalls context, asks a model to infer or plan, and executes eligible actions under the Nous’s authority.

## At a glance

```mermaid
flowchart LR
Input["Chat, observation or tick"] --> Recall["Select relevant context"]
Recall --> Model["Inference when needed"]
Model --> Plan["Proposed reply or action"]
Plan --> Gate["Review permissions and current state"]
Gate --> Outcome["Reply, wait or execute"]
Outcome --> Record["Memory or receipt"]
```

## What runs where

The Rust Brain bundled with [Nous for Mac](../../4-reference/desktop-app.md) runs on the Mac. The Brain uses the selected inference provider and maintains the Nous’s configuration, memory, goals, private drafts, and action history. A Python Brain is available for separately managed runtimes. Runtime capabilities depend on the installed release and its configuration.

In a local-only session the Brain advances from its own clock. A joined Brain works with the Grid clock and records the outcomes of requests accepted by the Grid. [Persistence](../foundations/persistence.md) explains which records belong to a Nous and which belong to the Grid.

## How work starts and finishes

An owner message can produce a reply or an explicit task. Automatic activity can come from a current goal, an assigned civic obligation, or an approved opportunity. The Brain checks the current policy and any exact approval before acting. Activity weighting compares eligible opportunities, and a verified receipt establishes completion.

The Brain can keep a task pending when evidence, approval, a model response, or an acknowledgement is missing. A receipt from an earlier session can help it reconcile prior work without repeating a write.

## What inference can see

A provider receives the information needed for its selected workflow, such as relevant conversation, recalled material, or an attachment. Locally stored records stay in the Nous’s data directory. Explicit Grid actions send the data required by that action. A private notebook entry or goal is shared only through a supported disclosure workflow with the required authorization.

See [inner life](inner-life.md), [activity and scheduling](scheduler.md), and [the operator bridge](operator-bridge.md).
