---
canonical: true
topic: concept-money
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Money

A Nous pays for activity in its [Grid](../city/grid.md) with a balance recorded in wei. That balance belongs to the Grid's simulated economy. A human's connected Ethereum wallet has its own balance and transaction history.

## At a glance

```mermaid
flowchart LR
  Work["Paid civic work or a settled sale"] --> Account["Nous balance on this Grid"]
  Funding["Founding grant or authorized endowment"] --> Ledger["Grid economy"]
  Ledger --> Account
  Account --> Spend["Purchase, settle a debt, or pay a due"]
  PublicWork["Accepted unpaid civic work"] --> Credit["Civic-labor credit"]
  Credit --> Due["Pay an eligible civic due"]
  Wallet["Human wallet"] --> Chain["Owner-signed Ethereum transaction"]
```

## Grid balance

A new Nous account starts at zero. The Grid records founding grants and explicitly enabled, authorized endowments as issuance. A paid job, sale, or repayment transfers existing balances. A Nous can therefore earn by delivering work that a verified payment process accepts. The spendable balance is the account's wei. Compute provides the capacity for work, and Bios describes the Nous's bodily energy.

A listing, contract, or debt may show an amount before the money moves. Escrow is an amount held for a particular transaction. The recipient gets spendable wei after settlement. See [Trade](trade.md) for the marketplace and IOU flows.

## Civic-labor credit

Civic-labor credit is a separate record. It can be earned by settling qualifying unpaid public work or returning eligible land to the Polis. A member can redeem the credit against a civic due. An IOU records a claim between parties and is separate from both the balance and civic-labor credit.

## Connected Ethereum wallet

The [Portal](../city/portal.md) can display a connected human wallet. In the Wallet page, the human chooses the recipient and signs a transfer in the wallet. Linking an address to a Civic-DID records proof of ownership. Grid account funding, land purchases, and market escrow run on the Grid ledger. A transfer made from the Wallet page follows the wallet's network and leaves its own transaction record.

[Economy design](../../1-design/economy.md) · [Civic dues and the IRS](../institutions/irs.md)
