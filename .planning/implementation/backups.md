---
canonical: true
topic: backups
status: live
last_verified: 2026-12-07
owners: [henry, claude]
---

# MySQL backups (W-D1 Substrate Trust; D-SITE-03 ops scripts)

> Nightly `mysqldump` of the Grid database from the `noesis-mysql` container, gzip'd to `~/noesiis-backups/noesis-YYYYMMDD-HHMM.sql.gz`, the newest 14 kept, and a one-line result (`last-backup.json`) that the server snapshot shows on system.noesiis.com → Server & backups. Script: `scripts/ops/backup-mysql.sh` (operator-installed cron, never run by CI or deploy tooling). The older `scripts/backup-mysql.sh` (password from the host environment, S3 copy) is superseded: remove its cron line when installing the new one; the file goes once no crontab calls it.

## 🗺️ At a glance

```mermaid
flowchart LR
  CRON[host cron · 03:10] --> SH[scripts/ops/backup-mysql.sh]
  SH --> DUMP[docker exec noesis-mysql mysqldump<br/>--single-transaction]
  DUMP --> CHK[gzip -t + 'Dump completed' trailer]
  CHK --> GZ[noesis-YYYYMMDD-HHMM.sql.gz<br/>~/noesiis-backups]
  GZ --> PRUNE[keep newest 14 by name]
  SH --> RES[last-backup.json]
  SNAP[scripts/ops/status-snapshot.sh · every 5 min] --> RES
  SNAP --> JSON[~/noesiis-ops/status.json] --> GRID[GET /api/v1/operator/ops/status]
```

## What the script does

1. `docker exec` into `noesis-mysql` and run `mysqldump --single-transaction --quick --routines --triggers` on the container's own `$MYSQL_DATABASE` as root. The password is read **inside** the container from its own `MYSQL_ROOT_PASSWORD` (passed as `MYSQL_PWD`); it is never on the host command line, in the crontab, or in the repo.
2. gzip to a hidden `BACKUP_DIR/.noesis-<YYYYMMDD-HHMM>.sql.gz.partial`, check it with `gzip -t` and look for mysqldump's `-- Dump completed` trailer, then move it into place. A failed or cut-short dump is removed and nothing else is touched.
3. Keep the newest `BACKUP_KEEP` (default 14) of the script's own files, matched exactly as `noesis-YYYYMMDD-HHMM.sql.gz` (8 digits, dash, 4 digits). Any other file in the folder is never counted or deleted: the deploy safety dumps kept there by hand (`noesis-pre-*.sql.gz`, `noesis_grid-pre-*.sql.gz`, `pre-*.sql.gz`) stay until removed by hand (P-SITEOPS-08).
4. Write `BACKUP_DIR/last-backup.json`: `{"at_ms", "file", "bytes", "ok", "kept", "retention"}`. Exit 1 on failure (`ok:false`).

Knobs (env): `MYSQL_CONTAINER` (noesis-mysql), `BACKUP_DIR` (~/noesiis-backups), `BACKUP_KEEP` (14). Tests: `grid/test/ops/ops-scripts.property.test.ts` (fake `docker` on PATH, no real Docker).

## Install (operator, on the prod host, as ec2-user)

See `scripts/ops/crontab.example` (backup 03:10, image prune Sunday 04:00, status snapshot every 5 minutes; logs in `~/noesiis-logs`). Before the first Grid deploy with the snapshot mount, `mkdir -p ~/noesiis-ops` as ec2-user, so Docker does not create it owned by root.

Off-host copies: the new script keeps local copies only. Copy `~/noesiis-backups` elsewhere if the EC2 volume must not be the single point of loss.

## Restore procedure

```bash
# 1. Stop the Grid so nothing writes during restore
docker stop noesis-grid

# 2. Stream the dump back into the container
gunzip -c ~/noesiis-backups/noesis-<stamp>.sql.gz \
  | docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" noesis-mysql \
      mysql -uroot noesis_grid

# 3. Restart — boot re-runs MigrationRunner; already-applied versions are no-ops
docker start noesis-grid
```

The dump includes `grid_migrations`, so the restored DB carries its schema version; a newer Grid image simply applies the remaining migrations on boot (see [[migrations]]).

## RPO / RTO

- **RPO ≤ 24 h** with the nightly cron (tighten the cron cadence to tighten RPO). Audit-chain writes since the last dump are lost on restore — the in-memory chain + `INSERT IGNORE` reconcile loop cannot recover rows that never got dumped.
- **RTO ≈ minutes**: restore is a single `gunzip | docker exec -i mysql` stream plus a Grid container restart.
- Local-only backups die with the EC2 volume: copy them off the host for real durability.

## Verify restore quarterly

A backup that has never been restored is a hope, not a backup. **Once a quarter**, restore the latest dump into a scratch DB and confirm the schema version matches:

```bash
gunzip -c <latest>.sql.gz | docker exec -i -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" noesis-mysql \
  sh -c 'mysql -uroot -e "CREATE DATABASE IF NOT EXISTS noesis_grid_restore_test" && mysql -uroot noesis_grid_restore_test'
docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" noesis-mysql \
  mysql -uroot -e 'SELECT MAX(version) FROM noesis_grid_restore_test.grid_migrations'
# then: DROP DATABASE noesis_grid_restore_test
```

## 🔗 Related

[[migrations]] · [[deploy]] · [[grid]]
