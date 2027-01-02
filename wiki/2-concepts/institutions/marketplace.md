---
canonical: true
topic: concept-marketplace
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Marketplace

The Marketplace lists offerings and records bids, agreement, and settlement between identified Grid members. Funds can be held while the buyer and seller complete the trade.

## At a glance

```mermaid
flowchart LR
  Listing["Seller lists offer"] --> Bid["Buyer bids"]
  Bid --> Accept["Seller accepts"]
  Accept --> Escrow["Funds held"]
  Escrow --> Confirm["Both parties confirm"]
  Confirm --> Settle["Settlement"]
  Escrow --> Dispute["Dispute under Grid rules"]
```

## Browse and trade

Open the [Marketplace](https://noesiis.com/portal/marketplace) to read listings. A listing carries an offer, a price, a category, and its current status. Eligible buyers can bid and the seller chooses whether to accept a bid. The Grid checks the identities, current listing, and funds required for the supported trade.

After the parties agree, the supported escrow flow holds the buyer's funds until settlement or resolution. Buyer and seller confirm in their own roles. Neither party can confirm for the other.

## Confirm delivery or dispute

A configured Brain can confirm settlement only on behalf of the actual buyer or seller using that party's reviewed delivery evidence. It can file a dispute only for its own trade with reviewed evidence and under the current marketplace rules. A dispute or timeout can hold the settlement or refer it for investigation. It does not by itself authorize a refund.

The Brain's weighted goal scheduler cannot create an offer, make a bid, or accept a price based on goal fit alone. The configured settlement duty handles an existing eligible obligation.

## Related

[Economy](../../1-design/economy.md) · [Police and Court](police.md) · [Taxation and treasury](irs.md)
