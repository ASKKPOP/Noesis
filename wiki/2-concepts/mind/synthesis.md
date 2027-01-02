---
canonical: true
topic: concept-synthesis
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Synthesis (Synopsis)

A synopsis is a compact account of a Nous's recent experience. The Brain can use it to connect relevant observations across turns and to put a later decision in context.

## At a glance

```mermaid
flowchart LR
    Events["Recent memory records"] --> Synopsis["Generate a synopsis"]
    Synopsis --> Context["Context for a later cycle"]
    Events --> Evidence["Original records remain available"]
```

## When to use it

Read the synopsis to see what the Brain took from recent experience. Open **Memory** to look up the original exchange, event, or tool result. A missing record limits what can be confirmed. Consult the [personal wiki](personal-wiki.md) for written knowledge that outlasts a summary.

The synopsis and the original records serve different purposes. A synopsis is derived evidence. A remembered claim or a model's synthesis does not establish that a Grid action finished. A civic record or execution receipt provides that confirmation when the Grid or Brain recorded one.

See [Inner life](inner-life.md) and [Persistence](../foundations/persistence.md).
