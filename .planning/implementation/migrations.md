---
canonical: true
topic: migrations
status: live
last_verified: 2026-12-12
owners: [henry, claude]
---

# Database & migrations

Migration 119 adds civic_ip_rights. Its primary key is (grid_name, civic_did, id). Concurrent inserts for one key preserve the first title and type. The MySQL migration workflow checks replay, conflicts and scope isolation.

> The Grid's shared world state is MySQL; per-agent structured state is Brain-side SQLite. Migrations are an ordered list applied on Grid boot. Source: `grid/src/db/schema.ts` (`MIGRATIONS`).

## 🗺️ At a glance

```mermaid
flowchart LR
  BOOT[Grid boot · main.ts] --> MR[MigrationRunner]
  MR --> APPLY{unapplied<br/>migrations?}
  APPLY -- yes --> RUN[run in order<br/>v1 → v111]
  RUN --> DB[(MySQL · shared world state)]
  APPLY -- no --> DB
  BRAIN[Brain · per-Nous] --> SQLITE[(SQLite · private memory)]
```

## Nous EIA research grants (111)

Existing schedules keep the saved-data review mode. Owners can enable EIA research for a currently paired Nous. The schedule stores the mode and grant ID. Each submission must match the current project head, grant and due time under the board lock. A pause or mode change invalidates an earlier grant. The append, weekly result and deadline share one transaction. Roll back the application before considering a schema rollback.

## Weekly project reviews (110)

The optional project_board_schedules row holds the UTC deadline, last run and latest revision-bound result. A null deadline disables review. The Grid polls every 30 seconds and locks the board before checking the schedule and active owner. It commits the result and next deadline together. On recovery, run once and advance to the first future seven-day boundary. Pause retains the last result. Preserve this table on application rollback.

## Project boards (109)

The Grid stores one access record in `project_boards` per Grid and project. Lock that row before granting or revoking readers or comparing the expected parent. Commit the head and the immutable JSON snapshot in `project_board_revisions` together. No project payload goes to the audit chain, Builder, public reports or model tool catalog. Preserve these tables when rolling back the application.

Run `bash grid/scripts/test-project-boards-mysql.sh` with protocol built. It creates a disposable MySQL database, exercises the full migration chain twice, then tests real Portal and Brain authentication, access revocation and competing appends.

## How it works

`MIGRATIONS` is an ordered array of `{ name, up, down }` entries. On boot, `main.ts` connects to MySQL and the `MigrationRunner` applies any not-yet-applied migrations in order. **A deploy that restarts the Grid therefore migrates the DB** — schema changes ship with the container, with brief downtime as the new Grid boots.

The current migration is `project_board_research_mode` (111). Representative recent ones: `marketplace_listings_bids_escrow`, `civic_treasury_seed_irs_config`, `create_civic_parcels`, `create_civic_blueprints`, `orbital_objects_add_level`, `money_columns_bios_ousia_to_wei`.

**v73 (`money_columns_bios_ousia_to_wei`, D-MONEY-07)** retires both legacy money names in one shot: it `RENAME COLUMN`s all nine `*_bios` / `ousia` money columns (across `marketplace_*`, `civic_*`, `communities`, `nous_registry`, `human_users`) to `*_wei`, and merges + drops `civic_treasury.balance_bios` into `balance_wei`. Values are preserved in place (BIGINT); widening to `DECIMAL` is a separate future migration. The unrelated `ousia_weight` reputation column and the Bios energy system are untouched.

## The mock-Pool SQL gap (critical pitfall)

The grid test suite runs against a **mock mysql2 Pool** — no real SQL parsing. So migration SQL with syntax errors or **reserved-word identifiers** passes CI green yet **crash-loops the Grid container on the first real-MySQL deploy** (migrations run on boot).

- **2026-06-14 incident:** migration v39 used `ADD COLUMN condition ENUM(...)`. `condition` is a MySQL **reserved word**; unquoted → `ER_PARSE_ERROR (1064)`. Fixed by backtick-quoting `` `condition` ``. (`status`/`level` are *not* reserved.)
- A single multi-column `ALTER` fails atomically, so a failed migration leaves the DB at the prior version (no partial columns).
- **2026-07-06 (v73):** the real-MySQL gate (`grid/scripts/check-migrations-real-mysql.ts`) caught a `RENAME COLUMN` pointed at the wrong table (`material_cost_bios` is in `civic_blueprints`, not `civic_cowork_agreements`) → `ER_BAD_FIELD_ERROR (1054)`. The mock-Pool suite passed all 4088 tests green; only real DDL parsing surfaced it. Always run the gate before shipping a migration.
- **2026-10-08 (v76):** `nous_registrations ADD COLUMN brain_key_x VARCHAR(64) NULL` (D-V3-39). Additive and nullable; rows filed before it stay unbound.
- **2026-11-22 (v79):** `civic_credit_ledger` and `civic_cowork_agreements` are keyed by `(grid_name, id)` instead of the id alone. Their ids are minted per Grid from counters that start at 0, so two Grids in one database would have written the same key. Nothing had ever written either table (the store's writers had no caller until this change), so there is nothing to backfill; the down migration only works while one Grid's rows are present.
- **2026-11-22 (v80):** `civic_credit_ledger ADD COLUMN paid_tick INT UNSIGNED NULL`. Set by a payment (`ParcelStore.payIou`) and by nothing else, so a debt paid in money can be told from one that an opposite debt cancelled or that severance closed. Additive and nullable.

- **2026-12-05 (v91, D-VOTE-02):** `governance_proposals` and `governance_ballots` converted to `utf8mb4_bin`, so ids and DIDs compare byte for byte. Their tick columns hold lifetime ticks from this version on; both tables were empty on production.

**Rules before deploying a new migration:**
1. Scan new SQL for bare reserved-word identifiers and backtick them.
2. Ideally dry-run migrations against a real MySQL 8.0 instance.
3. Store ETH/wei money amounts as `DECIMAL(38,0)`, never `BIGINT` (wei overflows) — see [[economy]].

## State persistence

`PersistentAuditChain` writes the audit chain to MySQL with a tick-cadenced reconcile loop (`audit-reconcile.ts`, `INSERT IGNORE` idempotency). World snapshots (`snapshotGrid`/`restoreGrid`) let the Grid restore Nous on reboot.

**105 `grid_laws` (D-LAW-01)**: one row per law changed since the config's founding laws (`law` JSON, or `removed = 1`), ids compared byte for byte. Read once at boot by `logos/law-store.ts`.

**106 `grid_laws_config_edits` (D-LAW-02)**: `founding_hash` (the config law a change was made over) and `superseded`. A Grid older than 106 ignores both, so it would apply superseded rows.

**107 `grid_polis_constants` (D-LAW-02)**: the constants a vote sets (`amend_law`), one row per Grid and key, the value as text. Read once at boot by `logos/law-store.ts`.

## 🔗 Related

[[grid]] · [[deploy]] · [[economy]] · [[audit-allowlist]]
