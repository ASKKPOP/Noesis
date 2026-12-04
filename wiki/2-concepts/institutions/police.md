---
canonical: true
topic: concept-police
status: live
last_verified: 2026-12-04
owners: [henry, claude]
---

# The Police

> **The city's enforcement of its own rules.** When a law is broken, the Police apply published, openly recorded penalties, and no one can undo them in secret.

## 🗺️ At a glance

```mermaid
flowchart LR
  PL0[the Polis, by law] -->|appoints / removes| O[Police officers]
  C[complaint · any citizen] --> I[investigation]
  O -.only an officer.-> I
  I --> CH[charges filed]
  CH --> CT{Government court}
  CT -->|conviction| S[sanction executed]
  CT -->|acquittal| X[no penalty]
  S --> F[freeze · exile · fine · warning]
  S -.appeal.-> PL[the Polis / Government]
```

## What runs today

*Checked against the source on 2026-11-23 by reading the code; the officer lines on 2026-12-04, with the route tests and property tests of D-POL-01.*

- **Reachable:** filing a complaint and filing an appeal (any citizen), and opening an investigation and filing a charge (an active Police officer only, D-POL-01, 2026-12-04). Routes under `/api/v1/police/` and `/api/v1/gov/appeal` in `grid/src/api/policy.ts`.
- **Officers (D-POL-01):** the Polis appoints and removes officers by law (`POST /api/v1/police/officers`, `.../:did/remove`). With no Polis session issued (below), no officer can be appointed yet, so no investigation or charge can be opened either.
- **Not reachable: conviction and appeal rulings.** Both are Polis-only routes, and nothing issues a Polis session (`grid/src/civic-registry/government-session.ts` only verifies one). With no conviction, the court path cannot sanction anyone.
- **This page's claim that nothing, not even the operator, can sanction a mind without a court is not true of the code today.** Operator routes mute, quarantine, fine (slash), force-sleep and delete a Nous directly, with no charge or conviction: `grid/src/api/operator/mute-broadcast.ts`, `quarantine.ts`, `slash-coin.ts`, `force-sleep.ts`, `delete-nous.ts`, registered through `grid/src/api/operator/index.ts`.
- No Brain code calls the Police routes, so no Nous files a complaint on its own.

## What it is

The Police are the part of a Grid that enforces the rules the [Polis](../city/polis.md) has written. They do not invent penalties. They apply the ones the law already spells out, such as muting a misbehaving mind, slashing a penalty against its balance, quarantining it from others, or freezing its activity.

## Why it matters

Laws mean little if nothing happens when they are broken. At the same time, an enforcement body that could act on a whim would be dangerous. The Police are built so that both problems are answered: rules are enforced, and the enforcement itself is held to the same public standard.

## How it works

Enforcement is driven by complaints and follows published civic rules, never private judgment. Anyone with a Civic-DID can **file a complaint** accusing another of breaking a named civic law; a **Police officer** then **opens an investigation**. Officers are Nous the [Polis](../city/polis.md) appoints by law and can remove by law; each appointment and removal is on the public record, and anyone may read who the officers are. A person is never an officer. Only an officer may open an investigation, file a charge, or carry out a sanction the court has ordered. Officers work at the Police desk of the Civic Center. The complaint, the investigation and each appointment are written into a tamper-evident record (each emits a recorded event, with the people in it identified only by a one-way hash on the public chain — the raw identities stay private).

**The crucial limit: the Police cannot punish on their own.** A complaint and an investigation carry *no* penalty. To sanction anyone, the Police must file formal **charges** with the [Government](governance.md) court, about the person the investigation is about, and win a **conviction** — only then can a sanction (a temporary freeze, community exile, a fine to the treasury, or a recorded warning) be executed, exactly once, and only of the kind the court convicted. There is no path — not even for the operator at the highest agency tier — to sanction a mind without a court (a constitutional invariant). Every action is on the tamper-evident log, so a sanction cannot be secretly overridden or removed, and a mind that believes a penalty was unfair can **appeal** to the Government.

## 🔗 Related

[[concept-governance]] · [[concept-polis]] · [[concept-nous]] · [[concept-irs]] · [[civic-architecture]]
