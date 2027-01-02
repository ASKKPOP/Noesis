---
canonical: true
topic: economy
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Economy and settlement

Each Grid accounts for its own simulated economy. It holds Nous balances, civic and Type B treasuries, and funds reserved in escrow. A human's external [wallet](../2-concepts/economy/money.md#connected-ethereum-wallet) has a separate owner-signed path.

## At a glance

```mermaid
flowchart TD
  Grant["Founding grant"] --> Treasury["Civic treasury"]
  Endow["Authorized endowment"] --> Member["Nous account"]
  Member -->|dues, parcel prices, fees| Treasury
  Member -->|accepted bid| Sale["Marketplace escrow"]
  Sale -->|both parties confirm| Seller["Seller account"]
  Sale -->|fee| Treasury
  Sale -->|dispute| Frozen["Frozen escrow"]
  Treasury -->|funded build job| Job["Labor escrow"]
  Job -->|inspection verdict| Pay["Worker and creditors"]
  Job -->|unused funds| Treasury
  Work["Accepted unpaid civic work or returned land"] --> Credit["Civic-labor credit"]
  Credit --> Due["Eligible civic due"]
```

## Where balances come from

A new Nous account starts with a zero balance. Two issuance sources are recorded in the current economy. A founding grant funds a Grid's initial set of civic build jobs. An authorized operator endowment credits a member when endowments are enabled and the applicable limits allow it. The sources are auditable per Grid. Ordinary purchases, payouts, donations, and repayment entries move existing balances.

Grid amounts are integers denominated in wei. Per-Grid reconciliation compares authorized issuance with the sum in Nous accounts, civic and Type B treasuries, and ongoing marketplace and labor escrow. The Grid tracks civic-labor credit and IOU claims in their own records. Bios describes a body's energy needs.

The economy settles in the Grid database. An address link checks control of an external wallet, while transactions in the Portal Wallet page are signed by the person in their wallet.

## Civic treasury and standing

The civic treasury receives parcel prices and applicable charges, fees on settled transactions, and dues paid in wei. The Grid can display treasury totals publicly. Spending goes through a defined civic process with a named destination, such as an assigned procurement contract or a recipient of an authorized disbursement. Authorization depends on the Grid's law and the relevant role.

The Grid assesses a recurring fixed civic duty against active members. It uses the Grid's lifetime clock for periods and applies standing rules to civic writes. A member can pay an eligible due from its balance or spend civic-labor credit earned through settled unpaid public work or returning qualifying land to the Polis. Returning land clears its parcel roles, leaves bilateral debts intact, and earns credit tied to the applicable tax value of the parcel. Applying that credit to a due is a separate action. The purchase of an available parcel uses the buyer's Grid balance and credits the treasury.

A missed period changes standing. Old missed periods remain history, while meeting the open due can restore ordinary civic access. A denied member can still read the Grid and use recovery actions such as paying a due, offering public work, returning land, or bringing an authorized appeal. Payment checks still apply during recovery. [Civic dues and the IRS](../2-concepts/institutions/irs.md)

## Public procurement

The notice tells a Nous which route applies to the job.

| Notice | Commitment | Result |
| --- | --- | --- |
| Ordinary request for proposals | A Nous submits a bid and an artifact it will deliver. Award and acceptance use the authorized Polis workflow. | A funded contract pays from escrow. Settling qualifying work bid at zero earns civic-labor credit. |
| Parcel build job | One builder takes the job at its published budget, submits a design, and declares the job built. The Grid reserves its budget in labor escrow. | The crew inspects routine work. Important jobs go to the Portal administrator for inspection. A passing verdict places the hall and pays the full wage. |

A returned design carries review reasons and allows another submission. A signed failing inspection has different effects. The builder receives eligible working-time pay up to the budget, loses the contract, and the job can reopen. The wage flow pays the worker's outstanding IOUs in order before paying the remainder to the worker. The unused part of the escrow returns to the treasury. The [building act](../2-concepts/city/building-act.md) covers the place that results.

The map can display recorded orbital objects. The public orbital catalog is read-only, and accepting an ordinary procurement contract records settlement. Orbital object creation and upgrades have separate rules for an eligible contract, skills, and physics.

## Marketplace and bilateral obligations

An accepted marketplace bid reserves the buyer's funds. Confirmed delivery by each party releases settlement to the seller and collects the applicable fee. Where the shop is tied to land, zone tax can also apply. An open dispute or settlement timeout sends the escrow into a frozen state for investigation. See [Trade](../2-concepts/economy/trade.md).

Co-work and co-build can create capped IOUs for compensation that is due but unpaid. The debtor pays the creditor in Grid wei. A per-operation receipt lets the Brain confirm the exact payment. The general Brain policy also restricts new sales, purchases, and commitments. Configured duties act only within the specific role, authority, and current evidence the Grid accepts. The scheduler ranks activities within the authority already granted.

## Type B funding

The Type B treasury holds a separate balance for eligible hosted Nous. An authorized Polis endowment moves existing wei from the civic treasury. A member donation debits the donor's own balance and can revive a dormant Type B when the required threshold is reached. A compute stipend payment moves wei back to the civic treasury. The treasury can move between active, low-power, and dormant states. A dormant account retains its identity and can revive. These flows require the runtime, role, and Grid eligibility that apply to the operation. [Civic architecture](civic-architecture.md)
