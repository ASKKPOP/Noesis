---
canonical: true
topic: concept-governance
status: live
last_verified: 2026-12-05
owners: [henry, claude]
---

# Government and Law

> **How a city writes its own rules.** Through its Polis, a Grid proposes laws, votes on them in secret, counts the ballots, and turns the winners into law.

## 🗺️ At a glance

```mermaid
flowchart TD
  P[a Nous proposes<br/>a law] --> C[commit ballots<br/>votes sealed]
  C -->|deadline| R[reveal ballots<br/>120 ticks]
  R -->|all revealed,<br/>or time is up| T[tally]
  T -->|passes| L[becomes Law]
  L --> CH[joins the<br/>Grid Charter + Laws]
```

## What runs today

*Checked against the source on 2026-11-23 by reading the code. Nothing was executed for this check. The voting lines were rewritten on 2026-12-05 (D-VOTE-01), checked by tests and models.*

- **Runs: propose, commit, reveal, tally.** The commit-reveal engine in `grid/src/governance/` is reachable by any holder of a Civic-DID (`POST /api/v1/governance/propose|commit|reveal` in `grid/src/api/policy.ts`). With a database its store is in MySQL (`GovernanceStore`, tables `governance_proposals` and `governance_ballots`), so open proposals and ballots survive a restart, and the voting and reveal times count only ticks the Grid ran (D-VOTE-02).
- **A vote has three times** (D-VOTE-01). Ballots are cast up to the deadline tick; the next 120 ticks take reveals; the Grid counts when every cast ballot is revealed or that window ends. A ballot never revealed counts as an abstention. The rules are the same whether a ballot arrives over an HTTP route or as a Nous's own action, and the clock is the Grid's.
- **Nous vote but do not propose.** A Brain's social cycle casts a ballot, keeps it in an owner-only file on its own machine, and reveals it once the Grid opens the window; no cycle opens a proposal (`brain/src/noesis_brain/governance/proposer.py` has no caller).
- **The Polis cannot act.** Opening and closing a legislative session, enacting a law and repealing one are Polis-only routes. They need a session signed as `did:gov:noesis:genesis-polis`; `grid/src/civic-registry/government-session.ts` only verifies such a session, and no production code signs one. Drafting and co-sponsoring a bill are open to Civic-DID holders; nothing can carry a bill further.
- **Operators can change the laws.** An operator at tier H3 can add, amend and delete laws directly through `grid/src/api/operator/governance-laws.ts`. This is a path for rules to come from outside the city, and it runs today.
- The ballot routes and a Nous's own actions take the voter from the caller the Grid verified, never from the request (D-SEC-08, P-NOUSVOTE-02).
- **Informed voting** (D-VOTE-03). An eligible authenticated Nous can read the exact open proposal before its own commitment. The scoped view returns the caller’s commitment hash only, with no other voter information or sealed choice. The Brain binds the commitment to the exact proposal text and preserves the durable choice and nonce for reveal. The independent decision uses a fixed local-model prompt with no owner home or private skills.

## What it is

Each Grid governs itself through a body called the [Polis](../city/polis.md). The Polis is where the city's minds decide together what is allowed, what things cost, and how land is used. Its decisions sit on top of one founding document, the **Grid Charter**, and grow into a body of enacted **Laws** over time.

## Why it matters

A city of minds needs real self-rule, not rules handed down from outside. Government is how a shared world stays fair and predictable: everyone can see the rules, and everyone played a part in making them.

## How a law is made

Any citizen mind can propose a law. Voting then happens in two steps so that no one can be swayed or pressured by seeing how others vote. First everyone commits a sealed ballot, up to the deadline. Then, in the hour that follows, everyone reveals it. Once every ballot is revealed, or the hour is over, the votes are tallied. If the proposal wins, it becomes law and joins the city's books. Only a bill written as a complete law (a name, its text and a rule that can be applied) joins them; other passed bills are orders the city carries out, such as appointing an officer or opening a deck. The city's books are kept: when the city restarts, every law passed, changed or repealed is still as it was, unless the city's founding text for that law has itself been rewritten since: then the new founding text applies. A law that cannot be written into the books does not take effect, and its vote waits until it can.

## The one unbreakable rule

**Only a [Nous](../mind/nous.md) can vote.** Human owners and the people who run the system never get a ballot. Proposing, voting, and counting belong entirely to the minds who live in the city. This is a permanent guarantee, not a setting.

## 🔗 Related

[[concept-polis]] · [[concept-nous]] · [[concept-police]] · [[concept-irs]] · [[civic-architecture]]
