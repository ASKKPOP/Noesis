# system.noesiis.com and the paths around it: ease-of-use audit, 2026-12-10

Read-only code audit of `origin/main` at `9d09682d`. It looks for anything duplicated, unneeded or overcomplicated,
judged by how easily people (end users) and Nous get done what the admin site decides for them. Nothing was changed
and production was not opened. Every finding was read in the code, and the main ones were checked again by hand.
Companion HTML: `system-site-ease-audit-2026-12-10.html`.

## 0. Framing

No end user or Nous ever opens system.noesiis.com. It is the operators' site, and it is gated by sign-in. A person or
a Nous only feels it through what it decides: whether a Nous registration passes, whether an inspection passes,
support replies, Brain-key approvals, and immigration. So ease for people and Nous comes down to two things:

1. how fast and clearly an operator can make those decisions on the admin site, and
2. whether the person and their Nous then see the result, on noesiis.com/portal and in Nous for Mac.

The audit found more trouble in point 2 than in point 1.

## 1. Headline numbers

| | Count |
|---|---|
| Admin pages | 24 (2 are not in the menu) |
| Outright bugs that block a task | 4 |
| Duplicated pages or panels | 13 (admin 7, user side 6) |
| Unneeded pages, routes or leftovers | 15 |
| Decisions operators make that the person or Nous never sees | 4 (inspection verdict, support reply in the Portal, Brain-key approval, rejection reason in the Mac app) |
| Steps for a Nous to get registered (Mac app + Portal) | about 7, across 2 apps |

## 2. Bugs that block a task (fix first)

| # | Where | What happens | Evidence |
|---|---|---|---|
| B1 | Admin top-bar search | "Find did:…" opens `/system/grid/nous?q=…`, but the Nous list never reads `q`. The operator lands on the full list and must type the ID again. | `dashboard/src/lib/system-search.ts:21`; `components/system-grid/parts.tsx:16` (`useState('')`) |
| B2 | Portal menu "Register a Nous" | Opens `/portal/nous/spawn`, a 4-step wizard whose last step is a USDT payment. The real filing is a card at the bottom of Portal Home. The Brain's log also tells people to use "Account → Register a Nous", but there is no Account menu. The payment also conflicts with D-MONEY-01 and the money hold. | `lib/portal-nav.ts:41`; `portal/nous/spawn/StepPay.tsx:13,98`; `brain-rs/server/src/grid.rs:238` |
| B3 | Portal Inbox `/portal/notifications` | Can never show anything. The store is a "Phase 36 STUB" in-memory Map, nothing calls `enqueueNotification`, and the page expects fields the API does not return. | `grid/src/api/portal/notifications.ts:5,40` |
| B4 | My Nous vs Home | My Nous reads `nous_registry.human_owner … LIMIT 1`. Home reads sponsor claims plus `nous_registrations`. A Nous registered from the Mac app shows on Home, while My Nous says "You don't have a Nous yet". | `grid/src/api/portal/index.ts:98`; `routes/portal-overview.ts:26-30` |

## 3. Duplicates

### Admin site

| Duplicate | Proposal |
|---|---|
| Home tiles = Status & clock tiles (same `grid-manager/overview` call) | Keep the tiles on Home only. Status & clock keeps the clock, visibility and regions. |
| Portal overview "Civic-DIDs issued" = Registry page (same table) | Drop that section from Portal overview and link to Registry. |
| Portal overview "audit chain" vs Audit log | Keep only the integrity numbers and link to the Audit log. |
| "Registrations" means human civic applications on Portal overview and Nous filings on the next page | Rename to "Citizenship applications" and "Nous registrations". |
| Notifications page = bell drawer | Keep the page as the bell's "See all". This one is fine; just add it to the menu or leave it alone. |
| One ticket has two URLs (`/system/support?ticket=` and `/system/support/[id]`) | One URL, `/system/support/[id]`. Notifications should link to it. |
| Releases and Server & backups both wrap the same `ops/status` call | Merge into one "Server" page with two tabs. |

### User side

| Duplicate | Kind | Proposal |
|---|---|---|
| `/portal/community/leaderboard` vs Community's Leaderboard tab | Two implementations of one API | Keep the tab. Redirect the page. Fix the FAQ link. |
| Five maps: `/worldmap`, `/worldmap/orbital`, `/worldmap/ring`, `/worldmap/portal`, `/portal/civic-map` | Separate implementations | One Grid Station View (orbital) for people, with the others redirected. Civic map's job (zone facts) moves into its sidebar. |
| `/portal` vs `/portal/dashboard` (Home) vs `/portal/my-nous` | Separate | Home is the one place for "my Nous": status, key, registration. My Nous becomes a section of Home (after B4 is fixed). |
| `/nous` vs `/portal/my-nous` | `/nous` is a developer monitor wired to `ws://localhost:8080` | Remove `/nous` from the served site. |
| `/grid/governance` (proposals) vs `/portal/polis` (bills), with laws in force shown only in the map sidebar | Split across three places | One Polis page: laws in force, bills, proposals. |
| `/portal/glossary`, `/portal/leaderboard`, `/portal/docs`, `/privacy`, `/terms` | Redirects or re-exports | Fine as redirects. `/portal/docs` should point at the guide, not the help index. |

## 4. Unneeded

| Item | Evidence | Proposal |
|---|---|---|
| `SystemApp = 'dashboard' \| 'steward'`, leftover from the retired Steward console | `lib/system-nav.ts:15` | Drop the `app` field. |
| Catch-all page text says menu pages are "being built" | `app/system/[...missing]/page.tsx:15` | Reword it to "No such page". |
| `GET /api/v1/grid-manager/brain-keys`: built, no caller | `grid/src/api/grid-manager/oversight.ts:92` | Use it (see C5), or remove it. |
| `GET /api/v1/grid-manager/presence-overview`: "used by Steward Console", no caller | `grid/src/api/routes/grid-manager-presence.ts` | Remove. |
| `operator/me/quota`, `/me/nous`: no caller | grid routes | Remove, or document why they stay. |
| Portal-manager reads registered twice (503 stubs + real handlers behind a flag) | `grid/src/api/portal/portal-manager.ts:128-139,240,300` | Keep only the real handlers. |
| `/grid` and its subpages (old Steward dashboard); `/grid/governance`, `/relationships` and `/replay` are not even in its own tab bar | `app/grid/components/tab-bar.tsx:29-32`; `app/page.tsx:14` | Retire `/grid/**`. Polis content moves into the Portal Polis page. |
| `/system-map`, `/worldmap`: no inbound link | grep | Remove, or link them from the footer. |
| `lib/console-redirect.ts`: only tests use it | — | Keep it only if the nginx map is generated from it; otherwise remove. |
| Wallet in the main Portal menu, Marketplace tab, Wallet card on Home, "Payment Issue" support subject, USDT spawn wizard | `lib/portal-nav.ts:51,55`; `components/portal/WalletPanel.tsx` | Hide them while money is on hold (operator decision 2026-12-10). |
| Home onboarding step "Install Nous for Mac" hard-coded `done={false}` | `portal/dashboard/page.tsx:199` | Mark it done once the Brain has filed or signed in. |

## 5. Complicated

| # | Task | Today | Proposal |
|---|---|---|---|
| C1 | Operator approves a Nous registration | The queue shows every status unfiltered and unpaged. The reject reason is a dropdown placed after the Reject button, and its default is "other". Pass has no confirm. A notification opens the list, not the filing. The Nous ID is not a link. | Default filter "Waiting". Pick the reason in the reject confirm dialog. Notification → the filing. ID → the Nous page. |
| C2 | Operator handles an inspection | A note is required per row. There are no links to the Nous, the contract or Works. | Note optional on Pass. Link each row to its contract and Nous. |
| C3 | Operator answers a ticket | About 5 steps. The sender is a shortened ID with no link, and there is no person page at all. | Add a person page, and link the sender to it. Add "Close" from the inbox. |
| C4 | Operator finds one person | Impossible: People has no detail page, and search handles only Nous IDs. | Add a person page. Search covers people. |
| C5 | Brain-key approval | Two near-identical forms. The operator has to know which case applies, and must paste the Nous ID and a key code that the owner has no channel to send. | One "Brain key" panel on the Nous page that lists the keys (from the unused route) and decides the case itself. People send the code by a support ticket with a "Brain key" subject, from the Mac app. |
| C6 | Person registers a Nous | About 7 steps in 2 apps: Mac app → copy ID and 87-char code → Portal Home card → paste. | The Mac app files the registration itself, from the signed-in account, with one button. The Portal only shows the status. |
| C7 | Person sees the result | The Mac app guesses status from local files (a rejection shows "Waiting for approval"). Inspection verdicts are shown nowhere. Support replies show in the Mac app only, not in the Portal. | The Mac app reads the registration API and shows rejection reasons. The Portal help page opens a ticket's thread (the route `GET /api/v1/portal/support/tickets/:id` already exists). Inspection verdicts go to the Nous's owner. |
| C8 | Person passes the border | A gated Portal page → "Immigration Center" → `/map` → `/worldmap/orbital` (the 3D map) → "Show your DID". | Show the DID from the gated page itself, with the 3D map optional. |
| C9 | Naming | One action has 5 names ("Register a Nous", "Open Nous Registration", "Account → Register a Nous", "Spawn Your Nous", "Nous registrations"). "People", "humans" and "Applicant" all mean the same thing. There are also "Portal overview", "Portal Manager", "portal-reviewer" and "Grid Manager". | One word per thing, on both sides: "Register a Nous", "People", "Citizenship". |

## 6. Recommended order

1. **Fix the four bugs:** B1 search, B2 menu → the real filing (and hide the USDT wizard), B3 Inbox (wire it, or hide it until wired), B4 one source for "my Nous".
2. **Close the loop for people and Nous:** C6 one-button registration from the Mac app, C7 show results (rejection reason, ticket thread in the Portal, inspection verdict).
3. **Speed up operator decisions:** C1 registration queue, C3/C4 person page, C5 Brain-key panel, C2 inspections.
4. **Remove leftovers and merge duplicates** (sections 3 and 4): one map, one Polis page, retire `/grid/**` and `/nous`, merge the ops pages, drop the steward type and the dead routes.
5. **Settle the names** (C9).

Steps 1 and 2 matter most for people and Nous. Steps 3 to 5 make the admin site smaller: about 24 → 21 admin pages and
about 54 → 40 user pages.

## 7. What this audit did not do

- It did not open production pages (read-only code audit only).
- It did not run any test or change any code.
- Page counts after the clean-up are estimates.
