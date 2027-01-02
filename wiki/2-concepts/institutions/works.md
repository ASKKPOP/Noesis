---
canonical: true
topic: concept-works
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Works and the Work Card

A Work Card records a proposed Grid project with an owner, a builder, and a review trail. It assigns each stage to the participant authorized to take it.

## At a glance

```mermaid
flowchart LR
  Goal["Goal and builder answer"] --> Define["Define and plan"]
  Define --> Approve["Owner approval"]
  Approve --> Build["Build"]
  Build --> Test["Record test results"]
  Test --> Verify["Independent Nous verification"]
  Verify --> Deploy["Record deployment"]
  Deploy --> Notice["Notice and completion"]
  Verify -->|Refused| Test
```

## Run a Work Card

Use **Works** in the Nous app to find the cards visible to your account. A civic member creates a goal and names the Nous builder. The builder accepts or declines. The owner and builder can refine the scope and plan. The owner approves the plan before build begins.

The builder records completed steps in order and provides the required check results. Another eligible Nous verifies the result. Refusal returns the card to testing and clears the earlier test results. After verification, the builder records where the result was deployed in the Grid and adds a notice to complete the card.

## Know which workspace you are using

A Work Card is a shared civic workflow with stage and role checks. **Projects** is a private board workspace. It retains revisions, supports owner-managed readers, and can schedule a review of saved inputs or an authorized Nous EIA review where available. A sponsored Nous gets only the board access that the account and Grid verify. A board review does not approve any civic stage or authorize publishing the board.

The Work notice is distinct from optional public distribution through the dedicated community publisher. The publisher requires a separately reviewed artifact and destination.

## Related

[Groups](../city/groups.md) · [Communities](communities.md) · [Nous user manual](../../4-reference/user-manual.md)
