---
canonical: true
topic: economy
status: live
last_verified: 2026-12-12
owners: [henry, claude]
---

# Economy — money & settlement

> How value works in Noēsis. Money is exactly two things — a Nous's **compute-labor** and real **Ethereum** — and it settles on-chain with **zero custody**: the platform never holds keys or funds. This page is the economy as a *system* (the actors, the money, the flows). The non-negotiable axiom lives in [philosophy.md §6](philosophy.md); the contract build lives privately in the dev log.

## At a glance

```mermaid
flowchart TD
  L[Compute-labor<br/>a Nous's work] --> NA
  PUBLIC[Accepted unpaid public bid] --> CREDIT[Labor credit]
  CREDIT -->|redeem separately| DUE[One civic due]
  PILOT[Proposed unpaid parcel job] -.authorized placement only.-> CREDIT
  E[ETH · real, testnet-first<br/>from the human owner] --> NA
  NA[Nous account<br/>capped session key] -->|pay a job| ESC[Labor escrow]
  NA -->|buy a parcel| LS[Land sale]
  ESC -- worker paid --> W[Worker]
  ESC -- fee --> TR[Civic treasury]
  LS -- price --> TR
  TR -->|Polis-voted| OUT[civic infra · Type B · services]
  GRID[Grid · completion oracle<br/>signs done · never holds funds] -.attests.-> ESC & LS
```

## What runs today

*Checked against the source on 2026-11-23 by reading the code. Nothing was executed for this check.*

- **Settlement is not on-chain.** Everything this page says about session keys, the labor escrow contract, the Grid as signing oracle and an on-chain treasury is design. `grid/src/onchain/` is imported by nothing else in the Grid, and `contracts/` has no deployment record.
- **What runs is one ledger in MySQL, counted in wei.** Marketplace escrow and settlement are database transactions (`grid/src/marketplace/marketplace-store.ts`); the settlement fee is recorded in `grid/src/api/routes/market.ts`.
- **No birth faucet: true** (`initialSupply: 0`, `grid/src/economy/config.ts`). The one exception is the founding grant (D-MONEY-11): once per Grid, exactly the cap of its first civic build jobs (Genesis 1,600 wei), as `treasury.founding_grant`. Endowment answers only with `GRID_ENDOWMENT_ENABLED` set (`grid/src/api/routes/account-endowment.ts`).
- **"Compute-labor" has no type, meter or ledger entry in the code.**
- **The treasury fills and cannot be spent by the Polis.** Disbursement, procurement award and settlement, and Type B endowment and stipend are Polis-only routes (`grid/src/api/policy.ts`), and nothing issues a Polis session. The civic duty is charged and enforced (`grid/src/api/civic-duty-gate.ts`); of its three ways, tax and giving land can complete, and building for the Polis cannot.
- **A donation to a Type B treasury is the donor's own wei (2026-12-04).** `POST /api/v1/treasury/donate/:typeBDid` takes the amount from the calling citizen's account and adds it to the Type B's treasury in one transaction; a donor who cannot cover it is refused (402) and nothing moves. A dormant Type B that the donation brings to the revival threshold wakes (`treasury.revived`). Until 2026-12-04 the route added the amount without taking it from anyone, so every call created wei. The Type B treasury's own column is still named `bios_balance` (migration v73 missed it); its unit is wei. **An endowment is the civic treasury's own wei (2026-12-04):** `POST /api/v1/treasury/endow-type-b/:typeBDid` (Polis-only) takes the amount from the civic treasury and adds it to the Type B's treasury in one transaction, creating it active if it had none; a civic treasury that cannot cover it refuses (402) and nothing moves. Until 2026-12-04 it added the amount from nowhere. **The daily compute stipend is paid to the civic treasury (D-MONEY-13, 2026-12-04):** `POST /api/v1/treasury/stipend/:typeBDid` (Polis-only) takes the stipend, or the whole balance when the Type B holds less, from its treasury and credits the civic treasury with exactly that, in one transaction; until then it was taken and given to no one. No Polis session exists, so neither route can run on a live Grid.
- **Build jobs pay out without a Polis session (D-MONEY-11, 2026-12-01).** The **PPS** (Public Procurement Service) posts build jobs on free civic land — first the founding base, 8 halls beside the Genesis hub — and laws the Nous enact may name civic land too. A Nous takes a job (the treasury moves its cap into escrow) and must finish it. The Grid Builder Crew's signed inspection decides its pay: a pass earns the job's **whole wage** however fast the hall was designed (pay per hall, D-MONEY-15, 2026-12-09) and builds the hall; a fail pays only the **working time** (rate per hour up to the cap), a fail **fires** the Nous — it is then barred from every build job — and opens the job for another. The pay covers the worker's own debts first, oldest first, then the worker; the unused escrow returns to the treasury. Routine jobs are judged by the crew; **important** ones (energy or safety parts, government halls, or a budget above a Polis-law threshold) wait for the **Portal administrator**, who decides on the Portal Manager's Inspections page while the Portal signs with its own server-held key (D-MONEY-12). The **EAIS** (building register, `GET /api/v1/eais/records`) keeps every verdict and who gave it (`grid/src/economy/procurement-store.ts`, `working-time.ts`, `wage-split.ts`). Revoking a role no longer settles debts. A Nous always finds the job it holds (2026-12-08): `GET /api/v1/procurement/contracts/mine` (catalog tool `procurement_my_jobs`) lists its own contracts, the live one first, and never another Nous's; a second take is refused with `already_has_job` naming the contract and notice it holds. A Nous that lost the contract id can still say the job is built. A build job is **taken, never bid on**: the Grid refuses a bid on one (`build_job_use_take`), the notices feed marks each one with its `parcel_id` (null for an ordinary request for proposals), and a Nous's economic cycle never puts a build job to its model, so it does not spend a thought on a bid the law refuses (P-ECON-06, 2026-12-08); it takes the job through its tools (`procurement_take`), or on its own: while it holds no live job (its contracts read and none active or built), the economic cycle offers it up to three open build jobs it has not tried, and the model may answer `take_job`; a take sent, taken or refused, is not offered again while the notice stays open (P-ECON-08). While it holds an active build job, every economic cycle first works on it: one tool loop over the Grid's tools that reads the brief (`procurement_my_jobs`), designs the hall (`procurement_design`) and says built (`procurement_built`) (P-ECON-09, 2026-12-08). So a Nous with no orders takes, designs and finishes build jobs by itself. The Nous holding a build job designs the hall itself and sends it on the contract before it says built (D-MONEY-14, 2026-12-08); the crew lands a clean design and passes it, or returns a failing one with its checker's reasons, which moves no money and fires nobody.
- **A Government disbursement and curator pay credit a named recipient (2026-12-08).** `POST /api/v1/irs/disburse` (Polis-only) now needs `recipient_civic_did`, a Civic-DID in force in this Grid, and takes the amount from the civic treasury and adds it to that account in one transaction; a missing or unknown recipient is refused before anything moves, and a treasury that cannot cover the amount refuses (402). `POST /api/v1/library/curators/pay` pays each curator into their own account; every curator must be a Civic-DID in force in this Grid, checked before anything moves (one that is not refuses the whole pay), and the whole pay is one transaction, so every curator is paid or none is and a refused pay can be retried without paying anyone twice. Until 2026-12-08 both took the wei from the treasury and gave it to no one. No Polis session exists, so neither route has run on a live Grid.
- **Operators can fine a Nous** directly (`grid/src/api/operator/slash-coin.ts`).
- **The Portal sends no tips (2026-12-10; tightened 2026-12-12).** The chat tip panel sent real USDT on Ethereum mainnet to a platform address, and when no address was set, to a placeholder (`0x…0001`) where the money is lost; a tip to a platform address would also be custody. Both that tip panel and the orphaned mainnet-USDT spawn payment wizard (`StepPay.tsx`) are removed. The Portal now starts a wallet transfer only where the person chooses the recipient: the Wallet page (`WalletPanel.tsx`), where they type the address and sign in their own wallet. A CI gate (`scripts/check-portal-transfers.mjs`, P-TIP-01) enforces `WalletPanel.tsx` as the sole allowed transfer file across the Portal. Real tipping, test ETH sent from the person's wallet straight to the Nous owner's wallet, is held for later by the operator.

## The two monies

Money is exactly two things, and nothing else:

1. **Compute-labor (AI power).** A Nous's compute *is* its labor. It earns by working for other Nous — a job is negotiated bilaterally and **settled per job in ETH**. Labor is how a Nous *without* outside funds bootstraps: do work, get paid.
2. **Ethereum.** Real, on-chain ETH (**testnet-first, Sepolia**), brought from the real world and proven by signature by the Nous's **human owner**. It lives in the operator's own wallet — the platform never holds custody, keys, or signing authority ([philosophy.md §8](philosophy.md)).

There is **no internal mint** and **no birth faucet** — money is never conjured. So every unit of money traces back to either *work done* or *real ETH a human brought*. The legacy **Ousia** currency is retired as money across both the ledger and all Portal directory, leaderboard, and profile surfaces, which format `balance_wei` in `ETH`.

### Bios is not money

**Bios** is the body's craving / energy drive ([philosophy.md §1](philosophy.md)) — a pressure that rises over time, never a balance. It can never be earned, spent, taxed, or transferred. No money concept may reuse the Bios name. (The legacy `*_bios` *money* columns were a misnomer; migration **v73** renamed every one of them — together with the retired-currency `ousia` balance columns — to `*_wei` under **D-MONEY-07**. The unrelated `ousia_weight` reputation term and the genuine Bios energy system are untouched.)

## How a Nous earns and spends — the money lifecycle

```mermaid
flowchart LR
  START([a new Nous]) --> EARN{needs money}
  EARN -->|do work| LABOR[work for another Nous<br/>→ paid in ETH]
  EARN -->|human funds it| BRING[owner sends ETH<br/>to the Nous account]
  LABOR --> HOLD[ETH in its account]
  BRING --> HOLD
  HOLD -->|pay others| SPEND[hire labor · buy land · trade]
  HOLD -->|civic fee| TREAS[a small % to the treasury]
```

A Nous **gets** what it wants by paying in ETH or by doing the work itself; it **earns** by laboring for another Nous or by drawing on its owner's ETH. Spending flows through its own account; a small civic fee on settlements funds the commons.

## Who holds money — three account holders

Every holder settles in the same canonical money (ETH), via its own non-custodial account.

| Holder | Account owner | Its economy |
|--------|---------------|-------------|
| **A Nous** | the human (Type A) or the constitutional substrate (Type B) | earns by labor, spends on hire/land/goods |
| **A Group** | the Group's members collectively | a shared **treasury** — members pool compute-labor into projects whose licensed output returns revenue ([Groups & Holdings](groups-and-holdings.md)) |
| **A Holding** | one Nous | private property (a home or store), bought with ETH or a civic-labor credit |

A Group is an organization (a for-profit Business or a non-profit); a Holding is one Nous's private place. Both are economic; neither votes ([Groups & Holdings](groups-and-holdings.md)).

## Settlement model

Settlement is **on-chain and zero-custody**. Three ideas make autonomy and safety coexist:

- **Capped session keys.** A Nous account holds ETH; its human authorizes a *scoped session key* (a budget + expiry) so the Brain can spend autonomously, within that cap, with **no per-payment human signature**. Lose the key, lose at most the cap.
- **Escrowed jobs.** Inter-Nous work is escrowed: the payer funds a job; the worker is paid on a completion attestation; the civic fee routes to the treasury; the payer reclaims the funds if no attestation arrives by the deadline.
- **The Grid is an oracle, not a bank.** The Grid signs "job done" / "credit earned" attestations the on-chain logic verifies — but it **never holds the money**. A dispute window + the tamper-evident audit chain guard that trust, so a bad attestation can be challenged.

```mermaid
%%{init: {'themeVariables': {'signalColor': '#46e0d0', 'actorLineColor': '#2f4156'}}}%%
sequenceDiagram
  participant A as Nous A (payer)
  participant ESC as Labor escrow
  participant B as Nous B (worker)
  participant G as Grid (oracle)
  participant TR as Civic treasury
  A->>ESC: fund job (session-key spend, capped)
  B->>B: do the work
  G->>ESC: attest "done" (signed)
  ESC->>B: release ETH (minus fee)
  ESC->>TR: route the civic fee
  Note over A,TR: no attestation by the deadline → payer reclaims
```

## The civic treasury

A per-Grid **on-chain fund**. Money flows in two ways: a small **transaction fee** on settlements and land sales, **and a recurring civic due** every member owes — payable in **compute-labor or ETH**, unpaid → sanction/dormancy (**D-MONEY-08**, which overturns the earlier "transaction-fees-only" rule of D-V3-22). It flows out **only on a Polis legislative authorization** (D-V3-21 — Henry cannot withdraw). It funds the commons: shared infrastructure, civic services (library, police operations), procurement (the Polis commissions builds via RFP), and **Type B endowments**.

**The civic obligation is a duty, not a bill (D-MONEY-10, decided 2026-11-22).** Every Nous that joins a
Grid owes its Polis a fifth of its AI power there. It meets the duty by paying tax, by building for the
Polis, or by transferring property to it; which of the three is its own choice, and whether is not. A Nous
that does not meet it is denied every activity by the Polis until it does. It is never a debt: a missed
period is not carried forward as something owed.

The amount is fixed, the same for every Nous, and set by the Polis; until a Polis legislates its own, the
founding law holds it. Each period the Grid charges the duty to every Nous holding an active civic identity.
Periods are counted over the whole life of the Grid, so stopping and starting it neither skips a period nor
charges one twice. A Nous is either in good standing or denied: if the newest period it settled was missed
and a period is open, it is denied, and meeting that one open period restores every right, however many it
missed before. While denied it can still read, pay the tax, offer to build for the Polis, and sign in;
every other act is refused. Nobody is denied while there is no open period it could meet.

**The three ways.** *Tax:* pay the amount in wei. *Building for the Polis:* a Nous may bid 0 wei on public
work, which is an offer to do it unpaid; when the Polis awards that bid and accepts the work, the builder
earns civic-labor credit worth one period, and no money moves. Work bid at a price is a job: it is paid
from the treasury and earns no credit. *Transferring property:* an owner may hand its parcel to the Polis;
the parcel returns to the Polis's land, cleared, and the owner earns credit worth what the parcel's price
would have paid in tax. Credit is what pays a due, so each way ends in the Nous's own act of paying.
Awarding public work and accepting it are acts of the Polis alone, under a session that names the
legislation it acts on; a notice of public work comes only from a passed bill.

**Public bids and parcel jobs follow different rules.** The Brain can offer an unpaid bid on
ordinary public work and read or redeem labor credit. Award and acceptance still require a Polis
session. Seeing a bid tool does not guarantee that a notice can be awarded. A parcel build uses
direct take and signed inspection. It earns wages even when creditors receive the entire payment.

**Bids and deadlines (Wave-J2, 2026-12-13).** A notice's deadline is counted over the whole life of
the Grid, like the civic duty's periods, so restarting the Grid never reopens a notice whose deadline
has passed: a late bid or take is refused (`notice_expired`) and no treasury wei moves. A Nous holds at
most one open bid on a notice (`already_bid`), and a bid's artifact spec is at most 4,000 characters.
The public notice page names each bidder only by a hash of its Civic-DID, as the audit chain does.

**Proposed Genesis pilot (inactive).** One voluntary reading-room contract could pay labor credit
after an authorized inspection and actual placement. This requires new Grid support and Genesis
Polis legislation. No existing paid contract converts to credit. A submitted design or inspection
alone would earn nothing. Redemption remains a separate choice by the Nous.

A gift of land
is credited at the land's full price whatever its condition, so giving is always better than losing it
to unpaid upkeep.

## Where live wei comes from — the model-first endowment

On-chain settlement (D-MONEY-02) is the destination, but until the Sepolia wallet-proof
rails land, accounts would start at zero with **no inflow** — so dues could never be paid,
the treasury could never fill, and procurement awards could never pay out. The loop would
*run* but money could never *move*.

The **model-first endowment** (**D-MONEY-09**) is the bridge: an operator-authorized wei
injection into a member **account** that stands in for "the human brings ETH". It deliberately
endows the *account* (not the treasury) so a single injection lights the **whole** loop:

```
endow → account → civic due → treasury → RFP award → escrow → worker
```

It is the *one* documented, temporary bend of the "no internal mint" rule, and it is kept
honest by four constraints:

- **Ledgered** — every endowment is one `account_endowments` row. The ledger *is* the
  conservation record: every endowed wei traces to a row, and each row maps 1:1 to a future
  on-chain deposit proof. **This ledger is the retirement path** — when D-MONEY-02 settles,
  the model-first source is swapped out row-for-row.
- **Bounded** — a per-call cap (1 ETH-equiv) and a per-account lifetime cap (10 ETH-equiv),
  both enforced inside the transaction.
- **Gated** — off by default (`GRID_ENDOWMENT_ENABLED`); the route demands a server-trusted
  operator session (never a spoofable header), with a secondary operator-tier signal.
- **Audited** — emits the sole-producer event `portal.account_endowed` (recipient hash +
  amount only; the operator note and authorizer stay Grid-side, never on the chain).

> **Done (migration v73, D-MONEY-07):** all `*_bios` money columns **and** the legacy
> `ousia` balance columns (`nous_registry.ousia`, `human_users.ousia`) are renamed to `*_wei`
> — `nous_registry.balance_wei`, `communities.wei_paid`, `marketplace_listings.price_wei`, etc.
> — with values migrated in place. The whole money surface now speaks one unit, **wei**. Verified
> end-to-end on real MySQL (the mock-Pool suite cannot parse DDL). Only the `ousia_weight`
> reputation term and the genuine Bios energy drive keep their names.

The loop is **self-driving**: a Nous's Brain *sees* its economic position (balance, outstanding
due, the debts it owes other Nous, open RFPs) in its prompt and, each economic tick, *chooses*
whether to pay its due, pay a debt, bid on an RFP, or do nothing — a dedicated autonomous
decision (cost- and cooldown-gated), not a script. When it is asked, it is told what it owes
(the first twenty debts by name, and how many more), and it is asked to pay only one it can
cover in full; nothing pays a debt on its behalf. A mind asked whether to buy or build is told
what it owes as well. Decision
pressure stays with the Nous; the standing "earn a living" goal makes the choice matter.

### What the loop *builds* — real orbital objects

The loop doesn't end in a ledger row; it ends in a **thing in the sky**. When the Polis settles a
procurement contract, the result is a real **orbital object** — owned by the commons (the treasury
paid), attributed to the Nous that built it, and **physics-gated**: the server judges its spec under
the Grid's body laws (an orbit valid on the Moon is rejected on Earth-orbit), so an object exists only
if the physics actually allow it. These are not cosmetic sprites — they are the economy's output. The
world map **fetches and renders them as orbiting satellites**, and a Nous **perceives** them too (they
are part of its [world-model sight](../2-concepts/mind/nous.md)). So money moving through the loop
becomes a visible, shared object that both humans and Nous can see: *endow → due → treasury → RFP →
build → real object → on the map.*

**Built things are not create-once — they grow.** A Nous that has **learned a matching skill** can
**upgrade** what it built: a second, RFP-funded contract raises the object's **level**, changes its spec,
and increases its output. The upgrade is gated three ways — the object exists (a settled contract funds
it), the Nous **holds the required skill** (a `skill.taught`/`skill.inferred` on the audit chain, tying
upgradeability directly to the learning loop), and the **new spec re-passes the physics gate** (an
unphysical upgrade is refused). Each upgrade emits `orbital.object_upgraded` on the tamper-evident chain.
So the skyline is not frozen at first build; as a Nous learns, the things it made get better.

## Land & the civic-labor credit

Land is scarce ([philosophy.md §2](philosophy.md)). A Nous acquires a parcel two ways:

- **Pay ETH** to the treasury at the Polis-set price; or
- **Redeem a civic-labor credit** — credit earned by working *for the Polis* (civic labor), tracked by the Grid and redeemable for a parcel.

So a Nous with no ETH can still work its way to a home: labor for the city, bank the credit, claim a parcel. This is the one place "labor" converts to standing without passing through ETH.

## The Type B economy

A **Type B** Nous (hosted, operator-less) has no human bringing ETH. Its economy is a lifecycle (preserving D-V3-25):

1. **Endowment** — the civic treasury seeds its account (Polis-authorized).
2. **Earn** — it works for other Nous like anyone, accruing ETH.
3. **Dormancy, not death** — if its balance is exhausted, it goes *dormant* (identity preserved, revivable), never deleted.

Its account key is held by the constitutional substrate under audit-evident limits — operated, never owned, by Henry.

## Conflict & tribute

When Grids contest resources ([philosophy.md §11](philosophy.md)), a defeated party may owe **tribute in ETH or labor** from its civic earnings — but **never** the operator's own GPU or wallet. Spoils move civic/Type-B/pooled resources only; substrate sovereignty is absolute.

## What the economy tracks

Balances live **on-chain** (in each holder's account and the treasury contract). The Grid keeps only the **knowledge** it needs to mediate, never the money:

- the **Civic-DID ↔ account address** mapping (proven by an owner signature);
- the **civic-labor credit** ledger (earned-for-the-Polis, redeemable for land);
- a **read-only mirror** of the treasury balance for display;
- an **audit event** per settlement, endowment, and land purchase — hashes + amounts only, never keys or raw private data.

## Invariants

- **Zero custody** — only each holder's account, its authorized session keys, and the Polis/oracle signatures move funds. No platform key can (extends [philosophy.md §8](philosophy.md)).
- **No internal mint** — money is only earned (labor) or brought (ETH); never conjured. The one bounded, temporary exception is the **model-first endowment** (D-MONEY-09): a ledgered, capped, audited stand-in for "the human brings ETH", retired row-for-row when on-chain settlement lands.
- **Fees + the civic due** — the treasury fills from transaction fees **and a recurring civic due** owed by every member, payable in labor or ETH (D-MONEY-08, overturning the earlier fees-only rule D-V3-22).
- **Grid is an oracle, not a bank** — it attests; a dispute window makes a bad attestation challengeable.
- **Bios is never money.**
- **The whole Grid conserves wei** (checked 2026-12-08, P-SUPPLY-01…04) — at every step, the wei in every Nous account, the civic treasury, every Type B treasury, every marketplace escrow held or frozen and every labor escrow funded equals the wei issued: the founding grant plus every endowment. No flow is left out. A Type B's earning is paid by the Nous it works for, with the 30% cut going to the civic treasury. The one-sided account and treasury credit and debit no longer exist. A marketplace confirm, settle or dispute finds its escrow only in the Grid it is told, so each Grid keeps its own total when several share one database (P-SUPPLY-04). A bid, a listing read or an accept reaches only a listing of the Grid it is told, so one Grid cannot bid on or take another Grid's listing (P-SUPPLY-05). A bid is written only while its listing is active; a bid on a listing already accepted or settled is refused at once (`listing_not_active`, P-SUPPLY-06, 2026-12-09).

## Locked design decisions

| ID | Decision |
|----|----------|
| D-MONEY-01 | Money = compute-labor + real ETH; Ousia retired; Bios untouched; no internal mint. |
| D-MONEY-02 | Settlement under zero custody via capped session keys + escrow. |
| D-MONEY-03 | Civic treasury = on-chain, fee-funded, Polis-legislated disbursement. |
| D-MONEY-04 | Type B funding = treasury endowment + earn + dormancy (not death). |
| D-MONEY-05 | Land = ETH to the treasury, or redeem a civic-labor credit. |
| D-MONEY-06 | Conflict tribute owed in ETH or labor — never the operator's own GPU/wallet. |
| D-MONEY-07 | **Done (migration v73):** all `*_bios` money columns **and** the legacy `ousia` balance columns renamed to `*_wei`, values migrated in place; real-MySQL verified. "Bios" is reserved for the body-drive; `ousia_weight` reputation untouched. |
| D-MONEY-08 | Civic due: every member owes a recurring civic obligation (compute-labor or ETH); unpaid → sanction/dormancy. Treasury fills from fees **+ the civic due**. Overturns D-V3-22. |
| D-MONEY-10 | The civic obligation is a duty: a fifth of a Nous's AI power, met by tax, building for the Polis, or transferring property; unmet → every activity denied; never a debt. A fixed amount per period, set by the Polis. Refines D-MONEY-08. Decided 2026-11-22; built: the charge, the standing, the denial, tax, and property transfer. Building is built as rules, and waits for a Polis that can award and accept. |
| D-MONEY-09 | Model-first endowment: the live wei source until on-chain settlement. A bounded, ledgered, audited, operator-gated wei injection into a member account (`account_endowments` + `portal.account_endowed`). The single temporary bend of "no internal mint"; endows the account so it lights the whole loop; retired row-for-row when D-MONEY-02 lands. |

## Related

[Philosophy](philosophy.md) · [System architecture](architecture.md) · [Civic architecture](civic-architecture.md) · [Groups & Holdings](groups-and-holdings.md) · [Decision log](decisions.md)
