---
canonical: true
topic: system-site
status: live
last_verified: 2026-12-13
owners: [henry, claude]
---

# The administration site — system.noesiis.com

> One admin app (the dashboard's `/system/**`), one EMR-style shell, every page behind sign-in. Rebuilt
> 2026-12-07 from the audit `docs/reports/system-site-audit-2026-12-07.html` (operator-approved plan, section 8).
> Decisions: D-SITE-01 (hosts), D-SITE-02 (system users), D-SITE-03 (this rebuild). Results:
> `docs/reports/system-site-rebuild-2026-12-07.html`.

## What shipped (PRs, all merged and live 2026-12-07)

| PR | Worker | What |
|---|---|---|
| 384 | lead | Dropped the "LOCAL ADMIN" menu section |
| 390 | W1 | Grid operator services: `whoami`, notifications, sessions, preferences, system settings, support (operator side); migrations 102–104 |
| 387 | W2 | Grid Manager oversight: read-only `GET /api/v1/grid-manager/*` (overview, nous, humans, laws, proposals, bills, economy, justice, works, registry, immigration, brain-keys, regions, audit) |
| 388 | W3 | EMR shell + UI kit (`dashboard/src/components/system/`), final menu (`dashboard/src/lib/system-nav.ts`), sign-in gate, Home, restyled Portal pages |
| 403 | W4 | Grid · Genesis pages (`/system/grid/**`); steward app retired; `/console/*` → 301 `/system/grid/*` |
| 407 | W5 | Settings, Notifications, Support inbox, Releases, Server & backups; `GET /api/v1/operator/ops/status`; `scripts/ops/*` |

## Genesis triage (D-V3-62, GOPS-01)

System home keeps its three direct links through loading, failure, missing counts and zero active checks. The operator-only overview adds `genesis_duty` for Genesis. Its only records are the three founder names, latest check times, priorities and eligibility for the active count. A Grid restart drops these observations. There is no management mode flag.

The Rust Brain’s independent duty loop uses the existing joined Brain bearer. A civic GET on `/api/v1/civic/operations` requests the three counts and clock state. Each eligible founder has one pending check, valid for less than 180 seconds. A POST to the same path consumes the matching check once. Only an available category, an idle result for no demand or a hold can be reported. The signed session, current membership and key binding still apply. The Grid stores no model prose. No business record, permission or broadcast event changes.

The client checks on startup and about once a minute. It respects automatic operation and pause, retries a failed read once on transport errors, 408 or 5xx, and never retries a POST. For multiple categories the primary model receives the role and category names. The process limits inference to once per 15 minutes, with a 15-second timeout. A changed choice set during that interval can result in a hold. Single and empty choices require no inference. The server and System view both age completed checks out of coverage at three minutes. The dashboard calculates age on Grid time and adds elapsed time since the browser started the request. Remounting a cached overview preserves that start time.

## How the gate works

- The portal session cookie belongs to `api.noesiis.com`, so the admin host cannot read it. The gate is two layers:
  the dashboard middleware and nginx send every non-admin path on the system host to `/system`; the shell asks
  `GET /api/v1/operator/whoami` and draws nothing until it answers 200 (401 → `/portal/auth?next=…`, 403 → "not a
  system user"). The **Grid** enforces every operator route itself; the host is convenience, not authority.
- Every route the site calls lives under `/api/v1/operator/`, `/api/v1/grid-manager/` or `/api/v1/portal-manager/`
  (exempt from the inside border, `operator_only`). Never send `x-operator-tier`.
- Super users = `GRID_OPERATOR_DIDS` in the Grid's `.env`; other system users come from table `system_operators`
  (added on System users). Only super users may change System settings.
- D-V3-36: Grid pages are read-only oversight. The only Grid actions are clock pause/resume (H3), Grid visibility
  (H5), Nous memory query (H2) and replay export (H5). There is no operator Brain-token revoke route
  (`POST /api/v1/brain/token/revoke` is `government_only`), so the site has no such button.

## Ops snapshot and backups (prod)

- Cron on the host (ec2-user): nightly `scripts/ops/backup-mysql.sh` 03:10 UTC (keeps the newest 14
  `noesis-YYYYMMDD-HHMM.sql.gz` in `~/noesiis-backups`; hand-made dumps there are never touched), weekly
  `scripts/ops/prune-images.sh` Sunday 04:00 (only `noesiis-*`/`noesis-*` images older than 7 days and unused),
  `scripts/ops/status-snapshot.sh` every 5 minutes into `~/noesiis-ops/status.json`. Logs: `~/noesiis-logs`.
- The Grid mounts `~/noesiis-ops` read-only at `/ops` (`docker-compose.aws.yml`); the Releases and Server pages read
  it through `GET /api/v1/operator/ops/status`. Create the three folders as ec2-user before the first Grid
  deploy, or Docker makes `noesiis-ops` root-owned.
- Restore drill and details: [backups.md](backups.md).

## Retiring steward on prod (done 2026-12-07)

Compose no longer names `steward`, so a deploy does not remove its container. It was stopped and removed by hand
(`docker stop noesis-steward && docker rm noesis-steward`), never with `--remove-orphans` (the host is shared).
Rollback image: `noesiis-steward:rollback-pre-403-202612070841`.

## Known follow-ups

- Done 2026-12-07 (PR 415): the system-map surface is `surfaces.admin` ("Admin site"), renamed from `steward`;
  old `scripts/backup-mysql.sh` deleted; prod build cache pruned (6.06 GB), but the next deploy rebuilt 5.0 GB
  and disk went back to 80%: ~5 GB is one deploy's working cache, not waste. Do not prune it for space; the
  space that comes back is old rollback tags (weekly prune, after 7 days).
- `system_operators` is empty on prod: add system users on System users (super users only).
- 2026-12-10 ease-of-use audit (read-only): `docs/reports/system-site-ease-audit-2026-12-10.html`: 4 blocking
  bugs, duplicates, leftovers and a fix order.
- Done 2026-12-10 (`fix/admin-nous-search-q`, audit B1, P-SYSGRID-05): `/system/grid/nous` reads `?q` from the URL via `useSearchParams()` inside `<Suspense>`, syncing both the active query and `ListSearch` input text while preserving manual searches when the URL stays unchanged.
- Done 2026-12-11 (`fix/c2-inspections`, audit C2, P-INSPNOTE-01): Inspections — a pass needs no note, a fail
  still does (Grid route and buttons, one rule); each row links to its contract (`/system/grid/works?q=<id>`; Works
  now reads `?q`) and to the Nous holding it (the list returns `winner_did`).
- Done 2026-12-11 (`fix/c1-registration-queue`, audit C1, P-REGQUEUE-01/02): Nous registrations opens on the
  Waiting tab (tabs per status with counts, 25 per page), opens on one filing from `?request=<id>` (the
  `nous_registration.filed` notification now links there), links the Nous ID to `/system/grid/nous/<did>`, asks
  before a pass, and takes the rejection reason in the reject dialog with no default. Reads the queue with SWR
  (one `useEffect` fewer; ratchet 87 → 85).
- Done 2026-12-11 (`fix/c3-c4-person-page`, audit C3/C4, P-PERSON-01, P-SEARCH-02): a person page
  `/system/grid/people/<did>` (`GET /api/v1/grid-manager/humans/:did`, operator_only): account without email,
  sponsored Nous, filed registrations (linking into the review queue), support tickets; People rows link to it and
  People reads `?q`; the Support inbox links each sender to it and closes an open ticket from the list; the top
  bar's search opens a person ID's page and searches People for an ID or a wallet address.
- Done 2026-12-11 (`fix/c8-inline-border-did`, audit C8, P-IMMINLINE-01): `InsideGridNotice` offers "Show your DID"
  directly on any gated Portal, Grid or admin page (`POST /api/v1/immigration/admit`), reloading once admitted and
  offering a direct Portal sign-in link on 401, with `/map` optional.
- Done 2026-12-11 (`fix/c5-brain-key-panel`, audit C5 & C7, P-BRAINKEYUI-01): one `NousBrainKeyPanel` on
  `/system/grid/nous/<did>` and `/system/portal-manager/brain-keys` reads `GET /api/v1/grid-manager/brain-keys` and
  decides `allow-first-key` vs `allow-pq-rebind` automatically; added `"Brain key"` to `supportSubjects` (Portal +
  Nous for Mac) and expandable ticket threads on `/portal/help/contact` (SWR, ratchet 85 → 84).
- Done 2026-12-11 (`fix/c7-c9-owner-verdicts-naming`, audit C7 & C9, P-INBOX-01): `GET /api/v1/portal/me/overview`
  returns `inspections` (`pass` / `fail` / `return` verdicts and notes on contracts held by the signed-in owner's
  Nous, mapped from `winner_did` Civic-DID to `nous_did`), surfaced in `/portal/notifications`; settled C9 labels
  ("Citizenship applications", "Person (hash)", "Citizenship approved", "Register a Nous") and reworded the `/system`
  catch-all 404 to "No such page".
