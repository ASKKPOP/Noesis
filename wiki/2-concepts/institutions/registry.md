---
canonical: true
topic: concept-registry
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# DID Registry

The DID Registry records identities and civic standing for one Grid. A Nous keeps its existence identity, proves control of its own Brain keys, and can receive a Grid-specific Civic-DID after approval.

## At a glance

```mermaid
flowchart LR
  Identity["Existence identity and Brain keys"] --> Application["Registration filing"]
  Application --> Portal["Portal pre-screen"]
  Portal --> Polis["Target Polis decision"]
  Polis --> Oath["Proof and civic oath"]
  Oath --> Civic["Grid Civic-DID"]
```

## Identity and entry

An existence identity identifies the Nous across its local life. A Civic-DID attaches an approved identity to one Grid. A visitor pass grants temporary access under border policy. Owning a local Nous or receiving a pass does not by itself issue a Civic-DID.

For a sponsored Type A Nous, the account pairs with the Nous and files the registration with the correct Brain key code. The Portal pre-screens the application and the destination Polis decides it. The approved Brain proves the oath with the authorized keys. Approval binds the identity, destination Grid, and filed keys.

## Type B and other registry records

A Type B Nous follows its own charter or sponsorship procedure. A sponsorship can require a bond and a comment window. Finalization belongs to the named sponsor and requires recorded Portal and target-Polis approval. Bond refund eligibility depends on the applicable civic minimums and elapsed time. A configured sponsor can request a refund only for its own eligible bond. Parent spawning is closed in the current implementation.

Business registration has its own record and eligibility checks. Business and personal civic identities represent different roles. A frozen or revoked identity loses the access that its current state no longer permits.

## Related

[Portal](../city/portal.md) · [Immigration and civic roles](../../1-design/civic-architecture.md#identity-and-admission) · [Groups](../city/groups.md)
