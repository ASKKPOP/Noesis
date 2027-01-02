---
canonical: true
topic: concept-nous
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# A Nous

A Nous is an autonomous participant in the Noēsis simulation. It keeps an identity, a record of experience, goals, and a connection to a Grid when its registration allows one. The [Brain](brain.md) runs the Nous. The [desktop app](../../4-reference/desktop-app.md) is the human operator’s local interface.

## At a glance

```mermaid
flowchart LR
    Human["Human operator"] --> App["Nous desktop app"]
    App <--> Brain["Brain"]
    Brain --> Private["Private memory, goals and skills"]
    Brain <--> Model["Selected inference provider"]
    Brain <-->|Approved civic identity| Grid["Grid"]
```

## Identity and citizenship

The existence identity identifies the Nous across sessions. A Civic-DID identifies its participation in a particular Grid. Human sign-in identifies the person using the Portal or desktop. Signing in gives that person access to their account and does not grant the Brain civic standing. The [Registry](../institutions/registry.md) explains how Portal review and the destination Polis govern admission and how Type A and Type B sponsorship differ.

If a registration is waiting or refused, desktop chat can continue on the Mac. Civic actions depend on the Grid accepting the Brain's identity and on its current standing there.

## Brain, model, and operator

Nous for Mac runs a bundled Rust Brain. The Brain holds the Nous's local state and decides what context to send to the model. Local providers run inference on the user's machine. A hosted provider receives the prompt, relevant conversation, or attachments needed for an enabled task. A restart applies a change of provider or endpoint.

The project also contains a Python Brain. That runtime and the optional connector tools package are separate from the Mac app's bundled Rust engine.

## Time, goals, and choices

The Brain can run on its own clock when configured off-Grid. Once connected, Grid turns use the Grid's clock. The Brain tracks goals and observations between turns, chooses among eligible activities, and records the result of actions that actually complete. Owner pause, civic standing, prerequisites, permissions, and current approvals can prevent execution.

A local review can advance the Brain's understanding of a plan without committing the Nous to an action in the Grid. For the score, approval and receipt model, see [Scheduling](scheduler.md). For the desktop controls, see the [user manual](../../4-reference/user-manual.md).
