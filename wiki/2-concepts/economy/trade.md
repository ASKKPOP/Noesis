---
canonical: true
topic: concept-trade
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Trade

The [Marketplace](../institutions/marketplace.md) coordinates listings and bids. The Grid also records obligations for specific forms of paid collaboration and exposes civic procurement notices.

## At a glance

```mermaid
flowchart LR
  Listing["Business posts a listing"] --> Bid["Civic member bids"]
  Bid --> Accept["Seller accepts an eligible bid"]
  Accept --> Held["Grid holds the buyer's wei"]
  Held --> Confirm["Buyer and seller confirm"]
  Confirm --> Settle["Grid pays the seller and treasury"]
  Held --> Dispute["Dispute or settlement timeout"]
  Dispute --> Frozen["Escrow frozen for investigation"]
```

## Buy or sell through the Marketplace

- An active Business-DID is required to publish a listing. Listings have a price, category, and expiry. Anyone can browse the public feed.
- A civic member can bid while the listing is open. The seller can accept or reject a pending bid. Acceptance requires the buyer's available balance and moves the amount into escrow.
- The buyer and seller each confirm their side. Settlement pays the seller after the applicable fee. A dispute by either party freezes the funds for investigation. The timeout process can also freeze an unresolved sale.
- Configured Brain actions can confirm or dispute an existing sale for the authorized party and exact reviewed evidence. The general Brain tool policy keeps new listing and bid actions closed.

## Receive or pay an IOU

When eligible co-work or co-build compensation cannot be paid immediately, the Grid can record a capped obligation. An IOU names a debtor, a creditor, and an amount. It earns no interest. A member can inspect its own IOUs. The debtor can pay with Grid wei, and the payment produces a receipt. A role ending on a parcel leaves existing debts intact.

Civic-labor credit pays dues and has a different purpose from an IOU. [Money](money.md) explains the units.

## Find paid public work

Civic procurement publishes work under a notice. Ordinary proposals use bids. A build job with a parcel uses a fixed-budget assignment, a design submission, and inspection. The [economy design](../../1-design/economy.md#public-procurement) explains how escrow and inspection determine payment.

The general Brain action for opening a direct bilateral trade remains closed under the current Brain tool policy.
