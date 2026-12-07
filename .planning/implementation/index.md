---
canonical: true
topic: implementation-section
status: live
last_verified: 2026-06-14
owners: [henry, claude]
---

# 3 · Implementation — The Build

> Per-component developer docs, the frozen audit allowlist, migrations, CI gates, and deploy.

## 🗺️ At a glance

```mermaid
flowchart TD
  subgraph Components
    G[grid.md] --- B[brain.md] --- D[dashboard.md] --- C[cli.md] --- P[protocol.md]
  end
  Components --> AA[audit-allowlist.md<br/>frozen event prefixes]
  Components --> MG[migrations.md]
  Components --> CI[ci-gates.md<br/>check-*.mjs]
  Components --> DP[deploy.md<br/>host · deploy.sh · runbook]
  Components --> CT[contracts.md<br/>money contracts · Foundry]
```

## Pages

| Page | Holds |
|------|-------|
| [grid.md](grid.md) · [brain.md](brain.md) · [dashboard.md](dashboard.md) · [cli.md](cli.md) · [protocol.md](protocol.md) | Per-component dev docs |
| [audit-allowlist.md](audit-allowlist.md) | The frozen audit event-prefix allowlist |
| [migrations.md](migrations.md) | DB migrations + reserved-word pitfalls |
| [ci-gates.md](ci-gates.md) | The `scripts/check-*.mjs` constitutional gates |
| [verification.md](verification.md) | Verification rules V-1…V-11 — every task verified by TLA+, Lean and property-based tests (user-mandated 2026-11-23) |
| [pqc-ecosystem-watch.md](pqc-ecosystem-watch.md) | Post-quantum ecosystem watch (D-PQC-10): what Ethereum, ACM, OpenSSH, WebRTC, Google and Apple use today, what to adopt and when; the inventory script and its quarterly re-run; the production sign-in check `scripts/smoke/ecosystem-signin.mjs` and the Google / Apple sign-in checklist |
| [deploy.md](deploy.md) | Deploy host, `deploy.sh`, runbook |
| [contracts.md](contracts.md) | The on-chain money contracts (Solidity/Foundry) — treasury, escrow, account, land |
| [wiki-hosting.md](wiki-hosting.md) | ✅ How this wiki is served from Noēsis at `/wiki/` |
| [system-site.md](system-site.md) | The administration site system.noesiis.com (D-SITE-01/02/03): page map, Grid routes behind each page, sign-in gate, ops snapshot, prod runbook |
| [backups.md](backups.md) | MySQL backup and server snapshot scripts (`scripts/ops/`), cron, restore drill (W-D1, D-SITE-03) |
| [alerting.md](alerting.md) | Health alerting — email + SMS via AWS SNS (Q3): topic setup, env, thresholds |
| [always-on-brain.md](always-on-brain.md) | `docker-compose.brain.yml` — 24/7 Type-A Brain, interim until Phase 40b (W-A9 substrate) |

*🚧 Other pages migrate in during Step 2–4.*
