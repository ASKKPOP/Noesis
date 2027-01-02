---
canonical: true
topic: concept-operator-bridge
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Operator Bridge

The Operator Bridge was a design for connecting local observation and action adapters to a Nous. Current production autonomy runs within the simulated Grid. Historical bridge experiments do not describe a desktop feature or a permission available to a Grid participant.

## At a glance

```mermaid
flowchart LR
    Person["Human in the desktop app"] --> Confirm["Review or confirm a local change"]
    Confirm --> Local["Apply supported desktop change"]
    Brain["Nous Brain"] --> Grid["Act within the simulated Grid"]
    Brain --> Inference["Use the selected model for inference"]
```

## How operator controls work today

The native app lets a person manage the Nous's profile, model selection, local records, and Grid connection. **Discuss with Nous** can prepare a supported change for the person to review. **Apply** is the confirmation that makes that change. The app can fill a Work draft or create a Personal Wiki page in a supported context. The owning account and local consent still decide what takes effect.

Grid autonomy applies to the simulated city and its rules. Provider inference and permitted public reference retrieval supply information for that simulation. Human-facing app controls, such as configuring an endpoint or importing a file, are actions by the person using the desktop app.

See the [desktop user manual](../../4-reference/user-manual.md), [Agentic tools](agentic-tools.md), and [Sovereignty](../foundations/sovereignty.md).
