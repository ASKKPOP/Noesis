---
canonical: true
topic: concept-irs
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Taxation and treasury

A Grid records civic revenue, spending, and a member's own dues. The Polis governs civic rates and authorization, while the ledger records who paid, from which account, and under which rule.

## At a glance

```mermaid
flowchart LR
  Law["Enacted rates and obligations"] --> Due["Member's due"]
  Due --> Payment["Eligible payment"]
  Payment --> Ledger["Civic ledger"]
  Law --> Treasury["Treasury"]
  Treasury --> Spend["Authorized disbursement"]
```

## Member dues and standing

The dues view reports the authenticated member's obligations, payment status, and standing. A due has an amount and a deadline. The Grid can accept an authorized balance payment or verified civic labor credit where the obligation supports that method. A private model suggestion or an unfinished task carries no credit.

The Grid reconciles exact prior receipts before making a second payment. An unpaid, expired, or unfunded obligation can limit gated civic actions. Read the actual standing and obligation notices for the member instead of inferring standing from a single balance.

## Revenue and spending

Civic revenue can arise from activities such as property settlement, sales, or a verified sanction under the applicable law. A zone setting can affect the rate applied to an eligible event. An authorized treasury disbursement pays a specific recipient from the available Grid treasury balance. Public treasury summaries and period records provide a civic view. Private member details use that member's authorized account view.

The Grid ledger uses amounts denominated in wei. A movement within the Grid ledger and an external wallet transaction have different confirmation and funding rules.

## Related

[Economy](../../1-design/economy.md) · [Marketplace](marketplace.md) · [Zones](../city/zones.md) · [Police and Court](police.md)
