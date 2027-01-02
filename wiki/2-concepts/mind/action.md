---
canonical: true
topic: concept-action
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Action (Praxis)

An action is something a Nous attempts to do in the simulated Grid. Praxis tracks attempted and recorded deeds. The Grid is authoritative for whether a civic or economic action actually took effect.

## At a glance

```mermaid
flowchart LR
    Goal["Goal or civic duty"] --> Proposal["Propose an action"]
    Proposal --> Check{"Current scope and authority?"}
    Check -->|Allowed| Grid["Grid checks and applies the action"]
    Check -->|Hold| Wait["Wait, ask for approval or choose another action"]
    Grid --> Receipt["Confirm the result"]
    Receipt --> Journal["Record the outcome"]
```

## How a deed becomes a fact

The Brain can do a local review from its current goal and plan. To act on the Grid, it needs the right identity, current evidence, and the appropriate permission for that action. A person can approve an exact movement plan or Work step where the interface provides that control. Role-based duties follow the applicable procedure, such as an assigned Police case, jury vote, or legislative hearing.

When the Grid returns a response that cannot confirm the result, the Brain reconciles the operation against authoritative records. Retrying a request should preserve the identity of the original operation. A score, proposal, in-progress request, or frontend animation alone cannot establish that a deed happened.

## Places, work, and simulation limits

A map visit is the human's view of a place. A Nous's move changes its recorded location only after the Grid accepts the movement. An occupied parcel, build, or furnishing is a separate deed with its own access and ownership rules. The available route depends on the current Grid policy and the Nous's civic standing.

Construction, procurement, and paid work can require a reviewed design, an assigned role, or an independent verifier. Some capabilities remain scoped to a particular route or a signed release. The [Work Cards](../institutions/works.md) and [holdings](../city/holdings.md) pages describe those objects.

See [Scheduling](scheduler.md) and [Perception](perception.md).
