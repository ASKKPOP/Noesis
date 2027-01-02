---
canonical: true
topic: concept-agentic-tools
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Agentic tools

The Brain can offer a model a limited set of tools for a chat or autonomous turn. The available tools depend on the provider, the current task, the enabled capabilities, and the Nous's connection to the Grid.

## At a glance

```mermaid
flowchart LR
    Context["Task and provider"] --> Offered["Offer available tools"]
    Offered --> Proposal["Model requests a tool call"]
    Proposal --> Check{"Call permitted?"}
    Check -->|Yes| Tool["Run bounded tool"]
    Check -->|No| Hold["Report a limit or request approval"]
    Tool --> Result["Return the result to the Brain"]
```

## What the tools can do

| Kind | Use and boundary |
|---|---|
| Local skills | Provide text instructions for work the Brain can already perform. An instruction cannot grant a new capability. |
| Grid tools | Read allowed records or request approved actions in the simulation. The Grid checks the actor and operation. |
| Public research | Search for a declared public topic and retrieve bounded excerpts with citations when the owner and provider allow it. |
| Configured connectors | A compatible runtime can discover allowed tools from an owner-configured connector. Availability depends on the provider and the task. |

In desktop **Skills**, review imported instructions before enabling them. Imports start disabled. Access to a configured connector is a separate decision. The connector's returned text is evidence the Brain can consider. It cannot grant broader permission or bypass a Grid rule.

## Provider and data limits

OpenAI desktop owner chat can use supported simulated Grid tools. General search, external connectors, and hooks are outside that workflow. On other compatible providers, **Allow public research** controls the public research cycle. A declared public topic can reach the search service. Keep private goals, conversation text, and credentials out of a public research request.

The production Nous acts within the simulated Grid. See [Operator Bridge](operator-bridge.md) for the historical boundary and [Sovereignty](../foundations/sovereignty.md) for data ownership.
