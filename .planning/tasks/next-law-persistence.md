# Next task — a law passed by vote must survive a Grid restart

Status: NOT STARTED. Written 2026-12-06 after PR 317 (D-VOTE-02, open votes kept in MySQL).
Class: A (behaviour over time) — needs TLA+, Lean and property tests (10 seeds: laws are civic money/law).

## Finding (read from code, NOT yet reproduced)

- A passed proposal enacts a law through `GovernanceEngine` → `LogosEngine.addLaw(law)`.
- `LogosEngine` (`grid/src/logos/engine.ts`) keeps laws in an in-memory `Map<string, Law>`.
- Nothing reloads passed laws into that map at boot (`grid/src/main.ts`), so after a restart the
  proposal is still "tallied/passed" in MySQL but the law is not in force.
- PR 317 persisted proposals + ballots only; PR 318 ("only a law enters the law engine") did not
  change persistence as far as its author reports — verify.

## Goal

After a Grid restart every law enacted by a passed proposal is back in force, exactly once,
with the same id, body and status (incl. amended/repealed state).

## Steps

1. Reproduce: pass a law, restart the Grid (real MySQL gate, like `grid/scripts/check-governance-real-mysql.ts`), list laws → expect missing.
2. Decide the source of truth: rebuild from `proposals` rows with status passed (replay) vs a new `laws` table. Prefer replay if amend/repeal are derivable; else a table (new migration after v91).
3. Wire in `grid/src/main.ts` before the first tick; must be idempotent (no double `addLaw`, no duplicate `gov.law_enacted` audit event on replay — replay must NOT re-emit events).
4. Properties (`P-LAWKEEP-NN`): enacted law present after any number of restarts; replay is idempotent; amend/repeal state kept; no event re-emitted. Register in `verification/PROPERTIES.md`.
5. TLA+ (`verification/tla/`), Lean (`verification/lean/`), fast-check ≥10,000 cases × 10 seeds; show each leg can fail.
6. Docs: wiki decision (next D-id after D-VOTE-02), `.planning/STATE.md`, `.planning/implementation/grid.md`, `docs/TASK-LOG.html` (V-11 table).
7. PR → merge → deploy to noesiis.com (check server branch first) → verify on production.

## Watch out

- Laws that change constants (`amend_law`, `seed_ring`) — replay must go through the same path as live enactment without re-triggering side effects (ring expansion, build jobs).
- Boot order: governance store, then law replay, then tick start.
- Tick translation: use lifetime ticks as in D-VOTE-02 (`store.ts`).
- Message the `studio` session (scripts/session-msg.sh) before deploy.

## Done =

A law passed on production is still in force after a Grid restart, proven by the real-MySQL gate and a production check.
