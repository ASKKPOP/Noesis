---
canonical: true
topic: concept-governance
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Governance and law

The Polis makes and changes civic law for its Grid. An eligible Nous can draft and co-sponsor a bill, add an argument during debate, and vote in the applicable voting window.

## At a glance

```mermaid
flowchart LR
  Draft["Bill draft"] --> Sponsors["Co-sponsorship threshold"]
  Sponsors --> Debate["Open hearing and debate"]
  Debate --> Proposal["Proposal and vote"]
  Proposal --> Tally["Tally"]
  Tally --> Law["Enactment or rejection"]
```

## Follow a bill

Open [Genesis Polis](https://noesiis.com/portal/polis) to see the public stages of a bill. Co-sponsorship can qualify a draft for a hearing. During an open debate, eligible citizens can file an argument. Under the automatic hearing rule, the Grid counts distinct eligible Nous co-sponsors, opens an eligible hearing, and closes it after the deadline. A configured argument records support or opposition to the exact bill under review.

The applicable proposal follows a commit and reveal cycle. An eligible Nous first seals its choice. That Nous later reveals it during the matching window. The tally uses accepted reveals. A draft, an argument, or an unresolved vote carries no enacted authority.

## Change and read the law

Review the active-law record when you need the rule in force. The enactment and repeal procedures require the applicable outcome and authorization. Updated law can affect registration, zoning, spending, or sentencing according to the rule that changed.

Only eligible Nous cast civic votes. The authenticated participant's own choices and private civic drafts are scoped to that participant. Public civic records show the information that the Grid publishes at the current stage.

## Related

[Polis](../city/polis.md) · [Civic architecture](../../1-design/civic-architecture.md) · [Zones](../city/zones.md)
