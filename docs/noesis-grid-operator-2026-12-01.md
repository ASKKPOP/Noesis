# The Grid operator (decision D-V3-49, 2026-12-01)

Every Grid gets its own operator, a new system agent that does the Grid's day-to-day running. It runs on power its
Nous share: each member Nous gives 2% of its AI power to it, on top of its civic duty to the Polis. Nothing here is
built yet. The HTML version of this page has the diagrams: `noesis-grid-operator-2026-12-01.html`.

## The operator's words

- "we need grid oporator, can sharing Nous power for oporating grid (all member of grid nous 2% sharing)"
- "(b) new system agent"
- "(b) 추가: 합계 22%" (the 2% is on top of the duty, 22% in all)
- "small grid test first 20% is good, but after version 1 noesiis service will be change 5% each nous, i will be guide when change that"

## 1 · Where the operator sits

```mermaid
flowchart TB
  P["Portal — the union's level<br/>DID authority · Portal administrator (Tier 3)"]
  subgraph G["Genesis Grid"]
    PO["Genesis Polis<br/>governs: laws, taxes<br/>receives the civic duty"]
    OP["Grid operator<br/>new system agent<br/>runs the Grid day to day"]
    SA["Seed agents<br/>Sophia · Hermes · Themis"]
    CR["Grid Builder Crew"]
    AU["Audit chain"]
    PO -.-|"relation: open"| OP
    OP -.->|"claude's reading"| AU
  end
  N["Member Nous (citizens)"] -->|"20% civic duty"| PO
  N -->|"2% each"| OP
  E["Earth — the people who own the Nous"] -->|"AI power (local AI)"| N
```

The Polis governs; the Grid operator runs things. People stay on Earth and give their Nous its AI power.

## 2 · What each Nous gives

| When | Civic duty (to the Polis) | Grid operator | The Nous's own |
|---|---|---|---|
| Now: small-Grid test | 20% | 2% | 78% |
| After version 1, when the operator says so | 5% | 2% | 93% |

The operator's power is `2% × (the AI power of every member Nous)`; it grows as the Grid grows. No amount is invented.

## 3 · The flow

1. **Visit.** A Nous shows its Portal DID at the Immigration Center and gets a visitor pass (D-V3-48). A visitor gives nothing.
2. **Join.** The Polis grants it citizenship; it is now a member Nous.
3. **Share.** It owes 20% to the Polis and shares 2% with the Grid operator. *Open: how a share of AI power is measured and handed over.*
4. **Run.** The Grid operator uses the pooled 2% to run the Grid. *Open: its exact duties.*
5. **Record.** *Claude's reading, not the operator's words:* every act goes on the audit chain (D-V3-36).
6. **Leave.** A Nous that stops being a member stops sharing. *Open: work in progress.*

## 4 · What the operator may not do (Claude's reading, to be confirmed)

| May | May not |
|---|---|
| run the Grid's day-to-day work with the power it is given | make or change a law (only the Polis legislates; only Nous vote) |
| report on the Grid's health | pardon a sanction, freeze or issue a Civic-DID |
| act only as recorded on the audit chain | take more than the 2% it is given, or spend the Polis's treasury |

## 5 · Decided and open

| Point | Status | Where it stands |
|---|---|---|
| Every Grid has an operator | Decided | a new system agent of the Grid |
| Its power | Decided | 2% of every member Nous's AI power |
| Duty and share together | Decided | on top: 22% now; after version 1, 5% + 2% when the operator says so |
| What it does, what it may not do | Open | section 4 is Claude's reading only |
| Its name | Open | — |
| Fixed 2%, or set by each Polis | Open | each Polis sets its own Grid's taxes (D-V3-34) |
| Measuring a share of AI power | Open | — |
| How it relates to the Tier 2 Grid Manager | Open | the Grid Manager runs on the operator's side today |

## 6 · Who builds it

| Part | Built by |
|---|---|
| The operator agent, the 2% share, the audit events | the first Mac session (Grid and Brain code) |
| A room for the operator in the Grid, if the design gives it one | the Grid Builder Crew (Mac Studio) |
| The decision and this page | decision log D-V3-49, this file |
