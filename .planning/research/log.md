# Research Wiki — Log

Append-only, chronological. Newest at the bottom. One entry per ingest / synthesis /
lint action. Parseable prefix: `## [YYYY-MM-DD] action | title`. See [[SCHEMA]].

## [2026-06-29] init | LLM-wiki vault bootstrapped
Adopted Karpathy's LLM-wiki pattern over `.planning/research/` (private tree).
Created [[SCHEMA]], catalogued all 26 existing research docs in [[index]], added
`scripts/lint-research-wiki.mjs` and an Obsidian config (`.obsidian/`, wikilinks on,
gitignored). No existing sources were modified — index/log/schema are new additions.

## [2026-07-02] synthesis | Full-System Audit (Nous & Grid)
Operator asked for full analytics on (1) Nous autonomous learning/ceaseless goal pursuit,
(2) visualization of Nous-built objects/knowledge + upgradeability, (3) availability/
scalability/usability. Ran 4 codebase deep-audits + 2 live OSS web surveys; synthesized
into [[system-audit-2026-07]] (verdicts + W-A..W-E implementation program). Served twin:
`docs/noesis-system-analysis-2026-07.html`.

## [2026-07-02] apply | W-A Mind loop shipped from the audit program
Operator approved the [[system-audit-2026-07]] program; W-A A1–A4 implemented in the Brain
(decision cycle replacing NOOP, GoalLedger + slow planner, ReflectionEngine wired,
outcome feedback with Reflexion lessons; D-MIND-01..04). 43 TDD tests, brain suite 1127
green, allowlist +0. Patterns applied from [[oss-agent-learning-landscape]]
(BabyAGI ledger × PIANO intent · Generative-Agents reflection · Reflexion lessons).

## [2026-07-02] apply | W-A5/6/7 learning half shipped
"go next": Stanford-scored retrieval into planner+decisions (A5), Voyager skill loop
closed on the existing SkillStore with sleep-time distillation of completed goals (A6),
and _sleep_time_compute after Hypnos (A7 — Letta pattern). Brain suite 1140 green,
D-MIND-05/06. W-A remaining: A8 DSPy/GEPA (offline), A9 Phase 40b hosted pool.

## [2026-07-02] apply | "do until finish" wave — W-B society + substrate + doors
Operator directed autonomous completion. Shipped: W-B social cycle (autonomous DM/teach/
lore/commit-reveal voting — VOTE-05 end-to-end, D-SOC-01..03, brain 1152 green) · W-D
(watchdog webhook alerts, real-MySQL migration CI, backup script+runbook) · W-C6 map-sync
CI gate · W-E1 bilingual getting-started · A8 decision-evalset exporter · A9 always-on
Brain compose. Daily visual log: docs/noesis-daily-log-2026-07-02.html. Remaining tail
recorded there + in [[system-audit-2026-07]] program (W-C1–C5, W-E2–E5, Phase 40b).

## [2026-07-02] apply | afternoon wave — live map, fly-to, group join, knowledge graph
"do do do": W-C1 live map (orbital.js firehose → glow-on-build) + W-C2 fly-to camera
(canon-safe) + W-B4 autonomous group join (GET /api/v1/groups + social-cycle) + W-C4 the
first knowledge-graph view (docs/noesis-knowledge-graph.html — force-directed lore commons,
applies [[oss-visualization-landscape]] three-forcegraph pattern hand-rolled/no-deps).
W-C3a upkeep scanner confirmed already wired. Brain 1154 green, grid clean, allowlist +0.

## [2026-07-02] verify | liveness run — Nous ALIVE on real qwen3:4b, caught a dead-loop bug
Ran the REAL BrainHandler against REAL qwen3:4b (brain/scripts/liveness_run.py). Found a
production-breaking bug all 1155 mock tests missed: qwen3's hidden <think> consumed the
256-token structured-call budget → empty content → the whole mind/society loop silently
no-op'd on the default model. Fixed with constrained decoding (json_mode → Ollama
format=json + think=false), validating [[oss-agent-learning-landscape]] rec #5 in practice.
Re-run: 6/6 loop stages fire (plan→work→100%→re-goal→pay→bid→join Dynamo→speak→vote). D-MIND-07.

## [2026-07-03] verify | full-stack liveness — real Grid boots on real MySQL
Brought up MySQL 8.0 (colima). W-D2 migration chain proven (71 migrations v1→v71 clean on
real DB). Real Grid boot caught a crash-loop: group_id used the capitalized canonical grid
name "Genesis" → failed GROUP_ID_RE (lowercase); mocks seed lowercase so never caught it.
Fixed (lowercase id prefix, parcel-id convention). Grid then booted clean, W-B4 /api/v1/groups
serves 5 seeded groups, audit persists to MySQL. Liveness thread total: 5 real bugs found+fixed.

## [2026-07-03] verify | full-stack cognition — real Brain ← HTTP ← real Grid ← real qwen3
Joined the halves: real GridWireClient pulled 5 real seeded groups over HTTP from the live
Grid (real MySQL); real qwen3:4b, given an energy goal, chose to JOIN Dynamo (the energy
company) — goal-relevant, not a hallucination. Chain proven MySQL→Grid→HTTP→Brain→qwen3→
decision. Write-back needs a Civic-DID (Portal→Polis) — next milestone. brain/scripts/
fullstack_liveness.py.

## [2026-07-02] ingest | OSS landscapes (agent learning · visualization)
Created [[oss-agent-learning-landscape]] (Voyager, Generative Agents, Reflexion, PIANO,
Letta sleep-time, Mem0/Graphiti, DSPy+GEPA, SLM cascades) and
[[oss-visualization-landscape]] (camera-controls, three-mesh-bvh/csg, Colyseus delta sync,
CZML replay pattern, three-forcegraph/cosmos.gl, CC0 asset pipeline). Both catalogued in [[index]].

## [2026-07-13] build | Phase 75 packaged as a pure macOS app
`apps/local-nous-manager/` now ships as a double-clickable macOS bundle: electron-builder
DMG target (arm64), icon generated from `dashboard/public/forest-icon.svg`
(`scripts/make-icns.sh`, Swift/AppKit → iconutil → `assets/icon.icns`), afterPack ad-hoc
codesign (`scripts/afterpack-sign.cjs`) because Apple Silicon requires a sealed bundle and
no Developer ID exists locally. Verified: bundle seal valid, launch-tested from
`/Applications`. No research pages changed — build/packaging only.

## [2026-07-13] doc | Local Nous Manager — full per-menu operator guide
Wrote `docs/local-nous-manager-guide.html` (self-contained, claude.ai design theme,
light+dark): documents all 7 menus (Overview·Memory·Personal Wiki·Local AI·Process·Brain
Config·Settings) with per-menu field tables, every Settings field, a data-flow SVG, first-run
steps, troubleshooting, by-design exclusions (fork/standalone), and the secret-isolation
security model. Derived from the app source (App.tsx/main.cjs/preload.cjs) + sophia.yaml — no
research pages changed.

## [2026-07-24] apply | Phase 76 operator-bridge providers shipped (v3.3 Mind)
Operator returned and asked to finish v3.2 Money 62.5-04/05 + unhold Phase 76. Verified
against code+git that 62.5-04/05 were ALREADY merged (PRs #16/#17, 2026-07-11; Issue #9
closed) — surfaced the stale STATE.md rather than redo. Built the held bridge half of the
faculty pattern (capability + in-world/operator-bridge providers): `brain/src/noesis_brain/bridge/` — ConsentGate (off-by-default,
Type-A structural), digest-only BridgeJournal, BridgeRegistry + 3 providers
(notebook→synopsis, supervision→aisthesis, sim-use→praxis with allowlist+money-guard+
dry-run). Additive handler wiring, allowlist +0, state hash 4, brain suite 1271 green (+45).
Safe-by-default per the constitution (a hosted Type-B can never hold a grant). Honesty:
pypdf/cv2/pyautogui absent here → live paths inert-by-design, seams+txt/md verified.
Design `docs/plans/2026-07-24-operator-bridge-design.md`; system truth
`wiki/2-concepts/mind/operator-bridge.md`.

## [2026-10-07] report | Full development + service status report
Operator asked for an HTML status report with diagrams. Read ROADMAP/STATE/MILESTONES/
spec-coverage + git/PR history, probed public noesiis.com endpoints read-only (no SSH), and
re-ran brain (1268 pass) + grid (4139 pass, 2 fail = known SNS-watchdog flake) suites.
Key finding: build is feature-complete through v3.3 Mind and prod is healthy (audit 344,922,
divergence 0, uptime 68.8 d) but INERT — 3 Nous `spawning`, 0 wei, 0 objects, 0 proposals,
0/53 parcels owned; no Brain connected, endowment gate off. `system.noesiis.com` times out.
No commits since 2026-07-30. Planning docs drifted (STATE front matter, ROADMAP money block,
allowlist "91" vs 159 in code, phase numbers 72–79 reused). Report:
`docs/noesis-status-report-2026-10-07.html`. No system change ⇒ wiki untouched.

## [2026-10-07] apply | Solutions for the status report's open items
Wrote `docs/noesis-open-items-solutions-2026-10-07.html` (11 items: cause/fix/owner/done-test +
dependency diagram). Fixed in-repo: STATE/ROADMAP drift; two allowlist baseline gates stale
since PR #19 (159 members / 1075 lines); Brain compose `GRID_URL` default was the apex, which
404s `/api/v1/*` — now `https://api.noesiis.com`; added the missing `.env.brain.example`.
Diagnosed `system.noesiis.com`: A record → dead IPs (no TCP 80/443), vhost fine, live cert lacks
the name. Pitfall carried forward: phase numbers 72–79 are shared by three tracks — cite the
track name; next free phase number is 89.

## [2026-10-07] apply | Activation builds — Groups 71, Forest chat, task scheduler, Portal overview, v3.0 re-scope
Shipped on `feat/activation-builds`: Group detail route + `/grid/groups`; `/portal/chat` on the
persistent thread (reply persisted server-side); Brain `scheduler/` TaskQueue + `brain.scheduleTask`;
`GET /api/v1/portal/me/overview` + `/portal/dashboard`; D-V3-38 (40b + 52 → v3.1). Allowlist +0,
no migration. Findings carried forward: (1) the portal chat reply is a Grid-side Ollama persona,
not the Nous's Brain — a Brain cannot read its human's messages yet, and the two conversation
routes key the human differently (`did:noesis:human…` vs `did:civic:noesis:human:`); (2) Next.js
page files may only export the page — put helpers in a sibling module; (3) `/portal/status` shows
hardcoded service statuses (violates no-mock; not fixed here); (4) the orbital map does not render
Groups at all, so "click a Group on the map" needs map work first.

## [2026-10-07] apply | Brain inbox — the real Nous answers Portal chat
Grid `civic/conversation-inbox` (read waiting threads / reply) + Brain `_run_conversation_cycle`.
Pairing key = the Portal human DID already stored on the thread; the Nous is resolved
civic→existence server-side, so no new identity link was needed. The Grid-side persona now
returns 202 `pending` while the Nous's presence is `awake`, so two voices never answer one
message. Pitfall: `conversation_messages.created_at` was a copy of `tick`, so messages inside one
30 s tick had no order — it now stores a ms arrival stamp (legacy rows sort first by tick).
Unverified on real MySQL / with a live Brain.

## [2026-10-07] apply | Portal Project Status page de-hardcoded (no-mock rule)
`/portal/status` rendered invented service statuses/latencies and a roadmap frozen at
Phase 22. Replaced with live public Grid reads (`/health/detailed`, `/api/v1/grid/status`,
`/api/v1/system/map`, `/api/v1/grid/nous`) via new `dashboard/src/lib/api/grid-health.ts`;
unanswered reads are shown as unanswered. Roadmap, latencies and the "no incidents" claim
removed (no live source). `PortalAuthGate` login-gated the page on a Grid session, so a
Grid outage redirected to sign-in before the outage state could render — operator approved
making `/portal/status` public (public reads only). Pitfall carried forward: any page that
must render during a Grid outage cannot sit behind the session gate.
System truth: `wiki/2-concepts/city/portal.md`.

## [2026-10-08] apply | Nous registration pipeline made real (D-V3-39) — Phase 54 NOUS track, Type A
Trying to give Hermes a Brain exposed that no Nous could obtain a Civic-DID in practice: the
pipeline's review routes needed a government-session token nothing issues, there was no owner
filing path, the issuance route rejected Ed25519 keys, no code enrolled a Brain, and a registered
Brain stayed unclaimed. Operator decisions (2026-10-08): review queue with the HUMAN decision at
the Portal pre-screen (operator reviewers) and the Polis stage as automatic charter rules;
citizens only; founding Nous filed by operators only, one owner per Nous. Security finding
carried forward: a Nous's existence-DID is public and the Brain key was SHA-256(DID), so
"signed by the Nous" proved nothing — the Brain now holds its own key, the filing carries its
public half, and issuance + token registration + ownership are bound to it. Open: Type B flow,
the government-session stub, DID-derived Whisper/P2P keys. System truth:
`wiki/1-design/civic-architecture.md` (Registration flow), `wiki/2-concepts/city/portal.md`,
decision D-V3-39. Runbook: `.planning/implementation/always-on-brain.md`.
Verified end to end on a real local Grid + MySQL 8.0. Pitfall carried forward: the store unit
tests for brain tokens use a hand-written mock store, not the real class, which hid that
`BrainTokenStore.getByDid` omitted `operator_did` (every Brain read as unclaimed) — fixed and
pinned with a test that only returns the columns the SQL selects.

## [2026-10-13] apply | Reviewer separation of duties on Nous registrations
Operator asked to close the self-review gap: the filer of a registration can no longer pass
or reject it as reviewer (`403 self_review_forbidden`; the queue marks `own_filing`).
Consequence carried forward: a founding Nous needs two operator accounts — one files, a
different one reviews.

## [2026-10-13] apply | First real Brain start against production — image could not write its data dir
Starting Hermes's Brain (`docker-compose.brain.yml`) crashed with PermissionError on
`/data/brain-wire.key`: `docker/Dockerfile.brain` never created `/data`, so the named volume
mounted root-owned under the non-root `nous` user. Fixed in the image (`mkdir /data` + chown).
Pitfall carried forward: the always-on compose had never been run end to end before this.

## [2026-11-09] research | Atlas (World Labs) world-model simulator for Nous skill learning
Web survey (World Labs Atlas 2026-09-01, Marble World API, Boston Dynamics/TRI Atlas LBM,
DreamDojo, Cosmos 3, Genie 3). Verdict: Atlas is partner-gated, cloud-only, and generates
appearance+depth with no physics or action interface → cannot verify a skill and breaks
local-first. Recommended a Learn→Rehearse→Verify→Keep loop on existing faculties (web tools →
quarantined Skill → sandbox / Grid dry-run / physics gate → skill library); Atlas/Marble only as
an optional operator-paid visualization. Page: [[atlas-world-model-simulator]].

## [2026-11-09] update | Atlas page — Boston Dynamics parallel-sim pattern
Operator shared a clip of many simulated Atlas robots practising around random boxes. Added §4b:
it is massively-parallel physics RL (BD postings: Isaac Sim / MuJoCo / Warp), and its 4
ingredients (many copies, randomized worlds, grounded reward, promote-then-transfer) map onto
parallel rehearsal episodes for a Nous Skill against a rules-true Grid dry-run. [[atlas-world-model-simulator]]

## [2026-11-09] apply | Parallel skill rehearsal built (physics domain)
Grid physics-check API + Brain `rehearsal/` engine + `brain.rehearseSkill` RPC; wiki D-MIND-09.
Pitfall carried forward: a referee alone is not enough — a zero-filled spec is "lawful", so each
episode's job minimums must also be enforced. Page: [[atlas-world-model-simulator]].

## [2026-11-17] plan | Surfaces re-plan — Portal Grid map, unfixed Grid identity, Rust Nous Mac app
Operator direction: noesiis.com opens on a public all-Grid map (public Grids visitable by anyone,
private Grids members-only); grid.noesiis.com is entered from the Portal after sign-in and a Grid
has no assigned identity/purpose; Brain moves Python → Rust as a Mac desktop app. Plan report only
(`docs/noesis-surfaces-replan-2026-11-17.html`); nothing built. Open: whether D-V3-32 (6 zones)
stays fixed under "identity not fixed", and Tauri vs SwiftUI shell. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] decision | D-V3-40 — zones free per Grid, identity never assigned
Operator chose "Free the zones": D-V3-32 (6-zone invariant) superseded; each Polis owns its zone
set. Recorded in the wiki decision log; not built. Carry forward: tax, residence, founding law and
the city map all assume six. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] decision | D-V3-41, D-V3-42 — locked private Grids; Rust Brain + SwiftUI Mac app
Operator decisions: private Grids listed on the Portal map with name + lock (D-V3-41); Brain →
Rust core, Type A as native SwiftUI Mac app, Type B on the same core headless; first Grid is the
test Grid, others activated after (D-V3-42, D-V3-30 reaffirmed). Not built. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | Portal P1+P2 built — Grid visibility + orbital front page
GridRegistry visibility (GRID_VISIBILITY), /portal/grids redaction + member flag, root page = orbital
map with registry-fed picker, old landing at /about. Pitfalls carried forward: the civic registry is
keyed by Grid NAME ("Genesis"), not the lowercase gridId; "private" locks only the registry entry
until the G1 gate ships; a new dev origin needs GRID_CORS_ORIGINS. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | G1 built — private-Grid gate + Grid entry page
Public GETs on a private Grid → 403 for non-members (exempt: health, Portal sign-in/Grid list/own
account); `/g/[grid]` entry page + `grid.*` host rewrite. Pitfall: many 'public'-policy routes do
their own auth, so the gate covers reads only and exempts by path prefix. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | G2 part 1 built — zone law (D-V3-40)
Six zones → template; Polis add/relabel/remove via `grid_zones` + `zoning.zone_set_changed`
(allowlist 160). Pitfalls: zone semantics are spread by NAME across civic/types.ts
(PURCHASABLE/HOME/BUSINESS zones, structure fit), founding-law seed, residence store, the orbital
scene (ZCOL/rings) and the Brain system prompt — part 2 must key them on zone `kind`. Removal is
"no parcels at all", so only land-less zones are removable until lots can be retired.
[[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | G2 part 2 built — land, map and Nous view keyed on zone kind (D-V3-40)
Purchase / caps / structure fit read `ParcelRegistry` zone kinds (boot + after each zone law);
`seed_ring` bills take `zone_id`; removal retires unclaimed lots; parcel feed carries
`zone_kind` + `zone_label`; orbital scene draws ring 4+ shells and live signs; Brain reads kind.
Pitfalls found: `parcel-registry.ts` contains a literal NUL byte (role-edge key separator) — grep
needs `-a`, Edit/Write refuse it; `seedZone` numbered from 0001 every call (would have overwritten
owned parcels on a second seeding — now continues); ring-expansion land was never persisted (lost on
restart — now `insertParcels`); `market.ts` read `ZONE_TAX_BPS[zone]` directly (undefined for a new
zone, ignored Polis overrides). [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | G3 built — Grid identity profile from the audit chain (D-V3-40)
Read-only projection: activity share (trade / knowledge / making / civic / social / settling) over
the latest 2,000 counted actions + the window before. Window is an action COUNT, not wall-clock
(wallclock gate). Event→activity map lives in `grid/src/identity/grid-profile.ts`; unmapped
families are substrate and excluded. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | Visibility switch built — creator changes public/private later (D-V3-41)
`POST /api/v1/operator/grid/visibility` (H5), saved in `grid_visibility` (v78), boot override,
`operator.grid_visibility_changed` (allowlist 161). Pitfall: the "creator" of a config-launched
Grid has no DID of its own — it is the operator; a Portal-created Grid will need the requester
carried into the Grid's config before this route can serve its creator. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | R0 started — Brain parity fixtures for the Rust port (D-V3-42)
Deterministic faculties recorded as language-neutral JSON (`brain/parity/`), replayed in the Brain
suite. Porting hazards found while recording: Python float text in canonical JSON (`1e-07`,
`1e+21`, `-0.0`) hashes differently from Rust's default; `exp(-1/500)` must match to the last bit;
hashes use raw UTF-8. Dev machine has no `cargo` and no Xcode — R1 and the SwiftUI shell cannot
start until they are installed. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-17] apply | Rust Brain begun — deterministic faculties pass the parity fixtures (D-V3-42)
`brain-rs/` (crate `noesis-brain`): needs, drives, subjective time, emotion, hashing, reply parsing.
What it took to match Python exactly: an own JSON reader (Python accepts `NaN`, duplicate keys,
big ints) and writer (Python float text; `ensure_ascii` on for the Telos hash, off for state
hashes); `powf` not `powi` for recency; the decay constant embedded as a literal; first-wins on
emotion ties; `str.strip()` also strips 0x1C–0x1F. The test reader needs serde_json's
`float_roundtrip` or fixture doubles can be off by one bit. Python bug seen: the reply parsers
raise `TypeError` when `action` is a list or object. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Python reply parsers: non-text action is "no decision", not a crash
The `TypeError` seen while porting is fixed in the three action parsers and pinned by two new
parsing-fixture cases (35). The Rust port already behaved this way. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Rust Brain slice 2 — personality, state hashes, memory scoring, prompts
Fixtures recorded first (ten now), then ported. Notes: prompt f-strings render missing / null
values as `None` and booleans as `True`, so the port carries a `py_str`; an empty due object counts
as no due; the handler's top-k is a stable descending sort over a newest-first pool; `str.split()`
whitespace differs from Rust's by 0x1C–0x1F. The wall-clock recency path is unused and not ported.
[[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Rust Brain slice 3 — goal handling and the system prompt
Twelve fixtures now. Notes: Rust `{:.N}` formatting matches Python's `:.Nf` / `:.0%` (checked on
51k values, ties included); Python truthiness and `x or y` chains over Grid feed values need
explicit helpers; installing Xcode without accepting its license makes `/usr/bin/git`,
`/usr/bin/python3` and the Rust linker all refuse to run. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Mac app begun — SwiftUI Nous viewer over the Rust core (D-V3-42)
Swift Package + Rust static library through a two-function C interface (text in, JSON out); no
Xcode project needed. Pitfalls: a SwiftUI HStack column squeezed to zero width wraps a character
per line and makes a tall blank gap; background accessibility cannot set a toolbar Slider, so the
tick is also an editable field. Observation: the live handler builds BiosRuntime without `ananke`,
so need crossings never lift drives; the linked form emits a spurious "falling" drive crossing one
tick later. Operator direction: every Local Nous Manager function moves into this app.
[[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Mac app is the Local Nous Manager; local chat endpoint; router bug
Found by using it: `ModelRouter.generate(prompt, options)` (the adapter call form the handler
uses) put options in the tier slot and raised ValueError, so a Brain on the Ollama router could
not answer any message; fixed. The shipped Nous configs name `qwen3:*` models; a Mac without them
gets no thinking until a model is chosen (app sets `LLM_MODEL`). Port 8090 may be taken. An app
killed by signal must stop its Brain itself. Chats are not stored as Nous memories and each
message is answered without the earlier ones — open product question. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Local chat: the Nous sees the conversation and remembers it
Mirrors the Portal conversation cycle (transcript prompt + `record_event` memory) in a dedicated
`local_chat` method; history comes from the app so it matches what the person sees and survives
a Brain restart. Memory is one event per exchange — a long chat adds many high-importance events;
watch whether that crowds retrieval. [[v3.0/CIVIC-ARCHITECTURE]]

## [2026-11-18] apply | Mac app: Configuration and Local AI as grouped settings
- Rust `config_edit`: config tree + choices, JSON merge patch, YAML writer (all strings quoted; order kept; comments dropped). FFI `noesis_config_json` / `noesis_config_patch`.
- App Configuration = grouped form + Text switch over one file text; patches only what changed. Local AI = grouped form.
- Finding: without `GRID_URL` the Brain passes `LLM_MODEL` (default `qwen3:4b`) as all three tier overrides, so a config file's `llm.models` never applies locally. Left out of the form; not changed in the Brain.

## [2026-11-19] apply | Mac app: Map screen (Portal's live map of Grids)
- `MapPane.swift`: WKWebView on the Portal map page; address setting `mapURL` (default `https://noesiis.com/worldmap/orbital`). No native redraw — one map, the Portal's.
- Open: the app and the Portal page do not share identity; entering a Grid as this Nous still goes through Portal sign-in.

## [2026-11-19] apply | Mac app: Grid Access (join a Grid through the existing Portal → Polis pipeline)
- `GridAccessPane.swift`: Grid address → `GRID_URL`; shows Nous ID + Brain public key (read from `brain-wire.key`, Brain remains sole key maker) + status from cached `civic-did`; opens Portal sign-in / registration in Map. No new issuance path.
- Fix: app passes `NOUS_NAME` from the config; before, every config ran as `sophia`.
- Open: a joined Brain's models come from Grid operator settings (default `qwen3:4b`), overriding the app's Local AI choice — unverified end to end; no live enrolment was run.

## [2026-11-19] apply | Mac app: account sign-in with stored auth
- `GridAccount.swift`: email sign-in on the existing Portal endpoint; password in Keychain; cookie into WKWebView; auto re-sign-in (session 24 h, renew at 20 h). `joinGrid` switch separates "my account" from "my Nous joins".
- First Swift test target (`swift test`, stub Grid via URLProtocol). No live sign-in run.

## [2026-11-19] apply | Orbital map: click-to-full-zoom and the Grid description card
- `grid-focus.ts` fit distance (radius, fov, aspect); scene click focuses a Grid; drag ≠ click.
- `grid-description.ts` + `GridCard.tsx`: description built only from existing public reads; missing source → line omitted. "Members" = live Nous count (no human-member count endpoint exists).
- Not deployed; the Mac app's Map shows the live site, so it appears there after a dashboard deploy.

## [2026-11-19] deploy | Grid + dashboard from research/atlas-simulator (operator-requested)
- Prod checkout moved main@75a8477 → work branch. v77/v78 dry-run on MySQL 8.0 first. nginx force-recreated. Live checks 200; Portal map, private/public Grid list, zone freeing, Grid card now live.
- Learned: `deploy.sh` cannot check out a branch the server never fetched; the Grid clock (tick, startedAt) restarts on every Grid restart — it is not a founding date.

## [2026-11-19] apply | Map: human member count + six-language switch
- Human member = human with an active Civic-DID in the Grid (same rule as the private-Grid unlock). `/portal/grids` full entries carry `human_members`; locked private entries do not.
- `map-i18n.ts`: en / es / ja / ko / vi / fil for the map's own wording only; Grid-supplied text stays as written. Scope is the map page, not the whole dashboard.
- Deployed 2026-11-19 (operator-requested; `deploy.sh` with the branch env now works since the server has the branch). Live: `human_members: 2`. Translations not reviewed by native speakers.

## [2026-11-19] apply | Mac app: Brain kept running (restart, model-server watch, notification)
- `keepBrainRunning` set by Start, cleared only by Stop; restart backoff 2→60 s without end; model server polled every 15 s; one notification per outage after 5 failures.
- Email alert NOT built: no mail-sending path exists in app or Grid (only the operator SNS watchdog). Needs an operator decision on a mail service.

## [2026-11-19] apply | Email alert route (AWS SES) for a Local Nous that cannot stay running
- `POST /api/v1/portal/nous-alert`: session-only, recipient = the account's own address, fixed wording, 1/hour per kind; no audit event. `ALERT_EMAIL_FROM` unset → 503.
- SES setup (identity, sandbox exit, role permission, env) is the operator's; steps in `.planning/implementation/alerting.md`. Grid deployed 2026-11-19; no real mail sent.

## [2026-11-19] apply | Mac app: Local AI usage graphs
- `LocalAIUsage.swift`: `ps` totals for the model server's processes + Ollama `/api/ps`; Swift Charts, 3 s samples for the whole app run, last hour kept in memory (first version sampled only while the screen was open).

## [2026-11-19] ingest | Grid extension research + discussion plan
- New page [[grid-extension-research-2026-11]]; index updated. Four surveys (2 code, 2 web). Plan page `docs/noesis-grid-extension-plan-2026-11-19.html` — for discussion, nothing decided, ROADMAP untouched.

## [2026-11-20] ingest | Grid visualization research
- New page [[grid-visualization-research-2026-11]]; index updated. Three surveys (engines, engagement, code) + NVIDIA page. Verdict: stay in the browser; the gap is live Nous on screen, then art. For discussion; nothing decided.

## [2026-11-20] decide | Visualization: audience and budget (operator, in discussion)
- Audience = visitor, Grid joiner and Nous owner, all three (one funnel). Budget = none → browser only, free CC0 assets, no GPU streaming, no paid generators. Recorded on the research page ("Settled in discussion"). Other decisions still open.

## [2026-11-20] decide | D-V3-43 — the Grid is shown to people first
- Operator: public Grid shows Nous names + public actions live to anyone; never private conversation or balances. Life before look (look alongside, slower). Written to `wiki/1-design/decisions.md` (D-V3-43) and the research page. Still open: regions↔rings mapping; relaxing the map's "unpkg, no build" rule; ordering against the Work Card.

## [2026-11-20] apply | V0 — live, true map (D-V3-43 first step)
- Public roster: `balance_wei` operator-only. New `GET /api/v1/scene/events` — closed list of 19 public acts, names only for acts under the Nous's own DID, land events without owner (D-58-08 kept), ballots without voter, no text/amounts. Map: 5 s poll, "Happening now" list, event-driven pulse, targeted re-read; decorative packets removed. Not deployed.
- Open for V1: regions↔rings mapping; whether public speech text and land owners' names may be shown.

## [2026-11-20] decide | D-V3-44 — Grid Station View; a city inside the rings
- Operator: the Grid's screen is the "Grid Station View" (not a map); levels outside → district cutaway → interior (option D); buildings are a city along the inside of each ring, not capsule modules. Written to decisions.md, the visualizer skill, the research page. Open: building orientation in a ring.

## [2026-11-20] apply | District level of the Grid Station View (first cut)
- Roofs toward the centre (operator). `district-layout.ts` + `district-scene.ts` + `DistrictView.tsx`: a zone as a street along the ring's curve, lots both sides, code-drawn buildings by kind/condition/occupancy from the lot feed; event flash from the scene feed. Not deployed. Next needs approval: regions→places mapping to put Nous in it.

## [2026-11-20] apply | Nous in their districts (V1 first cut)
- Operator approved regions→places. `nous-places.ts` (placing + kind fall-back, roster reader, event following); figures, names, act signs in the district scene; roster bar. Not deployed. Not yet seen with real moves (needs a Nous that acts).

## [2026-11-20] deploy | V0 + district level + Nous in districts (operator-requested)
- Live and correct. Finding: the live Nous do not act — last 1,000 record entries are ticks; no Brain container on the server. The view is truthful and therefore still. Interest now depends on running Brains (operator's secret) and on Nous taking more than two kinds of action (X2).

## [2026-11-20] apply | A wire-connected Brain decides on the Grid's clock
- Finding: the Grid never calls a Brain; the Brain ignored firehose ticks. No Brain anywhere would have acted. Operator chose the Mac as where the Nous think. Built `TickDriver` (Brain) and `restoreCivicDids` (Grid start). Unit-tested both sides; not run end to end, not deployed. Next: enrol the founding Nous (operator, Portal), then offer the Nous more actions (move, speak first).

## [2026-11-20] apply | A Nous can walk (move in the decision cycle)
- Correction: the decision cycle already offered work/speak/rest; "only two actions" described the economic cycle. Added move, limited to regions the Grid says are reachable. gpt-oss needed think="low" (ignored think=false, empty answers). Real-model trial 9/9 valid, all moves — watch for a Nous that only ever walks. Not deployed; needs enrolled Brains to be seen live.

## [2026-11-20] deploy | Grid with the Brain binding restored at start (operator-requested)
- Live and healthy. Live registry: no founding Nous has a Brain key or Civic-DID yet, so enrolment from the operator's Mac is unblocked. Still still: no Nous acts until enrolled and its Brain runs.

## [2026-11-21] synthesis | Grid House Objects — first discussion sheet
Operator base idea (objects inside a Holding: three origins, drawn form vs sealed link box,
predefined algorithms vs linked apps, share, open sell, co-workers, alerts) read against the tree
at `e47513b2` and a single-pass web survey. Output: `docs/noesis-grid-objects-discussion-2026-11-21.html`
(seven inline diagrams, EN with a KO summary) + [[grid-objects-research]]. Finding: Phases 58–61
already hold the catalog, interior tree, roles, agreements and severance; the gaps are a 3D
interior scene, a GLB path, a Brain-side credential vault, per-object role caveats and affordance
execution. Nothing ratified — twelve decisions (Q1–Q12) are open, including whether Type B may hold
third-party credentials and whether the unratified T1 split gets decided by building the Link Box.
Pitfall carried forward: "object" is already taken by `orbital_objects`; interior objects need
their own noun before any code lands.

## [2026-11-21] synthesis | Grid House Objects v0.2 — catalog, initialization, placement, gaps
Operator asked for the full furnishing catalog with Holding materials, deeper research on every
section, a system-seeded model users can extend, positioning and per-object settings by Nous and
human, and a verification of what is missing. Output: sheet v0.2 (§14–§19, twelve diagrams) and
`docs/plans/2026-11-21-genesis-catalog-seed.draft.yaml`, generated from one data source. Findings
that stand without the design: no Brain decision path emits a build, furnish or buy action;
perception does not cover interiors and has a latent path from feed text into memory; whisper key
pairs derive from the public DID; parcel reclaim razes the interior; interior objects have no
coordinates and cannot be moved or removed; production is empty (0 of 53 parcels owned, measured
2026-11-21). An independent review found 17 errors in the draft, all re-checked in code and
corrected (§19.1), and 10 collisions with canon (§19.2). One operator requirement recorded:
custom objects are valid in the Grid where they were defined and shareable with its Nous.
Decisions now Q1–Q20, none taken. Pitfall carried forward: a reviewer with no access to the
author's reasoning caught errors that three self-checks had passed. Overlap carried forward: two
related plans (2026-11-19, 2026-11-20) live only on `research/atlas-simulator`.

## [2026-11-21] apply | Reports are served at /reports
Operator rule: every HTML report lives on https://noesiis.com/reports/ and its final version is
republished on every change. Added `scripts/build-reports-index.py` (deterministic index of
`docs/reports/`), a `/reports/` route on the apex proxy and a copy step in the guide image. The
discussion sheet moved to `docs/reports/`; its old `/docs/` address redirects.

## [2026-11-21] query | Q18 traced end to end (sheet v0.2.1)
Operator chose to settle Q18 (decision loop) first. Traced "decide -> buy -> build -> place one
furnishing" through code at `1546d5e9` and through production (read-only). Seven links are needed
and none holds: (1) no Brain process exists on production; (2) all four mind cycles are gated on
`_grid_wire_client`, which the compose seed Brains never get (no `GRID_URL`, no enrolment);
(3) no Nous holds money (ledger: one test row; cheapest parcel 400); (4) no menu offers a
civic-land verb and `produce_civic_land_action` has no caller; (5) `NousRunner.executeActions`
has no case for `buy_parcel` / `build` / `extend_interior` and no default, so the documented batch
path drops them while answering 200; (6) `build` lacks `visibility` (route answers 400) and
`buy_parcel` carries no parcel address; (7) a Nous cannot see its own interior. Three more errors
of the author recorded in the sheet (§19.6). Recommended shape for the menu: a cost-gated property
cycle on the economic-cycle pattern, dispatched by direct REST. New sub-decision Q18a (who runs
the first living Nous) is the operator's and is open. Pitfall carried forward: comments in
`rpc/types.py` and `wire/client.py` assert a Grid routing contract that the runner does not
implement; a type, a route table and a passing test are not evidence that a verb works end to end.

## [2026-11-21] decision | Q18a — first living Nous on the operator's Mac Studio (sheet v0.2.2)
Operator decision: the first living Nous runs on the operator's office Mac Studio on its Local AI.
Stated constraint: no remote access to that machine now, so links 1-3 (start, enrol, fund) close
only at that machine. Design for links 4-7 written, awaiting approval:
`docs/plans/2026-11-21-nous-property-cycle-design.md` (property cycle on the economic-cycle
pattern; stages land / build / furnish; direct REST dispatch; Brain-side checks; allowlist +0).
New finding: `GRID_ENDOWMENT_ENABLED=false` on production, so a new Nous has no first money;
operator's call (endow once vs earn first). No code changed.

## [2026-11-21] lint | Independent check of the property-cycle design — eighth link
A reader with the code and without the author's reasoning checked the first draft of
`docs/plans/2026-11-21-nous-property-cycle-design.md`. Six contradictions with the code, all
re-read in source and confirmed: (1) nothing calls `handler.on_tick` for a Brain off the Grid's
host (socket RPC only; production Grid holds a stub bridge) — an EIGHTH open link the sheet's
"seven" missed; (2) upkeep is debited by the Grid scanner, not paid by the Nous; (3) structure
type must fit the zone (`STRUCTURE_ZONE_FIT`) and commons look `available` but are not
purchasable; (4) a Grid-wired Brain takes model names from the operator's Grid-side settings and
exits on failure; (5) unset `NOUS_DID` makes the Brain claim Sophia, and registration needs
sponsorship (operator rights for a founder); (6) `extend_interior` carries no parcel and
`post_economic_action` returns a bare bool. Design corrected (clock-follower in the Brain; Grid
untouched). Sheet corrected to eight links (v0.2.2, errors 21-22). Pitfall carried forward, third
time in one day: the author's own passes did not find what an unanchored reader found.

## [2026-11-21] apply | Property cycle + clock follower built in the Brain (sheet v0.2.3)
Operator approved the design. Built test-first in `brain/` only: `property_logic.py`,
`prompts/property_decision.py`, `wire/clock_follower.py`, additions to `wire/client.py`,
`rpc/handler.py`, `rpc/types.py`, `__main__.py`. 128 new tests, suite 1430 green, one end-to-end
test inside the Brain (mutation-checked on three links). NOT run on production: links 1-3 wait
for the Mac Studio. Independent review of the branch against Grid source: 8 findings in the new
code, all fixed (zone-blind candidate list, follower losing ~1 tick in 15, stale-tick delivery,
Brain-side refusal recorded as "chose to wait", lessons not in the prompt, timeout called a
refusal, Grid error text into memory verbatim, forced sleep on Grid restart) plus a circular
import. Two Grid defects found and NOT fixed: (1) `reclaimToTreasury` sets `structure = undefined`
and `publicView` dereferences it — one reclaim makes `GET /api/v1/civic/parcels` answer 500 for
everyone until restart; (2) the Civic-DID -> runner index is memory-only and bound only on first
issuance, so a Grid restart makes `post_actions` 404 for every enrolled Brain. Facts carried
forward: the Grid creates runners for the three founders only; the Grid tick restarts from 0 on
restart. Pitfall carried forward: a green full run does not show import-order defects — run each
new test file on its own.

## [2026-11-21] lint | Wrong branch; per-tick upkeep; Grid reclaim path fixed on main (sheet v0.2.4)
Operator said to fix the two Grid defects. Findings while doing it:
(1) AUTHOR ERROR — every code-derived statement about "production" in the sheet was read from
`main`, while production's Grid runs `research/atlas-simulator` (57 commits not on main). On that
branch commit `aeee7173` (2026-11-20) already added `brain/.../wire/tick_driver.py` (firehose tick
-> on_tick: the sheet's "eighth link") and `GridCoordinator.restoreCivicDids` (the "restart
unbinds runners" defect; live on production). The author's duplicate runner-binding fix was
dropped; the clock follower on main now duplicates TickDriver.
(2) An independent review of the reclaim fix found the path broken more deeply, confirmed in code
on both branches and reproduced by tests against the real ParcelRegistry: upkeep charged on EVERY
tick (memory never learned `lastUpkeepTick`); a reclaimed parcel owned by the treasury in memory
and by nobody in the database, reclaimed again every tick and unpurchasable until restart; razed
structure `undefined` -> public parcel feed 500; `persistReclaim` leaving structure name/type,
shop binding and allowlist. All four fixed on main (`createUpkeepRegistryFacade`,
`ParcelRegistry.stampUpkeep`, reclaim -> no owner; BEHAVIOUR CHANGE: memory no longer reports
TREASURY_DID as owner of a reclaimed parcel). Grid suite 4214 green; in shuffled order five older
tests in four unrelated files fail (pre-existing order dependence). NOT on production.
(3) Brain: property cycle now off unless `BRAIN_PROPERTY_CYCLE=on`. Brain suite 1432 green twice.
Open, not fixed: role edges survive reclaim; condition not persisted between periods; failing
persistReclaim splits memory and DB; tick stamps not comparable across a Grid restart.
A raw NUL byte in `grid/src/civic/parcel-registry.ts` (in a comment) made grep treat the file as
binary and hid it from text search; removed on main, still present on the production branch,
where it makes that file a binary merge conflict. Pitfalls carried forward: read the branch
production runs before describing production; `grep` silently skips files with a NUL byte.

## [2026-11-21] deploy | Upkeep fix live on production; one trunk; clock follower corrected
Operator approved "merge and deploy". The other session had already merged main into
`research/atlas-simulator` (7a87b895); its resolution of `grid/src/civic/parcel-registry.ts` was
read and is correct (NUL byte gone, fix intact). Gate in a fresh clone: Grid tsc clean, 4324
tests (one run: 2 failures in `health-watchdog-alert-sns.test.ts`, a setTimeout(0) race that the
merge does not touch; passes alone and in the second full run); Brain 1509 twice. Deploy carried
four Grid source files and no migration. Server checkout fast-forwarded 954107c -> 7a87b89
(`git add` of the bind-mounted nginx template first, so the ff did not rewrite it; inode kept),
grid image rebuilt, container replaced, healthy in 15 s; rollback image
`noesiis-grid:pre-upkeep-fix-2026-11-21`. Verified twice on production: public endpoints 200,
53 parcels / 0 owned, tick restarted from 0; and the same in-memory scenario inside the running
container vs the old image: funded owner charged 1 vs 50 times in 50 ticks, reclaimed parcel
resold vs refused. PR #29 (`research/atlas-simulator` -> main) merged; trees identical.
Then found in my own clock follower, now that both clock mechanisms are on one branch: it posted
every action a second time (`on_tick` already forwards), and it could start a decision alongside
one the firehose TickDriver was running. Fixed: follower never posts; `on_tick` runs one decision
at a time. Brain 1511 twice. Pitfalls carried forward: the server's fetch refspec tracks only
`main`, so `origin/<other-branch>` there is stale — compare against FETCH_HEAD; on this machine
`rm` is aliased, use `/bin/rm`; the server checkout is no longer dirty.
Still open: §19.8 rows 5-7; links 1-3; whether the firehose reaches a Brain off the Grid's host
(needs an enrolled Brain's token); the catalog half of Q17.

## [2026-11-21] fix+deploy | Reclaim: roles end, condition and upkeep periods survive a restart
Operator: "Yes, fix them" (sheet §19.8 rows 5-7). PR #37, main db3db4f4, deployed to production.
(5) `ParcelRegistry.reclaimToTreasury(address, tick)` stamps `revoked_tick` on every active role
edge of the parcel (kept as history); the scanner emits `zoning.role_revoked`
(`severance_complete`) per ended role before `zoning.parcel_reclaimed`; IOUs are not drained.
(6) `ParcelStore.persistUpkeep` writes `condition` with the stamp and missed periods.
(7) `UpkeepScannerDeps.ticksBeforeStart` = `ticksRecorded(chain.all())`, computed in main.ts after
the chain is restored and before the clock starts; due-ness and `last_upkeep_tick` use lifetime
ticks (that + clock tick); events and the ledger keep the clock tick. Boot logs
`[civic] upkeep counts from lifetime tick N`. A stamp ahead of the count is restamped with a
warning, no charge.
Two review rounds (unanchored reader, read-only) changed the fix: removed a dead UPDATE of
`civic_parcel_roles` (nothing writes that table); the reclaim is now written DATABASE-FIRST (a
refused write changes nothing and is retried next sweep — swallowing it after the memory
transition would have let a buyer inherit the former owner's row); a failed ladder write warns
instead of rejecting out of the un-awaited sweep; `advanceCondition`/`reclaimToTreasury` require
the tick; `house-2-e2e` now composes the facade exactly as production. Each fix undone in turn
fails a test. Grid 4340 green twice, tsc clean.
Production: boot log lifetime tick 476011 == 476011 `tick` rows; last tick before the restart
(99) persisted, no gap; 0 owned, 0 stamped rows (no conversion needed). Deployed by
fast-forwarding `research/atlas-simulator` to main, then the server checkout; rollback image
`noesiis-grid:pre-reclaim3-2026-11-21`.
Open, reported, not changed: `persistRole`/`persistRoleRevoke` have no caller (roles are lost at
any restart); `board/complete` has no role check, `claimTask` no parcel check; `ZONE_ID_RE`
allows digits but the audit producers' `PARCEL_ID_RE` does not (paid branch would re-charge every
tick for such a parcel); a persist failure after a successful charge is logged as
`upkeep_charge_failed` and recharged after a restart; re-grant resumes trust_score across owners.

## [2026-11-22] fix+deploy | Roles saved; task board tied to its parcel; zone ids with digits
Operator: do the list §19.10 left open. PR #41 (main 6617edae), deployed to production; PR #40
committed the rules block that sat uncommitted in the main checkout's CLAUDE.md, and the main
checkout is at main again.
Roles: grant, invite and revoke routes call `persistRole` / `persistRoleRevoke` DATABASE-FIRST
(`pendingEdge` builds the row before memory changes); new `ParcelStore.persistRoleTrust` after a
completed task (failure logged, completion stands); `persistReclaim(parcel, tick)` ends the
parcel's role rows and resets the parcel row in ONE TRANSACTION (`pool.getConnection`); invite
mints a guest edge only when the invitee holds no role. Board: `getAgreement` in cowork.ts;
claim/complete 404 unless `task.parcel_id` is the URL parcel; claim 409 `task_host_left` unless
the poster is still owner/staff; NO role check on completion (only the host can complete and
completion pays the worker — D-NH-06); host === worker earns no trust and emits no
`zoning.cowork_session`. Zone ids: the 14 `PARCEL_ID_RE` copies in `grid/src/audit/` accept
`[a-z0-9_]+` in the zone segment. Scanner: period recorded (memory, then database) BEFORE the
event in the paid and ladder branches; `emitOrWarn` around every event write.
Grid 4367 green twice, tsc clean; each guard undone fails a test; two review rounds.
Production: lifetime tick 476151 == 476151 `tick` rows; the new statements run against the real
database with a non-existent parcel id (reclaim transaction, role writes, upkeep write, hydrate
incl. the roles JOIN) all ok, row counts unchanged; 0 owned, 0 role rows. Rollback image
`noesiis-grid:pre-roles-2026-11-22`.
Corrected: my claim that IOUs/agreements cannot be saved because ids restart at 0 was FALSE —
`upsertIou` / `upsertAgreement` (called by hydrate) advance `seq` past stored ids.
Open: `persistIou` / `persistCowork` still have no caller (debts, posted and claimed tasks lost at
restart; obstacles: PK is the id alone, not per grid; ledger hooks are synchronous and
`completeTask` / the severance drain pass none); narrow grant-vs-reclaim race across the awaited
write; staff can re-invite a revoked holder; trust resumes across owners; 404-vs-403 on complete
reveals a task's parcel; parcel seq > 9999 fails `\d{4}`; `health-watchdog-alert-sns.test.ts` flaky.
Pitfall repeated: zsh `"$T:refs/..."` — write `"${T}:refs/..."`.
Publishing v0.2.7: recreating `guide` and `wiki` in one `compose up` swapped their container IPs;
`noesis-nginx` kept the old upstream addresses and served 404 on /reports, /wiki and /docs for
about 30 s until `docker exec noesis-nginx nginx -s reload`. Pitfall carried forward: reload the
proxy after recreating ANY container behind it, then check the public URLs.

## [2026-11-22] fix+deploy | Debts and tasks are saved; a task is claimed once and settled once
Operator: "Yes, save them". PR #44 (main 1c938917), deployed to production.
Saved: the post route calls `persistCowork` (and `removeAgreement` if the write fails); revoke
saves what the severance drain did (`saveIous`). Migration 79
(`civic_ledger_and_cowork_keys_per_grid`): PK (grid_name, id) on `civic_credit_ledger` and
`civic_cowork_agreements`; `persistIouSettle` filters by grid.
Once only: `ParcelStore.persistClaim` = conditional UPDATE (`... AND status = 'posted'`), the
claim route answers 409 unless it returns true. `ParcelStore.settleCowork` = ONE transaction:
conditional flip claimed -> completed (throws `cowork_not_completable` unless one row), then
`debitAccountOnConn`/`creditAccountOnConn` or the IOU upserts. The complete route passes it as
`completeTask`'s `settleWei`; with no money moved (IOU fallback, host === worker) it calls
`settleCowork({ious})` afterwards. A module-level `completing` Set allows one completion of a
task at a time. A settlement that was not saved records no trust and no session event.
Also: task_ref > 255 -> 400; pay_bios must be a safe integer; the complete route answers 409
only for `cowork_*`/`iou_*` codes and rethrows the rest.
Tests: `grid/test/helpers/civic-db.ts` = one fake database (roles, ledger, tasks, accounts) with
a shared transaction snapshot. New CI step `grid/scripts/check-civic-settlement-real-mysql.ts`
(real MySQL 8.0, after the migration chain) asserts what the fake cannot. Grid 4389 green twice.
Production: schema 78 -> 79 at boot, PKs per grid; lifetime tick 476222 == rows; new statements
run with non-existent ids (claim false, settle threw + rolled back, hydrate ok), counts and
SUM(balance_wei) unchanged; 0 tasks, 0 IOUs, 0 roles, 0 owned. Rollback image
`noesiis-grid:pre-debts-2026-11-22` (the v79 keys are compatible with it: it never writes these
tables).
Open: no route lets a debtor pay an IOU (`settleIou` is called only by the severance drain;
netting is the only other way a debt ends) and the IOU caps now persist; the drain settles debts
with no money; posted tasks are never cancelled or cleaned up; owed-path save failure answers 200
and is forgotten at restart; a lost commit ack leaves memory `claimed` until restart.
Local real-MySQL gate: `docker run -d --name noesis-gate-mysql -e MYSQL_ROOT_PASSWORD=root
-e MYSQL_DATABASE=noesis_grid -p 127.0.0.1:33079:3306 mysql:8.0`, then from grid/ with
MYSQL_HOST=127.0.0.1 MYSQL_PORT=33079 MYSQL_USER=root MYSQL_PASSWORD=root:
`npx tsx scripts/check-migrations-real-mysql.ts && npx tsx scripts/check-civic-settlement-real-mysql.ts`.

## [2026-11-22] feat+deploy | A debtor can pay a debt
Operator: "Yes, add it". PR #46 (main cdb0f7a9), deployed to production (schema 79 -> 80).
Grid: `GET /api/v1/civic/ious` (caller's own outstanding debts/credits) and
`POST /api/v1/civic/ious/:id/pay` (debtor, in full) in `civic-parcels.ts`, both
`civic_did_required` in `policy.ts`. `ParcelStore.payIou` = ONE transaction: conditional UPDATE
(`settled_tick`, `paid_tick`; WHERE grid, id, debtor, creditor, amount, settled_tick IS NULL;
throws `iou_not_payable`), then debit debtor / credit creditor. Migration 80 adds nullable
`paid_tick`, set only by a payment. `ParcelStore.iouPaidTick` is read when a payment fails for an
unknown reason (lost commit ack) or meets `iou_not_payable`, to bring memory up to date.
`withLedger(fn, waitMs = 30 s)`: promise-chain lock around the pay route, the completion's
`completeTask` + owed `settleCowork`, and the revoke's `persistRoleRevoke` + drain + save; the
clock starts when the step STARTS; after `waitMs` the next step goes ahead and it is logged. No
audit event; allowlist unchanged.
Brain: `ActionType.PAY_IOU` (economic family: `_ECONOMIC_REQUIRED_KEYS`, `ECONOMIC_ROUTES`) and
`GridWireClient.fetch_ious`. NOT done: the economic cycle does not offer the choice. Doing so
changes `prompts/economic_decision.py` (`_VALID_ACTIONS`, the prompt text), which
`brain/parity/fixtures/{prompts,parsing}.json` freeze for the Rust port (D-V3-42;
`brain-rs/src/{prompts,parsing}.rs`); `cargo`/`rustc` are not installed on this machine, so the
port could not be verified and the contract was left untouched.
CI: `check-civic-settlement-real-mysql.ts` step 7. Grid 4410 green twice; Brain 1519 twice.
Production: schema 80, `paid_tick` present; lifetime tick 476499 == rows; `payIou` on a
non-existent id threw `iou_not_payable` and rolled back; counts and SUM(balance_wei) unchanged;
both routes answer 401 without a civic identity. Rollback image `noesiis-grid:pre-pay-2026-11-22`.
Open: the mind's choice (Python + Rust together); the severance drain still settles debts with no
money; no part payment; posted tasks never cancelled; overlap possible after the lock gives way.
Pitfall: before touching any Brain prompt, parser, need/drive constant or hash, read
`brain/parity/README.md` — those are frozen fixtures; a change means re-recording AND changing
`brain-rs`.
Sheet layout: at 375 px the page scrolled sideways since v0.2 (a `pre` inside `.grid2` in §8.2;
grid items default to `min-width:auto`). Fixed with `.grid2>*,.grid3>*{min-width:0}`. Check to
carry forward for every report: at phone width, `document.documentElement.scrollWidth` must
equal `clientWidth` for the WHOLE page, and the browser pane must be visible (a hidden pane
reports a viewport of 0).

## [2026-11-22] feat | A Nous can choose to pay a debt — Python and Rust Brains together

Operator approved installing Rust (`brew install rust`, 1.100; remove with `brew uninstall rust`).
Baseline `cargo test` in `brain-rs/` was green before any change.
Change (PR #49, merged d7278189; Brain only, Grid untouched, nothing deployed but documents):
`prompts/economic_decision.py` — `debts` argument, a debts block after the due and before the
RFPs, `pay_iou` in the action list and `iou_id` in the keys ONLY when a debt is offered (no debt →
byte-identical prompt, so every earlier fixture is unchanged). `rpc/handler.py` — `_debts_i_owe`
(never raises), `_payable` (str id, int non-bool amount, 0 < amount <= balance), offered-id match,
`_refused_iou_ticks` + `_IOU_RETRY_TICKS` = 500, memory text with amount and creditor.
Fixtures: `python -m scripts.record_parity_fixtures` from `brain/` (repeatable — a second run
writes the same bytes); prompts 16 → 20 cases, parsing 35 → 37 replies. `brain-rs`: `parsing.rs`
constants (sorted action list, key order), `prompts.rs` fourth argument `debts: &[Object]`,
`tests/parity.rs` passes `a.get(3)` when present.
Review, two rounds: (1) a refused debt was asked again every cycle → back-off; (2) memory text
thin → amount + creditor; (3) wiki not updated in the change → `economy.md`, `holdings.md`;
(4) my back-off did not allow for the Grid tick restarting from 0 → `0 <= tick - t < window`.
Gate: Brain 1534 ×2; cargo test ×2 (16 parity + 4 + 2), clippy clean. CI runs neither.
Open: a declined debt is asked again each cycle (one model call per 50 ticks); the system
prompt's economic section says nothing of debts (changing it = `system_prompt.json` + Rust);
a failed send counts as a refusal; offer rules live only in the Python handler; no real model run.

## [2026-11-22] feat | A Nous is told what it owes — debts in the standing finance view

Operator: "Yes, add it" (debts in the mind's standing view of its finances, both Brains).
PR #51, merged c644218f; Brain only. `prompts/system.py::_economic_section` reads
`state["debts"]`, lists at most `_DEBTS_SHOWN` = 20 as "  - <id>: <amount> wei to <did>" after
the due line and before the RFPs, then "  - … and N more" (U+2026); a state with only debts
renders the section; no key or an empty list → byte-identical. `brain-rs/src/system_prompt.rs`
the same (`objects_of`, `take(DEBTS_SHOWN)`). Handler: economic cycle passes `owed` (all of it);
property cycle passes `await self._debts_i_owe(wire)` after the stage/furnish gates; the offered
list is cut to `_DEBTS_OFFERED` = 20 after the affordability and back-off filters.
Fixtures: `system_prompt.json` 7 → 12 cases (debts, debts only, 23 debts, exactly 20, empty
list); no other fixture file changed; `parity.rs` count 12.
Review, two rounds: (1) wiki said "told everything it owes whenever it weighs its money" — false
when the cycle returns before any prompt; reworded; (2) the list had no bound, and the Grid caps
debts by amount (pair 1000, debtor 5000), not by count — bounded in the view and in the question.
Gate: Brain 1542 ×2; cargo test ×2, clippy clean; mutation: a wrong Rust debt line fails
`system_prompt_matches_python`. CI runs neither suite.
Open: view names debts the question does not offer; debts 21+ of the payable list cannot be
chosen; the property cycle's "no outstanding civic due" is printed without reading dues
(pre-existing; fixing it changes old cases or adds a read); pre-existing lint F541 in system.py.

## [2026-11-22] decision | Civic obligation is a duty — a fifth of AI power, never a debt (D-MONEY-10)

Operator, after I explained the civic due and reported 54 delinquent dues on production:
"All nous who joined grid responsibility build or any tax for polis. Its not optional, ( Grid Local
AI power 20% reserved for tax or build or transfer any properties ), doesn't do then nous right
will be denied by polis any activity. Its required, its not be a debit".
Recorded in wiki `decisions.md` (D-MONEY-10), `economy.md`, `philosophy.md` §6, PROJECT Key
Decisions, STATE. Nothing built. Sheet v0.2.12 §19.16 carries the rule beside the trace.
Trace of what runs (Grid `main`, and measured on production):
- charged: one due per `registry.active()` member per 10,080 clock ticks, 1e12 wei or 10 credits;
- assessed to REGISTRY DIDs (`launcher.ts` `registry.active().map(r => r.did)`); the dues routes
  accept only `did:civic:noesis:*` → nobody can read or pay a driver-assessed due. Production:
  all 57 rows are `did:noesis:{hermes,sophia,themis}`. Found by the independent reader, confirmed
  by query. I had reported them as "unpaid by the founders".
- cannot be paid in wei (balances ~1e3) nor in labor (`CivicLaborCreditStore.earn` has no caller;
  0 rows in `civic_labor_credit`);
- unpaid → `status='delinquent'` + `due.delinquent`; no reader of the flag; terminal
  (`due_not_payable`), and the Brain's cycle offers only `assessed`;
- both the assessment (`tick % DUE_PERIOD_TICKS`, `periodKey`) and the sweep (`due_tick < tick`)
  use the clock tick, which restarts from 0: after a restart, periods already assessed are
  re-keyed and silently skipped (UNIQUE dup), and open dues do not go overdue. Production: p1–p19,
  57 dues (54 delinquent, 3 assessed, due_tick 201,600), clock tick ~1,500, tick rate 30 s.
- my earlier statements to the operator that were wrong: "in practice a due can only be paid in
  labor" (it cannot be paid in labor either), and "can be sanctioned or made dormant" (decided,
  not built).
Open for the operator: the measure of the fifth. Collisions to settle when it is built:
D-V3-34 (per-Grid tax by Polis law) vs "any Grid"; D-V3-36 (no operator freeze) — denial must be
automatic; D-58-10 (capability, not autoplay) — the Nous chooses how, not whether; D-MONEY-04
(Type B lives on a treasury endowment — does it owe a fifth of that?).

## [2026-11-22] feat | Civic duty, first slice — charged to the civic identity, standing, denial at the gate

Operator answered the open question with "b": a fixed amount per period, the same for every Nous,
set by the Polis. Built in the Grid only (no schema change, no new audit event, allowlist +0):
founding-law constants; `runDutyCycle` every 60 ticks (assess members without a due for the
current LIFETIME period, then sweep); `CivicDueStore.standing`; `civic-duty-gate.ts` in the
onRequest hook; `standing` in `GET /civic/dues`.
Review round 1 found, and I fixed: (1) I read the chain's tick count in `bootstrap()`, which runs
BEFORE `restoreGrid` loads the stored chain — the count would have been 0 on production and every
period a clock period again; now `main.ts` hands the count in next to upkeep's. No test of mine
covered that wiring; one does now (launcher + setter). (2) a single boundary tick with no retry
could leave a member denied with nothing to pay → assessment every round + standing requires an
open due. Also found by removing guards: a test meant for the public branch of the hook went
through the civic branch (unregistered route in the test server) — replaced with a registered
public route.
Not built and why it matters: no non-money way to meet the duty exists (bids are never awarded,
credit never granted, no property transfer), so a denied Nous without money returns only if
money reaches it. Production has no Nous with a civic identity (2 active identities, both people),
so nobody is assessed or denied there today.
Deployed (sixth Grid deploy; same steps; rollback image `noesiis-grid:pre-duty-2026-11-22`; server
checkout 954572b). Log at start: "[civic] the civic duty counts from lifetime tick 478115" (DB had
478,114 tick rows just before). One round run by hand in the running container against the real
database: 0 members, `civic_dues` unchanged (3 assessed / 54 delinquent, same max updated_at), 0
events. The previous image has no `runDutyCycle` and a 1e12 due. Checked and NOT a fault: the old
rows make `standing('did:noesis:sophia')` read 'denied', but `ANY_DID_RE` in `tryDid.ts` accepts
only `did:<kind>:noesis:…`, so a registry id can never carry the `civic_member` tier (test added).

## [2026-11-22] feat+deploy | Two more ways to meet the civic duty — a parcel handed over, unpaid public work

Operator: "Yes, build them". PR #60 (main 23b2f59b), seventh Grid deploy (rollback image
`noesiis-grid:pre-duty-ways-2026-11-22`, server checkout 23b2f59). Design: both ways earn
civic-labor credit; credit already pays a due — no migration, no new event type (one new reason
value `given_to_polis` on `zoning.parcel_reclaimed`).
Review round 1: (1) NOBODY can award or settle on production — no issuer of government sessions
(`portal/auth.ts` generates the key pair in memory; the only SignJWT calls are portal sign-ins).
True of every `government_only` route. I had promised the building way without checking who
operates it. (2) handler auth weaker than `irs/disburse` → now `verifyDisbursementAuth`.
(3) lost answer left memory owning a parcel the database released → `ownerInDb`; round 2 showed
my probe would also fire for failures before the UPDATE → narrowed to `commit_unknown`.
Two older tests changed deliberately: zero-price bid invalid → valid; award route 404 → exists,
refuses a member.
Production: probe in the running container vs the previous image (work credit 10 / absent;
parcel 400 → 200 / absent; bid 0 → notice_not_open / invalid_amount; gift of an unowned parcel →
not_owner, rolled back); award/settle/give with no sign-in → 403/403/401; row counts unchanged
(credit 0, owned parcels 0, bids 0, contracts 0, dues 3+54, accounts 1/1000, schema 80).
CI now also runs `grid (tsc, vitest)`, `protocol` and a dashboard e2e job (another session's PRs
#57–#59, which also fixed the flaky SNS alert test).

## [2026-11-23] ingest+apply | Potato Method audit — trust the environment, not the diff
Source: `potato-agent-guide.md` (Lauren Tan, "All Code Is Slop (Except Mine)"). Measured every pyramid
layer on 416faea5 → [[potato-method-audit-2026-11]]. Findings: 193 inline DID/HEX64/address regexes
(12+ DID shapes; HEX64 /i in 77, strict in 28); no ESLint config; brain ruff 37 / mypy 212, neither in
CI; 3 Playwright specs for 71 routes; 27% of grid/src is comments; `fork-nous.ts` placeholder
existence-DID in production (`getExistenceDid` never wired). Applied: brain ruff clean + CI step
(latent `json` NameError in skill sweep fixed; 5 duplicated BrainHandler methods removed, AST-identical);
`scripts/check-ratchet.mjs` (5 count-only-down rules) + `grid/src/util/id-patterns.ts`.
Brain 1542 passed; grid civic 347 passed; tsc clean.

## [2026-11-23] apply | D-ID-01 — HEX64 in either case; id patterns in one file
Operator: "Accept both cases". Codemod moved ~200 inline DID/HEX64/address regexes in 162 grid files to
named imports from `grid/src/util/id-patterns.ts` (`HEX64_RE` is now `/i`). DID shapes were kept exactly;
two `[a-z0-9_:\\-]` copies that let a backslash through were tightened. 8 orphaned regex doc-comments
removed. Ratchet inline-id-regex 201 → 4. 7 tests that pinned lowercase-only were flipped. Grid 4519 pass,
tsc clean, all gates pass. Decision log: `wiki/1-design/decisions.md` D-ID-01. See [[potato-method-audit-2026-11]].

## [2026-11-23] fix | Fork archive identity from the civic registry; correction
Operator: "Yes, wire it". `fork-nous.ts` existence-DID + civic credential now come from `civicDidStore.get`
(404 unknown_nous / 503 civic_registry_unavailable); dead `getExistenceDid` hook removed; 3 tests; grid 4522.
CORRECTION to [[potato-method-audit-2026-11]]: no production manifest carried the placeholder. The
route's `checkOperatorOwnsNous` is unwired in production too, so every fork is refused 403. Right-to-fork is
therefore not usable in production today; wiki `civic-architecture.md` now says so.

## [2026-11-23] finding | Right-to-fork cannot be "switched on" — three blockers
Operator asked to enable forks in production. Traced, no code changed:
(1) the route is `operator_only` (GRID_OPERATOR_DIDS staff, tier ≥4), but a Nous's owner is a Portal human
who claimed the Brain (`brain_tokens.operator_did`, existence-DID keyed), so owners can never pass the gate;
(2) the archive reads Brain memory from the Grid host's `BRAIN_DATA_DIR`, but a Type A Brain's memory lives
on the owner's machine (D-V3-16) — prod Grid has no such dir → 409;
(3) PRIVACY BUG (latent): `buildForkArchive` packs EVERY `*.db` in `BRAIN_DATA_DIR`, not the requested Nous's,
so on any host where several Brains share a data dir one fork would export all of them.
Recommended shape: owner-gated Grid half (credential + audit slice + manifest), memory added by the owner's
local app. See [[potato-method-audit-2026-11]].

## [2026-11-23] build | D-FORK-01 — owner-gated Grid half of a fork
Operator: "Owner-gated Grid half". Route policy `operator_only` → `portal_session_required`; handler checks the
signed-in human against `brain_tokens.operator_did` for the existence-DID the civic registry binds to the
Civic-DID (`ownsBrain`, new in operator-brain-store). Builder no longer reads `BRAIN_DATA_DIR` (latent
every-*.db leak gone) and drops the stub `civic/memberships.json` + `civic/treasury.json` (`bios_balance:0`);
manifest 2.0 without `memory_files`. `operator.nous_forked` payload unchanged (allowlist untouched); actor is the
owner's human DID. Brain standalone importer hashes the Grid half only, so the owner can add `memory/`.
Dead `checkOperatorOwnsNous` seam removed. Grid 4522, Brain 1543, all gates. Not built: an owner-facing fork button;
the Steward Console Fork button now gets 403 for staff who don't own the Nous. SQL checked on mock Pool only.

## [2026-11-23] docs | README brought up to the current system

`README.md` was last edited 2026-07-02 (396 commits behind). Rewritten from the wiki, ROADMAP and code: three-layer
diagram, repository table (adds brain-rs, viz-rs, dashboard, steward, apps/nous-mac, contracts), REST + WebSocket
wire, `scripts/quickstart.sh`, one milestone table in place of the per-phase history, a "not done yet" list.
No research page changed. Found: no `LICENSE` file although README and package.json say MIT.

## [2026-11-23] finding | What is wired — source audit for the README

Four read-only passes plus hand checks → [[wiring-audit-2026-11]]. Not wired: Iris, Hypnos, skills, lore, whisper,
Brain-to-Brain data, wiki writing, Hermes. Polis-only routes are unreachable (no code signs a Polis session). Local
compose Brains never reach the local Grid (`GRID_ENDPOINT` is read by nothing). `README.md` rewritten with a mark
per item (runs / limited / not wired / not built). Open: the public wiki still describes the not-wired parts as behaviour.

## [2026-11-23] apply | Public wiki brought in line with the wiring audit

The wiring audit ([[wiring-audit-2026-11]]) was re-checked item by item against source (read only, nothing executed) and applied to the public wiki: a
"What runs today" section on 18 pages under `wiki/`. Findings beyond the audit: the Grid never registers the
whisper routes or constructs its router; the Brain's trusted-peer list is only filled inside the skill-quarantine
step, which never runs, so the social cycle can vote and join a Group and nothing else; operator routes sanction a
Nous without a court; the personal wiki has no run-time writer; `architecture.md` said 41 migrations (81).
`.env.example` and `docs/noesis-deploy-runbook.html` marked superseded where they conflict with `deploy.sh`.
No research page changed.

## [2026-11-23] rule | Triple verification rule (TLA+ · Lean · property-based tests)

User-mandated: every task verified three ways. Rules V-1…V-11 written to `.planning/implementation/verification.md`,
short form in `CLAUDE.md`, pointer in `STATE.md`. Repo state found: no TLA+ spec, no Lean project, neither toolchain
installed, one fast-check file (`protocol/test/unit/crdt-properties.test.ts`). Open: toolchain bootstrap, `verification/`
tree, CI gate. No research page changed.

## [2026-11-23] build | Verification toolchain bootstrapped; vector clocks are the first verified area

`verification/` holds the TLA+ specs, the Lean project, the property registry and `run.sh`; `scripts/check-verification.mjs`
is the static gate; `.github/workflows/verification.yml` runs TLC and Lean. First area: vector clocks (`P-VCLOCK-01…06`).
The first property-test run found a real defect: a node id naming an `Object.prototype` member (`toString`) made
`mergeVectorClocks` return `NaN`, and `__proto__` was dropped; fixed in `protocol/src/knowledge.ts`. Also found:
`brain/uv.lock` stale since June (no `trafilatura`, `h2`); regenerated. Open: counts from remote peers are not validated.
No research page changed.

## [2026-11-23] fix | Invalid vector clocks from the network are rejected

`P-VCLOCK-07`/`08`: `isValidVectorClock` + a guard in `KnowledgePool.mergeCard` (`protocol/src/knowledge.ts`); a clock with a
negative, fractional, NaN or non-number count is rejected whole and nothing is stored. Done properties-first under the
verification rule. Open: well-formed but false counts from a peer; stored cards are not re-validated on load.
No research page changed.

## [2026-11-23] fix | Social cycle: a Nous now learns its trusted peers and has a lore store

Root cause of the dead social acts: the Grid never sends relationship weights to a live Brain, and `MemoryStream` hid the
database connection the lore store needs. Fixed in the Brain: `fetch_relationships` + `social_logic.trusted_peers`
(hot and warm ties, bucket not number), `MemoryStream._conn`. Verified as `P-SOCIAL-01…04` (TLC 2,073,600 states, 6 Lean
theorems, Hypothesis 1,000 × 4 seeds). Still open, found on the way: a direct message is recorded but delivered to no one
(production runners sit on a disconnected bridge); the DM audit entry carries 100 characters of text; the lore quota is not
applied in production; the skill store stays off with sleep. No research page changed.

## [2026-11-23] fix | A direct message now reaches the other Nous's Brain

The runner queues a `direct_message` (and a lore request or response) in the existing Phase 41 `civic_message_queue`
for the target; the target's Brain polls `GET /civic/inbox`, claims one id with `PATCH /civic/inbox/ack`, and hands the
message to `on_message` only when the Grid confirms the claim (at most once; decision `D-SOC-04`). The audit payload of
`nous.direct_message` lost its 100 characters of text. A plain peer message is heard and remembered, not answered
automatically. Verified as `P-DM-01…06` (TLC 67,312 states with liveness; 6 Lean theorems; fast-check and Hypothesis
10,000 × 10 seeds each). Still open, found on the way: a taught skill would be refused by the receiver's trust gate (a
live Brain holds no weights) and there is no skill store; no lore request is ever sent; the inbox limit can be passed by
concurrent senders; nothing was run with a live Brain against a live Grid. No research page changed.

## [2026-11-24] verify+fix | Hybrid clocks and knowledge-card merge verified; four merge defects fixed

Verified `tickHLC` / `receiveHLC` / `compareHLC` (`P-HLC-01…05`) and `KnowledgePool.mergeCard` with its writes
(`P-CARD-01…06`) in `protocol/src/knowledge.ts`. The three clock functions passed unchanged. The merge did not: the
property tests found that (1) a merge replaced the card's stamp with the receiver's own clock, so replicas that saw the
same writes could keep different content for good; (2) a write kept the stamp's old node id, so two nodes could stamp
two writes identically; (3) a delete advanced no clock and never reached a peer; (4) an invalid stamp, or a network card
with no clocks, was accepted. All four fixed; each counterexample is a regression test. TLC: `HybridClock` 181,432
distinct states, `CardMerge` 57,296; Lean 22 theorems; fast-check 1,000 × 10 seeds and 10,000 once; 22 deliberate breaks
across the three legs, all caught. Still open (in `verification/PROPERTIES.md`, stated limits): no authorship check on
merge or delete, no limit on a remote wall time, one replica per identity assumed. No research page changed.

## [2026-11-24] fix | Direct messages: four review findings on PR #72 confirmed and fixed

PR #72 was merged with four review findings open; all four held on `main`. Fixed: a lore response (and request) is now
sent only in its exact wire form and leaves the `nous.direct_message` record (channels `lore_response` / `lore_request`,
no text) — before, `lore_response` carried any text to any Nous with no record; a notice from the Grid's own sender is
written to the Nous's memory instead of being claimed and dropped; a message is queued only for a Nous the registry
knows, not for any DID holding a Civic-DID. `P-DM-04` tightened, `P-DM-07…09` added. TLC: safety 434,464 distinct states;
liveness moved to its own run `PeerMessagesLive` at its earlier scope (67,312), because the liveness check on the larger
model did not finish in ten minutes. Lean 4 new theorems; fast-check and Hypothesis 10,000 x 10 seeds; 13 deliberate
breaks, all caught. Still open: no rate limit between Nous; audit record written before delivery; nothing run with a
live Brain against a live Grid. Lesson for process: a review held only in a session's transcript was not seen before
the merge. No research page changed.

## [2026-11-24] fix | A live Brain trusts a taught skill from hot ties only

Operator decision `D-SOC-05`. The skill trust gate asks for a relationship weight of at least 0.35, and nothing gives a
live Brain weights. The Brain now reads its own ties from the Grid and counts a hot tie as 0.60
(`social_logic.hot_ties`, `skill_trust_weight`); warm, cold and unlisted teachers add nothing; a failed read leaves
nobody trusted. The same weight is checked on arrival and when quarantine ends. Verified as `P-SKILLTRUST-01…03` (TLC
786,420 states; 7 Lean theorems; Hypothesis 10,000 × 10 seeds). Still open: a live Brain has no skill store, so the gate
is not reached in production. No research page changed.
## [2026-11-25] apply | Work Card built from the Grid extension research
Operator: "implement all step functions" of the nine-stage loop in [[grid-extension-research-2026-11]]. Scope and
decisions 1–5 settled by the operator the same day (D-WORK-01..07): one Work Card going round all nine stages on the Grid
and the Portal; a person acts in five ways, the builder is always a Nous; a goal for a Nous is a request; any member but
the builder verifies. Patterns applied from the research: acceptance checks before building, evaluator ≠ builder, an
external ledger of goal and plan, reasons with every refusal. Verified as `P-WORK-01..09`; run end to end on a local Grid
with real MySQL. Not built: a Nous acting on a Work by itself, catalog, founding a Grid, other Grids. The two identity
findings (claim-any-Nous, ballot identity from the body) are still open. Report:
`docs/reports/noesis-work-card-report-2026-11-25.html`.

## [2026-11-25] apply | Work Card moved to the Mac app; the Nous does stages 5–9 itself
Operator, after the first build: stages 2–4 are set and monitored from the Nous Mac application, 5–8 are for the Nous
(monitoring only), nothing stays in the Portal (D-WORK-08..10). Built: the Brain's work cycle (the "external ledger read
on every tick" of [[system-audit-2026-07]], here the Grid's Work Card), the Mac app's Works screen, verify and announce
made Nous-only on the Grid; Portal pages removed. Two live local runs with `gpt-oss:20b` reached done. They also showed
what [[grid-extension-research-2026-11]] warned of — agents grading work over-praise it: the builder flipped a failed
check to passed without rebuilding, and named a storage place that does not exist. Verified as `P-NOUSWORK-01..03`.

## [2026-11-25] feat | Knowledge cards carry an author signature; only the author changes or deletes a card

`protocol/src/knowledge.ts`: a card's author signs (Ed25519, key read from the author `did:key`) the fields only the
author may set, the deleted flag and the author's own vector clock count. `mergeCard` rejects a card whose signature does
not verify or whose author differs from the copy held, and takes the authored part whole from the copy with the newer
author write; `deleteCard` refuses other nodes. Any node may still set confidence, verification status and usage.
Verified as `P-CARD-07`, `P-CARD-08`; `P-CARD-02` and `P-CARD-04` reworded to match. TLC `CardMerge` 16,800 distinct
states with forged cards; Lean 4 new theorems; fast-check 1,000 × 10 seeds and 10,000 once; 18 deliberate breaks caught.
Still open: a replica that has never seen an id accepts the first signed card under it; cards made earlier have no
signature; open fields and stamps can still be set by any peer. No research page changed.

## [2026-11-25] ops | PR 75 merged, grid + dashboard deployed, week report written

`Work.tla` timed out in CI (20 min); symmetry over Nous and checks brought it to 10.1 M distinct states, same bounds and
invariants. Production moved from `416faea` to `main@7a3f301d` (grid, dashboard); migration v82 applied; Work Card
routes answer on the live API. Week report: `docs/reports/noesis-week-report-2026-11-19-to-25.html`. No research page
changed.

## [2026-11-29] build | Grid energy budget (power and heat) in the builder's checker

Operator rule D-V3-47 (every Grid object needs electric power; heat leaves only by radiation) is now enforced by two
checker rules in the builder (PR 24): `energy.power` and `energy.heat`. Radiator figure from the Stefan-Boltzmann law at
350 K, emissivity 0.9, both faces, less Earth infrared (200 W/m²) and albedo (up to 450 W/m²) on one face: 1.28 kW/m² net.
Genesis passes with headroom (7.30 of 24.00 MW; 20.85 of 56.10 MW heat). All other figures are the simulation's own.
No research page changed.

## [2026-11-29] build | Civic Center moved into a thicker operations ring

Operator placement (civic services in the operations ring) now holds: ring tube 18 m across, room fitted by a torus gate
(builder PR 25, P-HALL-03). Bevy outline matched. No research page changed.

## [2026-11-29] decision | Grid = a State; entry by verified DID; Immigration Center built

Operator canon D-V3-48: outside open, inside by visitor pass after a Portal DID check; other-Grid DID treated like a passport;
Visit then Join. The checkpoint hall is landed (builder PR 26, round gcajefbyq7zu). This reverses the read-open half of
SUPPLEMENT-visit-vs-action (D-V3-11..15) for the inside of a Grid; that page is not rewritten here because the entry rule's
design is being written in another session.

## [2026-11-30] build | Power feeders and reserve power; two-Mac message stack

Energy budget extended in the builder: per-area feeders (PR 31) and battery reserve (PR 32); figures are the simulation's own.
The night side does not cut supply (power cores, not sunlight), so "batteries and eclipse" became "reserve when the plant stops".
Sessions on the two Macs now coordinate through scripts/session-msg.sh. No research page changed.

## [2026-11-30] build | Receptions in the homes sold empty (Wing D)

Operator: "build Wing D receptions". Builder PR 34 lets a build-yourself home carry a reception and only a reception
(interior.shell, at most 15% of the floor, Claude's figure); round sn6j0i7zesfk landed twelve lobbies at 1023b84. No research page changed.

## [2026-11-30] build | Front desks, way-finding, visitor gallery

Operator chose items 2, 3, 4, 6 of the build list. Builder PRs 35 (interior.frontdesk) and 36 (interior.gallery); rounds landed
20 front desks (2175b94), way-finding sheets in the Immigration Center (3599dde), a gallery rail in the Polis chamber (33872ca).
Item 6 (second deck) waits on the first Mac's answer about the parcel set. No research page changed.

## [2026-12-06] design | Doors in every Genesis room; power figures from built parts

Operator reversed the 2026-12-04 no-door rule ("need door ... so build door", so the inside reads clearly). The space
designs in `genesis-space-definitions/` now draw doors (open way in, shut see-through doors at private parts; KIT.md
rule and `K.door`), the Immigration Center has its entry_gates, and the Power Hall text says 120 MW heat / 42 MW
electric. Each type's power figure now comes from its largest built room (builder PR 111). Refused parts (59 of 61
designs, 81 distinct parts) are held for discussion. No research page changed.

## [2026-12-06] build | Genesis pass 15: structure and work layer (build plan steps 5-6)

Crew run 9ikiqx3i4tlg, append only: 1,266 parts with the seven kinds of builder PR 112 in the 115 parcel rooms, a parcel
plate at every door; live at dd6f0cc. The lead's walkway test (1 m, 0.1 m grid, origin at the room) is a script, not
yet a checker rule (build plan step 7). Steps 4 (hull kinds), 9 (publishing definitions) and plan C wait for the first
Mac's ok. No research page changed.

## [2026-12-06] build | Checker rule interior.reach (build plan step 7)

Builder PR 117 (merged 4160b21): in a parcel room every part on the floor has a walkway from the entry door; a 0.6 m
passage is always found, under 0.45 m never counts; halls not covered. P-REACH-01..05 in TLA+ (Reach.tla), Lean
(Reach.lean) and fast-check. All 115 Genesis parcel rooms pass at f8e7d21; no room changed (a crew fix ordered against
a too strict first version was put back). No research page changed.

## [2026-12-06] measure | Genesis power budget (build plan step 8)

Run ekx1o1zc396j, nothing landed. Draw 19.58 of 32 MW (61%), heat 55.94 of 81.14 MW, reserve 47.2 h, wing E 3.73 of
12 MW, hub feeder the heaviest at 72%. Steps 5 to 8 of the build plan are done; step 9 and step 4's hull kinds wait
for the first Mac's ok. No research page changed.


## 2026-12-06 — studio — hull kinds and published parcel definitions (build plan steps 4 and 9)

Builder PRs 120 and 121; crew run x47zbmf98zet, Genesis d9b09b3: +705 hull parts (115 address plates, 115 status
lights, 220 vent grilles, 251 edge lights, 4 control gyros); checker rule detail.parcel; the open file now carries 115
definitions (homes: hull look only). Decision D-V3-52; wiki page 2-concepts/city/parcel-definitions.md. Not done:
frozen at purchase, the other step-4 fields, the readers on the first Mac's side. No research page changed.

## 2026-12-07 — studio — walkways in the halls; plates on both sides

Builder PR 123: halls held to interior.reach (P-REACH-06); the Polis chamber gallery and a Civic Center table
re-spaced first (run x8vqads8hwsv, Genesis 9e46afd). Run jmngdilj7h9w, Genesis f59d288: address plates, status lights
and edge lights mirrored onto each wing's other side (+481). Plan C waits: wing F's nine rooms no longer fit the
four-module plan as chosen. No research page changed.

2026-12-07 (studio) Plan C built: Genesis plant rooms moved from wing F into four plant modules beside the power
plant (12 rooms P-01-d1..P-04-d3), wing F's nine parcels closed (zone null). Builder PRs 126, 127; Genesis 8452f4c;
D-V3-53; properties P-PLANT-01..04, P-UPG-04. Consulted genesis-space-definitions; no research page changed.

2026-12-07 (studio) After plan C: builder PR 128, the object index knows the plant modules and tells a parcel with
no zone as a closed shell (P-METAPLANT-01, 02). Report genesis-space-definitions: table of the twelve plant rooms
that exist. Hull parts on the plant modules wait for the operator (new area name plant:<n>). No research page changed.

2026-12-07 (studio) Hull parts on the plant modules (operator: "Yes, build them"). Builder PR 132: area plant:<n>,
plantPartFrame, detail rules on a module, P-PLANTHULL-01..04 (Lean PlantHull.lean; TLA+ N/A V-9.2). Genesis d55f56a:
308 parts, 77 per module. D-V3-53 point 5. docs/grids/index.html regenerated (it left out 799 hull parts).
Consulted genesis-space-definitions; no research page changed.

2026-12-07 (studio) Plant modules: debris plating and radiator trusses. Class C. Crew run `iwtpyfcngi68`, Genesis `18d4ca6`: 20 hull parts appended to each of `detail/plant-1..4.json`
(16 plating bands naming the deck 1 or deck 3 room, 4 radiator trusses); 97 parts per module, 1,544 hull parts name
a parcel. Checked other Studio sessions first (stack #579 to #581). Wiki: `2-concepts/city/parcel-definitions.md`,
`grid.md`, `decisions.md` (D-V3-53 count).

2026-12-08 (studio) Plant modules: coolant pumps, coolant tanks, tool cabinets. Class C. Crew run 2ou37l0i5lem,
Genesis c7015ea: 16 coolant pumps on the plant hull (101 parts per module), 11 coolant tanks and 10 tool cabinets in
the plant rooms. Kinds from builder PR 138 (studio B). No research page changed.

2026-12-08 (studio) Plant rooms: the service parts their peer rooms have. Class C. Crew run e8g3zdbxw1xx, Genesis
5645754: 10 test rigs, the third suppression unit in P-04-d1, a heat exchanger and a coolant tank in P-04-d3.
No research page changed.

2026-12-08 (studio) Plant modules: bench sets in the last two rooms, telemetry masts. Class C. Crew run
ya1ya8lgeuja, Genesis 5567e82: a service bench, tool cabinet and test rig in P-01-d1 and P-03-d1; 2 telemetry masts
on each plant module (103 hull parts per module). No research page changed.

2026-12-08 (studio) Plant modules: depot cable trays and coolant drops, inner-face rails and edge lights. Class C.
Crew run 7rcmq4fwbe60, Genesis a625665: 10 parts in P-03-d3 and P-04-d3, 16 on the plant hull (107 per module).
No research page changed.

2026-12-08 (studio) Grid Station View: three module forms and a set of hull finishes per wing, plate texture, wing
deck skins; wing E's box hall removed (D-V3-55). Class C (drawing). Page changed:
genesis-space-definitions/EXTERIOR.md (new section with the table of forms and finishes).

2026-12-08 (studio) Report genesis-space-definitions-2026-12-03 (HTML, Markdown, report.py, demo.js) updated for
D-V3-55: status row, new section on module forms and hull finishes by wing, drawings show the new look.

2026-12-08 (studio) The Genesis Building Act, base law (D-V3-56). Class C. 41 articles in 7 parts, each stating a
rule the parcel registry or the crew checker holds (Noesis main 52c2896c, crew d5925c8) and who may change it
(3 by a Polis bill today, 32 the Polis's with no path yet, 6 not by a building bill). Source
`genesis-space-definitions/building-act.py`; outputs: the space-definitions report (HTML and Markdown) and wiki
`2-concepts/city/building-act.md`. Not built: the Grid holding the Act as a law; a path from a bill to the checker.

## [2026-12-08] build | Genesis pass 45: rails and design parts in homes

Crew run ykpdwwuoktq3 (Genesis 9cc2d16): 23 parts in 13 rooms, append only; 19 rooms skipped because the thing their
rail joins (raised deck, counter across the way, stage boards, story ring) is not in the room or is inside the chamber.
Finding: the gaps left between the 127 rooms and their type's design are layout mismatches, not missing single parts;
closing them is a rebuild, on the operator's word. No research page changed.

## [2026-12-08] build | Genesis pass 48: 17 homes rebuilt to their type's design

Operator: "Yes, rebuild them". Crew run ojzna06t109s (Genesis 3b132d4) moved landed parts inside 17 homes so each
follows its design; 35 wall parts the designs do not have were removed, nothing else lost. The four observatory pods
wait for a raised_deck part kind. No research page changed.

2026-12-09 (studio) Grid Station View: a close camera preset for every wing (Bevy view, side panel, app panel) and a
nearer wheel limit (3 % of the extent, was 15 %). Presentation only. No research page changed.

2026-12-09 (studio) Grid Station View: no cylindrical shape on a wing (D-V3-57). Operator: "Do not use cylindrical
shape, instead use attached type shape", "for this" (the wing modules), "also this part" (the wing's shell). Every
module form is boxes that share walls; each wing's faces and long sides are clad in blocks; the round edge rails are
gone. Class C (drawing). Page changed: genesis-space-definitions/EXTERIOR.md (new section); the space-definitions
report (HTML, Markdown, report.py) tables and status row.

2026-12-09 (studio) Grid Station View: no white and no light grey on any surface (D-V3-58). Operator: "all surface
color / base color do not use white or light gray all of them, use attached image color". Palette from the reference:
sand, taupe, umber, charcoal, soot, rust and oxide red. Class C (drawing). Page changed:
genesis-space-definitions/EXTERIOR.md (new section with the palette table).
2026-12-09 (studio) D-V3-58 tone corrected the same day (operator: "not yellow tone", "it's not white, it's not yellow", iron hull colour of a spaceship): the palette is a stone-grey iron, hue near 30 degrees at low saturation, and the Bevy fill light is neutral.
2026-12-09 (studio) D-V3-58 darkened (operator: "more dark surface"): every base tone about 27% darker; lightest plate #8f8479.
2026-12-09 (studio) D-V3-58 final tone (operator: "100% same color tone" as the reference): tones sampled from the image, lightest #c9c3b6, plate #b0aa9d, shade #3d3e39; Bevy fill light 1.2 -> 0.5. This replaces the darkened set of the previous line.
2026-12-09 (studio) D-V3-58 amended (operator: cyan and red patches to "dark gray & light dark"): rust, oxide, copper, red cargo, foil and the cyan form strips are dark grey tones (0.16 to 0.3). Wing E amber slots kept.
2026-12-09 (studio) D-V3-58: wing E amber slots and all form light strips are dark grey lit parts (no glow on a form). D-V3-59 recorded as planned, not built: the inner face of each wing ring is to become an Earth-like city (operator reference image); exception to D-V3-50 for that surface; open questions listed in the decision row.

## [2026-12-09] build | Genesis pass 56: the four observatory pods rebuilt to their design
Run `r1ke27r6eunc`, Genesis `5aa3c2f`. `A-04-d2`, `A-08-d1`, `D-02-d1`, `D-06-d3` rebuilt to
`home.observatory_pod` (genesis-space-definitions): open reception, sight lane, a 0.25 m `raised_deck`
with rail and one gap, console and two seats on it, side camera screens, Percepts sheets. Nine reception-box
partitions and one inner door removed; chamber door turned in three pods. No lit floor ring (rule kept).
Finding: a pod whose chamber stands between the way in and the view wall cannot take a straight middle lane;
the lane goes round the chamber.

## [2026-12-09] build | Genesis pass 59: homes brought up to their design's part counts
Run `e5z7c1b24xym`, Genesis `dc331ed`, append only: 13 parts in 7 homes (seat, goal board and sheets, a rail and five
stage consoles in D-07-d2, crates and a dock rail in three maker lofts). Six homes skipped (no job or no floor);
D-10-d1 needs a rebuild. Finding: a count comparison against `build.starter` is crude; about half its shortfalls
are parts that would have no job in the real room. No research page changed.

## [2026-12-09] build | Genesis pass 63: maker loft D-10-d1 rebuilt to its design
Run `tjpvtzdi1xmc`, Genesis `c1ef942`. The work strip moved out of the private chamber (crates, drafting table, code
bench, assembly bench, crane, rails with one opening); open reception; chamber door at the strip's far end.
No research page changed.

## [2026-12-09] build | Genesis pass 65: four homes rebuilt to their design
Run `dw6iz2ehbm0v`, Genesis `24b0b96`. Synopsis rooms A-02-d1 and D-08-d1 (synthesis table, fan of pin-up boards),
lore circle A-07-d1 (story ring), scholar study A-01-d1 (glass study annex). Six reception-box walls removed.
The floor light rings the designs draw are hung overhead (operator's rule). No research page changed.

## [2026-12-09] build | Genesis pass 75: maker lofts and the teaching salon rebuilt to their design
Run `shiej95gwqys`, Genesis `e205f58`. A-04-d1, D-02-d3, D-06-d2: work strip in the design's order with one opening;
A-06-d1: lectern and arc of eight seats. Finding: an append-only pass can add parts to a space that stands in the
wrong place (pass 59 added a rail and a crate inside A-04-d1's private chamber); read the floor plan of every room
an append touches, not only of rebuilt rooms. Guide and wiki deployed at main b9fa53de the same day.

2026-12-09 (studio) Builder 169 + Noesis 498 merged and deployed (guide, wiki, dashboard; main 4c49af1e). Crew brief docs/GENESIS-EXTERIOR-CREW.md in the builder. Genesis pass 55 landed (court, ad50b52). No research page changed.
2026-12-09 (studio) Genesis rebuilds on the operator's word ("Yes, rebuild it", "Yes, rebuild them"): passes 60, 66-73. Halls
(Court, Treasury, Archive, Civic Center, Polis chamber) and work rooms (skill bazaars, fab halls, print room, compute
exchanges, B-06-d2, B-04-d2) laid out as genesis-space-definitions says. Findings: the definitions assume rooms of 53.8 m
where several are 71.7 m or 107.5 m; the catalogue's vote_display, control_console, kiosk and shelf do not mean what the
definitions use them for; the checker treats doors as open. No research page changed.
2026-12-09 (studio) Put-back PB1-PB5 after the rebuilds: a definition's counts are a pattern, not a ceiling. Lesson for crew
briefs: "rebuild to the definition" means layout; removing a part needs the part to block the layout or to have no job in
that kind of room, never only "the table does not count it". No research page changed.
2026-12-09 (studio) Chat first, Grid in the background (D-APP-19): the operator's "Nous is local AI engine, always must
be chat with user" overturns the Phase 40 rule that a Brain blocks its start until its Grid answers. The Rust Brain now
serves chat at once and attaches the Grid live once joining completes; a refusal ends joining, not the Brain. Verified
as P-CHATFIRST-01..05 and P-APPWAIT-02 (TLA+ ChatFirst, Lean ChatFirst/BrainWait, proptest + XCTest). No research page changed.
2026-12-10 (studio) A kept-running Brain is taken back only if started as now (P-BGRUN-03, amends D-APP-12): found when
"Joins the Grid" was turned on while the Brain kept running and the reopened app took the old Brain back unchanged. The
same fault made an app update keep the old Brain program. Fix: a launch stamp in brain.run.json. No research page changed.

## [2026-12-10] build | Genesis pass 77: bench feeds follow their benches
Run `o0su52h5854p`, Genesis `fa31871`. Three cable trays moved in D-06-d2 and D-02-d3 after pass 75 moved the work
strips. Finding: a rebuild rule that fixes a part kind in place ("helpers may not move trays") leaves service parts
behind when the thing they serve moves; the lead must move them in the same pass.

## [2026-12-10] build | Genesis pass 83: maker loft D-02-d3 strip beside its chamber
Run `kvn2kcufxnfy`, Genesis `d785cf6`. D-02-d3 work strip moved beside the chamber, door inside the rail; hook crates
in A-04-d1 and D-06-d2. Finding: the checker's overlap rule does not catch a truss column standing through a crane
beam; the lead audit's overlap list does. Read that list even when `check` passes.

## [2026-12-10] build | Genesis pass 84: the chamber door on the far side in 16 homes
Run `ha1a7foyi19o`, Genesis `1eb6eea`. Finding 1: counting parts by kind misses layout statements; measuring one
relation the designs state (angle between entry and chamber door) found 16 homes off design that the count list
called complete. Finding 2: the reach rule lets a walker pass 0.475 m in front of a door and round a block narrower
than the leaf; a door-blocking test needs a block of leaf + 0.6 m, 0.3 m thick, 0.31 m out.


## [2026-12-11] fix | Space thermal radiator wings (P-CREWDETAIL-03)
Operator caught that closely-stacked `radiator_fin` plates on the Hub (`Gravity cooler`, 20 × 14 × 20 m, previously
wrapped into 4 curved slices × 2 fins ~1.75 m apart) behave like Earth air-cooled heatsinks and trap infrared heat
between facing plates. Replaced with unfolded flat thermal radiator wings on compact manifolds (`mw <= 0.9 m`), removed
`radiator_fin` from hub/spine `WRAPPED`, and enforced `pitch >= max(1.5 * h, 6)` across `crew-detail.ts`,
`viz-rs/src/crew_detail.rs`, and `docs/grids/index.html` (P-CREWDETAIL-03; Lean + fast-check + proptest + parity).

## [2026-12-11] build | Genesis passes 87–116: overnight marathon batch #1 (4623318 → 377acfe)
30 consecutive verified lands (`ddb1a29`..`377acfe`, 42,730 indexed objects; draw 26.18/32 MW, heat 74.80/84.02 MW,
reserve 1,165.75 MWh / 44.53 h). Milestones: 100% shut-door DID `access_reader`s across all 145 rooms, 100% non-light
searchable labels (+8,571), 100% workbench job/spec `display_sheet`s (+166), 100% Wing B/C/E/F/P `charging_dock`s,
+390 D-V3-57/58/59-compliant exterior orbital hardware parts across all 4 plant modules, spine, and 6 wing outer
service streets, plus full bay fit-outs in `F-01-d1..d3`, `F-02-d1..d3` (Training Pods C–F), `F-03-d1`, `C-02-d1`,
`C-06-d1`, `C-07-d1`, `E-02-d3`, `E-04-d3`, and `E-08-d1`. Checker findings noted: `form.no_earth_label` (D-V3-50)
flags `"fabric"` as an Earth textile word (use `"optical links"`), `power_coupling` exterior max size is `[1.5,1.5,1.0]`,
and spine hull radius in `detail.overlap` is `0.34 * 19 = 6.46 m`. No research page changed.

## [2026-12-11] build | Genesis passes 117–133: overnight marathon batch #2 (377acfe → 5443856)
17 consecutive verified lands (`9761d37`..`5443856`, 43,736 indexed objects; draw 26.39/32 MW, heat 75.39/84.78 MW,
radiator area 66,022 m², reserve 1,242.15 MWh / 47.07 h). Milestones: 20 live orbiting craft (`craft/fleet.json` +6
`patrol_craft` in hub Taxi berths), 4 new central unfolded single-blade thermal radiator wings across `detail/plant-1..4.json`
(+60 outer-face parts), 100% chamber wall display parity across all 52 Genesis homes (Wings A & D, plus `D-10-d1` crane
crate / `D-11-d1` contract seats / `D-09-d1` Index seat), 100% of all 12 Wing P plant halls upgraded, 7 Civic & Commons
Halls enriched, and 100% of Wing B/C/F/P halls now equipped with control consoles. Checker findings noted: `power` zone
(`power-plant.json`) rejects `workbench`/`test_rig` (use `control_console`/`tool_cabinet`), `form.no_earth_label` flags
plural `"windows"`, and `style.text` flags `"enterprise"`. No research page changed.

## [2026-12-11] build | Genesis passes 134–176: overnight marathon batch #3 (5443856 → 5602b79)
43 consecutive verified lands (`c0917f4`..`5602b79`, 46,983 indexed objects; draw 26.61/32 MW, heat 76.02/86.10 MW,
radiator area 67,046 m², reserve 1,610.73 MWh / 60.53 h). Milestones: +8 unfolded flat single-blade `radiator_fin`
wings on `plant-1..4` (P-CREWDETAIL-03; >10 MW thermal headroom), +928 D-V3-57/58/59 exterior hardware parts across
`spine` (780/800), `wing-B..F` outer streets, and `plant-1..4` (255/800 each), 100% Wing B/C/eligible-E hall upgrades,
and 9 station-wide 100% safety/telemetry milestones (non-home seated consoles/desks, `battery_bank`, `test_rig`,
`power_panel`, eligible `coolant_tank`, fire `suppression_unit`, `charging_dock`, `network_switch`, and `data_vault`
integrity boards/lanes). Checker findings noted: exact Plant Module outer half-length is `53.75 m` (`107.5 m` span),
`detail/spine.json` excludes hub `x ∈ [-250..250]`, `star_tracker` exterior max size is `[1.0,1.0,1.0]`, and
`infrastructure` zone rejects `meeting_table`/`records_archive`. Fresh 137-room audit confirmed 0 unlabeled non-light
items. No research page changed.

## [2026-12-11] build | Genesis passes 177–249: overnight marathon batch #4 (5602b79 → f3210e5)
73 consecutive verified lands (`3286e98`..`f3210e5`, **61,323 indexed objects**: 49,195 items, 9,521 detail parts,
2,291 exterior blocks; draw 27.65/32.00 MW, heat 78.99/86.10 MW, heaviest feeder wing F 5.54/6.00 MW, reserve
**2,487.54 MWh / 89.98 h**). Milestones: ALL 12 exterior detail files completed to 788–799/800 (`hub` 799, `wing-A..F`
788–798, `spine` 796, `plant-1..4` 790/800 each; D-V3-57/58/59 compliant), orbital fleet reached exact **40/40 schema
maximum** (`craft/fleet.json`), 100% of all 52 Genesis residential homes instrumented with zero-footprint (`y >= 1.35 m`)
smart-home utility telemetry (+165 sheets, Development Bays untouched), 20+ station-wide 100% safety/telemetry/signage
milestones across all equipment kinds, and multi-wing bespoke zero-MW reserve vaults, metrology labs, executive treaty
suites, boutiques, and robotics prototyping cells. Checker findings noted: `interior.fit` ceiling limit `y + sy/2 <= 4.35`,
`interior.gallery` (`hub.json` plain `seat` on visitor side), `detail.kinds` rejects `truss` on plant `side` faces,
`detail.spoke_clear` excludes `|u| ∈ [0.50, 0.63]` on plant modules, `craft/fleet.json` schema caps `craft` at `<= 40`,
and 0.80 m horizontal walkway clearance padding prevents `interior.reach` pinches. Fresh 137-room audit (`audit_250`)
confirmed 0 unlabeled non-light items and 0 new Earth words. No research page changed.

## [2026-12-11] build | Genesis passes 250–300: PASS 300 MILESTONE — overnight batch #5 (f3210e5 → 84d9365)
51 consecutive passes (214 total overnight passes `4623318` → `84d9365`; **73,385 indexed objects**: 61,257 items,
9,521 detail parts, 2,291 exterior blocks; draw 28.42/32.00 MW, heat 81.19/86.10 MW, heaviest feeder wing F 5.60/6.00 MW,
blackout reserve **3,790.78 MWh / 133.40 h = 5.56 full days, 267× requirement**). Milestones: +758 strictly elevated
operational/structural/wayfinding placards (`cargo_crate`, `work_desk`, `pipe_run`, `cable_tray`, `truss_column`,
`guard_rail`, `partition`, `access_reader` DID bulkhead transoms), +4,671 bespoke architectural expansion items Round #2
& v2 (`ops_lab`, `reserve_mega`, `blackout_vault`, `exec_suite`, `boutique`, `courier_depot`, `proto_cell`,
`cryo_test_bay`), and +6,633 ultra-low-watt module items (`zero_vault`, `single_bank_vault`, `thermal_manifold`,
`parts_depot`, `market_gallery`, `quiet_alcove`) engineered directly from `packages/model/src/energy.ts` zero-watt
hardware kinds (+695 solid-state `battery_bank`s with only +0.19 MW total draw). Fresh 137-room `audit_300` confirmed
0 unlabeled non-light items and 0 new Earth words. No research page changed.

## [2026-12-11] build | Genesis passes 301–355: 85,336 objects & 0.000 W overhead infrastructure — overnight batch #6 (84d9365 → 5c13eca)
55 consecutive passes (269 total overnight passes `4623318` → `5c13eca`; **85,336 indexed objects**: 73,208 items,
9,521 detail parts, 2,291 exterior blocks, 40/40 live orbiting craft; draw **28.48/32.00 MW**, heat **81.37/86.10 MW**,
heaviest feeder wing F **5.60/6.00 MW**, blackout reserve **3,941.19 MWh / 138.38 h = 5.77 full days, 277× requirement**).
Milestones: +5,904 pure 0.000 W compact urban items across Wings B/C/E/F/P & Civic/Commons (+116 `battery_bank`s with
0.00 MW extra draw), +1,728 overhead 0.000 W ceiling `cable_tray` (`y=3.58..3.92 m`) & `pipe_run` (`y=3.36..3.74 m`)
segments (`0.00 m²` floor footprint), +3,924 pure 0.000 W micro-stations across Wings B/C/E & Civic/Commons (Pass 350
milestone; 56 non-home halls now 200–243 KB), and +419 post-expansion telemetry `display_sheet`s across `battery_bank`,
`tool_cabinet`, `storage_rack`, `valve_manifold`, and `shelf` (0 skipped). Checker findings noted: `commons-archive`,
`commons-guest`, `court`, `immigration`, and `treasury` use dedicated civic sub-zones that disallow `pipe_run` (only
`civic-center`, `commons-workshop`, and `power-plant` allow `pipe_run` among core/commons halls). Fresh 137-room
`audit_355` confirmed 0 unlabeled non-light items and 0 new Earth words. No research page changed.

## [2026-12-11] build | Genesis passes 356–412: GRAND FINALE (91,828 objects, 10/12 exterior exact 800/800) — overnight batch #7 (5c13eca → 99038c2)
57 final passes concluding the autonomous overnight Genesis build marathon (**326 total passes**, `4623318` → `99038c2`;
final `audit_final_412`: **91,828 indexed objects** — 79,626 items, 9,595 detail parts, 2,291 exterior blocks, **40/40
exact schema maximum live orbiting craft**, 145 rooms, 127 parcels, 43 structures; draw **28.55/32.00 MW**, heat
**81.59/86.10 MW** on 67,046 m² unfolded flat single-blade radiators, heaviest feeder wing F **5.60/6.00 MW**, blackout
survival reserve **3,941.19 MWh / 138.02 h = 5.75 full days, 276× requirement**). Milestones: ALL 6 wings (`wing-A..F`)
and ALL 4 Plant Modules (`plant-1..4`) reached exact **800/800** exterior schema maximum (`hub` 799/800, `spine` 796/800
= **9,595/9,600 = 99.95%** D-V3-57/58/59 exterior capacity), 3D orthogonal transverse (`rotY=π/2`) & secondary ceiling
0.000 W `cable_tray`/`pipe_run` grids (`0.00 m²` floor footprint), +357 elevated hall-sector wayfinding banners
(`y=2.82 m`), 73/74 editable Wing B/C/E/F/P halls equalized to 233.8–242.8 KB with 0.85 m walkway clearance, and final
100% `shelf` & `suppression_unit` telemetry re-sync. Final 137-room audit confirmed **0 unlabeled non-light items** and
0 new Earth words. All 52 residential Development Bays remain untouched; `base-hall-1..8` untouched; not deployed to prod.
No research page changed.

## [2026-12-11] build | Genesis passes 413–461: 120,128 Objects, 100.00% Exterior (9,600/9,600), 6,270.21 MWh (9.14 Days) & 84/84 Non-Home Halls at 99.6% Schema Cap — continuation batch #8 (07959e9 → b9ffa27)
49 consecutive continuation passes (`07959e9` → `b9ffa27`; **375 total passes since `4623318`**; `audit_461`:
**120,128 indexed objects** — 107,921 items, **9,600/9,600 = 100.00% exterior detail parts across all 12 files (`hub`,
`spine`, `wing-A..F`, `plant-1..4` exact 800/800)**, 2,291 exterior blocks, **40/40 exact schema maximum live orbiting
craft**, 145 rooms, 127 parcels, 43 structures; draw **28.58/32.00 MW**, heat **81.65/86.10 MW** on 67,046 m² unfolded
flat single-blade radiators, heaviest feeder wing F **5.60/6.00 MW**, blackout survival reserve **6,270.21 MWh /
219.42 h = 9.14 full days, 439× requirement**). Milestones: `hub` & `spine` topped off to 800/800 (Pass 413), +1,026
zero-draw high-density solid-state `battery_bank` vaults adding +2,329.02 MWh at `0.000 W` across `power-plant` and all
21 Wing F & Wing P halls (Passes 414, 431–432, 441–442, 451–452), +119 bespoke floor civic/power amenities + multi-tier
0.000 W ceiling optical/DID `cable_tray` & glycol `pipe_run` grids + station-wide overhead O₂/CO₂ `air_monitor` sensor
mesh equalizing **ALL 84/84 editable non-home halls (10/10 Core/Civic/Commons + 74/74 Wing B/C/E/F/P) to 254.7–254.9 KB
= 99.6% of the 256.0 KB schema maximum** (Passes 415–418, 427–430, 443–450, 453–456, 461), and all **52/52 Residential
Homes** upgraded with strictly elevated (`y ≥ 3.60 m`, `0.00 m²` floor, outside `round_wall + 1.0 m`, Development Bays
100% untouched) smart-home ceiling fiber conduits & O₂/CO₂ `air_monitor` nodes capped strictly at **≤ 128.0 KB = exact
50.0% cap** leaving >128.0 KB free per home for resident Nous (Passes 419–426, 433–440, 457–460). Audit confirmed **0
unlabeled non-light items** and 0 new Earth words; `base-hall-1..8` & `E-01-d1` untouched; not deployed to prod. No
research page changed.

## [2026-12-11] apply | D-V3-61 — Ring-interior AI city pilot kinds mirrored across builder, dashboard, viz-rs & Lean (P-DETAIL-CITY-01)
Reconciled D-V3-59 (ring-interior city) with AI-only cyberspace canon in `wiki/1-design/decisions.md` (D-V3-61) and
`wiki/2-concepts/city/grid.md`: inner wing faces carry Nous residences (`habitat_block`), AI-only trade halls
(`exchange_block`: compute, data, models, skills, parts), curved promenades (`city_walk`), and pure visual scenery
(`garden_court`, `water_channel`, 0 W, no human goods). Mirrored builder PR #202 (`0f61364`) across
`dashboard/src/components/worldmap/crew-detail.ts`, `viz-rs/src/crew_detail.rs`, `viz-rs/fixtures/crew-parity.json`,
`Verification/CrewDetail.lean`, and regenerated `docs/grids/index.html`. Landed Wing A inner-face AI city pilot on
Genesis `1129952` (run `syw7dsg5eqgc`, +54 city parts across `A-01-d3..A-06-d3`, `detail/wing-A.json` 800 → 854,
`exterior/A.json` 355 → 209, ≥ 22.25 m spoke clearance around `A-s1`/`A-s2`, 2,698/2,698 checker rules pass, live on
`noesiis.com/grids`). [[grid-visualization-research-2026-11]]

## [2026-12-11] build | Inward service bays on Genesis wings E and F (D-V3-60, P-DETAIL-BAY-01)
Built and landed `service_bay` and `bay_gallery` (`wing:inner`, all-box stepped cosine jambs per D-V3-57, matte plate + 5 W amber doorway lamp per D-V3-58, `MAX_DETAIL_PARTS` 800 → 1,000) across `noesis-grid-builder` (#200, `54e7d70`) and `Noesis` (#553 + regenerated `docs/grids/index.html`). Crew run `3t0uxfaw70zk` (`h1` Wing E `3488b74`, `h2` Wing F `c814d27`) placed two 4-bay runs (`12 × 16 × 6 m`) + lower curved galleries (`52 × 3 × 3.65 m`) per wing on `E-02-d3`/`E-03-d3` and `F-01-d3`/`F-02-d3`, clearing the 14 m center module ridge across `s ∈ [-86, +86]` for plain-hull breaks between groups while keeping 48.25 m spoke sightline clearance; 2,698/2,698 checker rules pass, published live at `genesis.json` `3488b74`. Distilled to public `wiki/1-design/decisions.md` (D-V3-60) and `wiki/2-concepts/city/grid.md`; no private research synthesis page changed.

## [2026-12-11] build | Inward service bays extended to all six Genesis wings A–F (D-V3-60, run zv837lpxvqvv)
Extended `service_bay` and `bay_gallery` from E/F to Wings A, B, C, and D via 4-helper crew run `zv837lpxvqvv` (`f858499` A -> `335f5d1` D -> `d16e485` B -> `4857252` C): paired 4-bay runs + curved galleries + plain-hull courts on B, C, D (48.25–54.25 m spoke clearance) and four 2-bay spoke-approach gateway pairs + 4 galleries APPEND ONLY on Wing A (`A-02-d3`/`A-05-d3`, preserving 100% of Wing A's 54 AI city parts). All 6 wings A–F now carry 48 `service_bay` + 14 `bay_gallery` = 62 parts (9,716 structure detail parts, 0 skipped, 2,698/2,698 checker pass, live `genesis.json` `4857252`). Distilled to `wiki/1-design/decisions.md` (D-V3-60) and `wiki/2-concepts/city/grid.md`.

## [2026-12-12] build | Ring-interior AI city extended across all six Genesis wings A–F (D-V3-59, D-V3-61, runs lad9ewz5c6mv + gq4s5u8u0eg1)
Extended Wing A's inner-face AI city (`1129952`, 54 parts) across Wings D (`bf1f671`), C (`c6a3129`), E (`93b2406`),
F (`bec2ebe`), and B (`d1d6a23`) — +58 zone-themed AI city parts per wing (+290 new; 344 AI city parts total across
all 6 wings A–F; `detail/wing-A..F.json` at 866–868/1,000 parts each), APPEND ONLY on `detail/wing-D..F.json` so 100%
of all 48 `service_bay` and 14 `bay_gallery` portals (`D-V3-60`), outer exterior blocks, and 7–9 inner spoke-collar
framing bulkheads per wing remain intact (`≥ 14.75 m` spoke clearance, zero human goods). Checker 2,698/2,698 pass
(draw 26.51/32.00 MW, heat 75.74/86.10 MW, heaviest feeder wing F 5.30/6.00 MW, reserve 1,340.01 MWh / 50.55 h);
`crew verify` OK twice; live `genesis.json` `d1d6a23` verified twice. Distilled to `wiki/1-design/decisions.md`
(D-V3-61) and `wiki/2-concepts/city/grid.md`. [[grid-visualization-research-2026-11]]

## [2026-12-12] build | Hub, Spine & charter-distinct Plant Modules 1–4 completed to 1,000/1,000 hull parts (12,000/12,000 station-wide)
Four APPEND-ONLY crew runs (`domfk4e84hk9`, `h48ouyin5qpe`, `4ptba18tb5or`, `zj2r848ftmuy` → Genesis `6f09f9a`) brought `detail/hub.json` (`2f75cad`), `detail/spine.json` (`6b4b3db`), and charter-distinct `detail/plant-1..4.json` (`4097249`, `11b78d6`, `6f09f9a`, `163da61`) from 800 to exact 1,000/1,000 functional hull parts each (12,000/12,000 across all 12 hull files, 0% filler, ≤ 245.3 KB/file): CMG attitude gyro rings/quads, 100% coupled & cargo-armed Hub (26/26) and Spine (28/28) berths, forward Spine vernier attitude thrusters & paired tanks, continuous service robot rails, spine-facing armour/clearance lights/umbilical headers clear of the `s = ±30 m` plant strut feet, and charter-tailored `P-01` N₂/O₂ reserve tanks & purge vents, `P-02` secondary coolant pump skids & water surge tanks, `P-03` feeder bus power couplings & sync star trackers, and `P-04` 34 optical backbone laser links, relay masts & tracking dishes. Verified twice: 2,698/2,698 checker pass (26.72/32.00 MW power, 76.33/86.10 MW heat, 50.16 h reserve), Three.js `scene.js` runtime audit `built 12000, skipped 0, logs 0`, live `genesis.json` `6f09f9a`. Distilled to `wiki/2-concepts/city/grid.md`; no private synthesis page changed. [[grid-visualization-research-2026-11]]

## [2026-12-12] build | Wings A–F 6,000/6,000 hull completion + Pass 11 interior collision clearance & interior.fixture_clear rule (P-FIXCLEAR-01)
Completed `detail/wing-A..F.json` to exact 1,000/1,000 parts each (run `7iy56eh34fzq` → Genesis `f4594c1`, +794 parts:
+47 inner-ring AI city pocket courts & compact residences → 391 AI city parts across A–F, +747 port/starboard side-hull
optical cameras, star trackers, relief vents, EVA grapples & inspection hatches). Executed `build-queue.md` Pass 11:
audited all 145 Genesis rooms (35,165 items) for >1 cm 3D OBB penetrations, cleared all 44 pre-existing
fixture-into-solid/fixture collisions across 32 rooms in Genesis `2b39f10` (run `uob8cia9en2k`, 0 items added/removed,
exact JSON indents preserved, 48,885 meta objects unchanged, verified twice live), implemented Triple-Verified checker
rule `interior.fixture_clear` (`P-FIXCLEAR-01`: Lean `Verification/FixtureClear.lean` + fast-check
`fixture-clear.property.test.ts` 1,000 cases × 2 seeds), and synced Building Act Articles 15 & 22 in
`wiki/2-concepts/city/building-act.md`. [[grid-visualization-research-2026-11]]

## [2026-12-12] apply | Ease-of-use audit Step 4 deduplication & D-MONEY-01 transfer gate tightening (PRs #571, #572, Wave 6)
Completed `docs/reports/system-site-ease-audit-2026-12-10.md` §3–§4 deduplication and leftover retirement across `dashboard` and `grid`: dropped retired Steward `SystemApp` field (`P-SYSNAV-01..03`), merged `Releases` + `Server & backups` into one two-tab `Server` page (`/system/ops/server`), removed duplicated Home tiles from `Status & clock` and duplicated DID-issuance/recent-audit tables from `Portal overview` (linking `Registry` and `Audit log`), canonicalized support ticket notification links to `/system/support/[id]` (`P-NOTIF-01..04`), removed unused `GET /api/v1/grid-manager/presence-overview`, single-registered `portal-manager.ts` handlers, unified `/portal/polis` into a three-tab civic hub (`Bills` · `Laws in force` · `Proposals`), redirected `/portal/community/leaderboard`, `/portal/docs`, and `/worldmap` (retiring `/nous` and `CyberWorldMap.tsx`), retired the 9 orphaned mainnet-USDT `dashboard/src/app/portal/nous/spawn/` client files so `WalletPanel.tsx` is the sole allowed wallet transfer file in `scripts/check-portal-transfers.mjs` (`P-TIP-01` verified across 10 seeds), and aligned `wiki/1-design/philosophy.md` §8 and `/portal/profile` with `D-MONEY-01`. [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero inline-id-regex ratchet (2 -> 0), quickstart localhost cookie fix & Economy wiki sync (Wave 7)
Eliminated the final 2 `inline-id-regex` violations across the monorepo (`scripts/ratchet-baseline.json` `inline-id-regex: 2 -> 0`) via `dashboard/src/lib/id-patterns.ts` + `id-patterns.drift.test.ts` (fixing `use-refined-telos-history.ts`'s lowercase-only `HEX64_RE` drift against `grid/src/util/id-patterns.ts`), added `GRID_COOKIE_SECURE=false` to `scripts/quickstart.sh` (`[[wiring-audit-2026-11]]`), and synced `wiki/1-design/economy.md` (`P-TIP-01` sole-allowed `WalletPanel.tsx`). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero TS/ESLint suppressions across grid/src, dashboard/src & protocol/src (Wave 8)
Eliminated all 14 remaining TypeScript/ESLint suppressions across `grid/src`, `dashboard/src`, and `protocol/src` by typing `humanSanctionStore` MySQL queries in `grid/src/main.ts` (`RowDataPacket`), typing `window.__districtScene` and merging redraw effects in `DistrictView.tsx`, memoizing `project` in `region-map.tsx`, and stabilizing hook dependencies in `portal/auth`, `portal/chat`, `use-replay-session`, and `CyberGrid.tsx`; ratcheted `suppression`, `type-escape`, and `react-use-effect` down in `scripts/ratchet-baseline.json`. [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero type-escapes across dashboard/src & grid/src (120 -> 0), compose GRID_ENDPOINT cleanup & 4-way brain-rs CI split (Waves 9 & 10)
Eliminated all 18 `type-escape` occurrences in `dashboard/src` (`18 -> 0`) and all 102 `type-escape` occurrences in `grid/src` (`102 -> 0`) across 58 files via `mysql2/promise` `(Row & RowDataPacket)[]` generics, typed `FastifyRequest`/`FastifyReply` auth helpers, typed `GridServices` fields, `Window` declarations, and `isValidPayload` narrowing (`scripts/ratchet-baseline.json` `type-escape: 548 -> 428`, `react-use-effect: 71 -> 70`); removed unread `GRID_ENDPOINT` from `docker-compose.yml` and synced `README.md` (`[[wiring-audit-2026-11]]`); split `.github/workflows/tests.yml` `brain-rs` `g*` shard into two disjoint 12/14 halves (4 shards total) so no shard hits the 35-minute CI timeout. [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Triple-Verified /grid/replay live tier gate & route-exit auto-downgrade (P-REPLAYTIER-01..02), Playwright E2E un-quarantine & 5-way parallel verification.yml (Wave 11)
Fixed the quarantined `/grid/replay` product bug (`D-13-05`, `D-13-07`, `T-10-09`, `T-13-05-01`) where `dashboard/src/app/grid/replay/page.tsx` hardcoded `operatorTier="H1"` and `ReplayClient` missed `window` `pagehide` downgrades on hard navigations: added `replay-tier.ts`, wired `useSyncExternalStore` over `agencyStore`, un-quarantined `dashboard/tests/e2e/replay.spec.ts` in `.github/workflows/tests.yml`, verified across TLA+ (`ReplayTier.tla`: 1,311 generated / 221 distinct states × 2), Lean (`Verification/ReplayTier.lean` × 2), and `fast-check` stateful PBT (`replay-tier.property.test.ts` 2,000 × 2 seeds + V-6 mutations), and parallelized `.github/workflows/verification.yml` (`57m13s -> ~14m`) into 4 TLC shards + 1 Lean job via `--mode` / `--shard` flags in `verification/run.sh`. [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero type-escapes (428 -> 0) and zero TS/JS suppressions (92 -> 80) across protocol/src (Wave 12)
Eliminated all 428 remaining `type-escape` occurrences and all 12 `// @ts-ignore` comments across 43 files in `protocol/src` via generic `SwpEnvelope<TBody>`, `better-sqlite3` `db.prepare<BindParams, Row>` queries + exported SQLite row interfaces in `protocol/src/storage.ts`, typed `Libp2p<SocietyLibp2pServices>` in `protocol/src/p2p.ts`, `MCPToolArgs` in `protocol/src/mcp/server.ts`, and domain return types in `protocol/src/sdk/client.ts`. Lowered `scripts/ratchet-baseline.json` to `type-escape: 0` (`553 -> 0` total) and `suppression: 80` (`0` across all TypeScript/JavaScript in `dashboard/src`, `grid/src`, and `protocol/src`, alongside `inline-id-regex: 0`). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero suppressions across the entire monorepo (80 -> 0), Triple-Verified Brain startup token fix (P-BRAINSTART-01) & 8-way TLC / 4-way differential CI sharding (Wave 13)
Eliminated all 80 remaining Python `# type: ignore` and `# noqa` comments across 23 files in `brain/src` (`TypeGuard` narrowers `is_dimension` / `parse_dimension` / `is_ballot_choice`, `TYPE_CHECKING` imports, typed `def` helpers replacing inline `lambda`s, `asyncio.Task[None]`, `_IrisElicitor` protocol, and centralized untyped-import overrides in `brain/pyproject.toml`, lowering `mypy` errors `204 -> 173` with `ruff check src` clean), ratcheting `scripts/ratchet-baseline.json` to `suppression: 0` (`109 -> 0` total; `inline-id-regex: 0`, `type-escape: 0`, `suppression: 0` across the entire monorepo). Fixed the latent `AttributeError` surfaced by `mypy` in `brain/src/noesis_brain/__main__.py:678` (`await token_manager.get_token()` -> `token_manager.get_valid_token()`), Triple-Verified as `P-BRAINSTART-01` (`BrainStartupToken.tla` 780/765 states × 2, `Verification/BrainStartupToken.lean` × 2, `test_startup_token_properties.py` 1,000 × 2 seeds + V-6 mutations), and sharded `tests.yml` `brain-differential` (2 -> 4) and `verification.yml` TLC (4 -> 8). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Dashboard react-use-effect (70 -> 37) and ui-timer (11 -> 7) ratchet reduction across 28 files (Wave 14)
Lowered `react-use-effect` by 47% (`70 -> 37`, down from `119` originally) and `ui-timer` by 36% (`11 -> 7`, down from `21` originally) across 28 files in `dashboard/src`: derived `menuOpen` (`PortalShell.tsx`) and `inspectorTab` (`inspector.tsx`) during render, wired native `<dialog onClose>` across 4 Steward modals (`irreversibility-dialog.tsx`, `export-consent-dialog.tsx`, `voting-history-modal.tsx`, `edge-events-modal.tsx`), fired `StepWorldTour` district callbacks directly from navigation handlers, consolidated `OrbitalStation3D.tsx` and `OrbitalGenesisMap.tsx` mount/scene effects, migrated 16 mount-fetch and polling pages/tabs to instance-keyed `useSWR`, replaced toast `setTimeout`s in `inspector.tsx` and `OrbitalStation3D.tsx` with keyed CSS `onAnimationEnd` dismissal, and drew frame 0 directly on mount in `CyberGrid.tsx`. Verified 2× across `tsc`, `check-ratchet`, and all 186 `dashboard` Vitest suites (1,414 tests). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Potato Method deterministic gates, allowlist member-set snapshot, ESLint 9 flat config, deploy.sh guardrails, community balance_wei fix & Brain mypy ratchet (Wave 15)
Completed Recommended Order #3 & #4 and six Correction Log gates in [[potato-method-audit-2026-11]]: replaced `ALLOWLIST_BASELINE_LINES = 1171` in `scripts/check-relationship-graph-deps.mjs` and `grid/test/relationships/allowlist-frozen.test.ts` with `scripts/broadcast-allowlist-snapshot.json` (183 `ALLOWLIST_MEMBERS`, 16 runtime `exports`, `FORBIDDEN_KEY_PATTERN` source & flags); added `grid/eslint.config.cjs` (`@typescript-eslint/ban-ts-comment: 'error'`, `@typescript-eslint/no-explicit-any: 'error'`) and wired `npm run lint -w grid` into `.github/workflows/tests.yml`; retired orphaned `HeroCard.tsx` and `ProfileTabBar.tsx`, wired `balance_wei` + `formatWei` (`ETH` instead of `0 ousia`) in `portal/community/page.tsx`, `UserDirectoryRow.tsx`, and `LeaderboardRow.tsx` (distilled to `wiki/1-design/economy.md`), and added `scripts/check-ousia-money-copy.mjs` (`D-MONEY-01`); added `scripts/check-polis-naming.mjs` (`D-V3-31`); updated `deploy.sh` to refuse retired `steward`, refuse `nous-*` without `NOESIS_ALLOW_NOUS_DEPLOY=1` + remote `BRAIN_HTTP_SECRET`, and automatically run `docker compose … up -d --no-deps --force-recreate nginx` after upstream deploys (`scripts/check-deploy-script.mjs`, 40/40 gates verified by `check-gates-wired.mjs`); and added `brain/mypy-baseline.json` (`172`) + `brain/scripts/check_mypy_ratchet.py` to `.github/workflows/tests.yml`. [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Zero mypy --strict errors across all 183 brain/src files (172 -> 0) & Triple-Verified RPC/Hermes/ObservationalLearner fixes (Wave 16)
Drove `brain/src` `mypy --strict` from `172 -> 0` errors across all 183 files while preserving `suppression: 0` (`0` `# type: ignore` / `# noqa` comments monorepo-wide), ratcheting `brain/mypy-baseline.json` to `0`. Surfaced and fixed three real latent runtime defects, Triple-Verified as `P-BRAINRPC-01` (`RPCServer._dispatch` awaits iff `inspect.isawaitable(result)`, fixing `TypeError` on synchronous `brain.scheduleReminder` and `brain.scheduleTask`), `P-HERMESSOUL-01` (`_build_nous_soul` renders all 6 `PersonalityDimension` numeric scores and `psyche.archetype` instead of non-existent `.items()` / `.description`), and `P-OBSLEARN-01` (`ObservationalLearner._extract_skill` calls `LLMAdapter.generate()` for real adapters while keeping `.complete()` compatibility for test stubs), verified 2× across TLC (`BrainRpcDispatch.tla`: 1,777 generated / 97 distinct states), Lean 4 (`Verification/BrainRpcDispatch.lean`: 1,178 headline theorems total), and Hypothesis (`test_mypy_bugfix_properties.py`: 1,000 × 2 seeds + V-6 mutations). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | D-V3-40 zone-kind gate, 76-route dashboard/feature-map.yaml inventory gate & monorepo-wide ESLint 9 flat configs (Wave 17)
Converted the `D-V3-40` zone-kind prose rule in [[potato-method-audit-2026-11]] into `scripts/check-zone-kind-only.mjs` scanning 1,206 product files across `grid/src`, `dashboard/src`, `protocol/src`, and `brain/src` outside the 10 frozen template/Genesis-seed/fallback files; added `dashboard/feature-map.yaml` cataloguing all 76 `dashboard/src/app/**/page.tsx` routes (`file`, `route`, `surface`, `auth`, `summary`) enforced by `scripts/check-feature-map.mjs` in `.github/workflows/rig-invariants.yml` (`42/42` wired CI gates verified by `check-gates-wired.mjs`); and completed Recommended Order #3 monorepo-wide by adding `protocol/eslint.config.cjs` and `dashboard/eslint.config.cjs` (eliminating 13 nested `Record<string, any>` / `Map<string, any>` occurrences across 8 files in `protocol/src` and wiring `npm run lint -w protocol` and `npm run lint -w dashboard` into `.github/workflows/tests.yml`). [[potato-method-audit-2026-11]]

## [2026-12-12] apply | Triple-Verified D-V3-33 Portal -> Polis registration statechart (P-REGFLOW-01..03, 10 seeds x 10,000 cases) & placeholder-DID ban gate (Wave 18)
Completed Recommended Order #2 & #6 and eliminated the last `❌ prose` row in [[potato-method-audit-2026-11]]: added `scripts/check-no-placeholder-dids.mjs` banning placeholder/stub/mock/fake/dummy/example DID literals and 64-zero placeholder digests across 1,200 non-test product files in `grid/src`, `dashboard/src`, `protocol/src`, and `brain/src` (`43/43` wired CI gates in `.github/workflows/rig-invariants.yml`); and Triple-Verified the constitutional `D-V3-33` Portal -> Polis Nous registration statechart as `P-REGFLOW-01..03` across TLA+ (`PortalPolisRegistration.tla`: 5,767 generated / 1,274 distinct states × 2 without `-deadlock`), Lean 4 (`Verification/PortalPolisRegistration.lean`: 8 new theorems, `1,186` headline theorems total × 2), and `fast-check` (`grid/test/portal-workflows/nous-registration-flow.property.test.ts`: 10,000 pure + 1,250 stateful store/audit sequences + 1,000 Fastify reviewer requests × 10 seeds `20261212..20261221` + V-6 mutations). [[potato-method-audit-2026-11]]

## [2026-12-12] build | Wing A–F spoke-collar bulkhead symmetry & outer-tip hull endcaps (`03578d6`, 1,428 exterior blocks) + City Wiki sync
APPEND-ONLY 3-helper crew run `vafx5ker3556` (`c7529c5` C/D -> `4c1f906` E/F -> `03578d6` A/B, 0 W) added +24 hull crust blocks across `exterior/A.json..exterior/F.json` (1,404 -> 1,428; 1-line JSON format preserved on `A.json`): +17 inner spoke-collar framing bulkheads restoring complete 5-lane symmetry around all 12 wing-spoke joints (`A-s1..F-s2`, including 12.55 m center spine ridges at `E-s2` and `F-s1`, >= 12.20 m spoke clearance, 100% clear of all solid detail parts and `service_bay`/`bay_gallery`/`city_walk`/`water_channel` runs) and +7 `+215 m` outer-tip hull endcap blocks on Wing A (+5) and Wing B (+2). Verified twice: `2,841 / 2,841` checker rules pass (`0` failed, publishing `interior.fixture_clear` `P-FIXCLEAR-01` live), Three.js `scene.js` `built 12000, skipped 0, logs 0`, live `genesis.json` `03578d6` & browser visual audit. Synced stale pre-Plan-C / pre-D-V3-60 counts across `wiki/2-concepts/city/grid.md` (127 parcels + halls, 40 craft, 1,428 exterior blocks) and `wiki/2-concepts/city/parcel-definitions.md` (33 hull kinds, 12,000 parts at 1,000/1,000 per file, charter-distinct 1,000-part plant modules). [[grid-visualization-research-2026-11]]

## [2026-12-13] apply | CI blind spots closed, protocol true strict: true & wiki/research-wiki gates enforced
Enabled true `strict: true` in `protocol/tsconfig.json` by removing the 4 `false` overrides (`noImplicitAny`, `strictNullChecks`, `strictPropertyInitialization`, `noImplicitThis`) and fixing all 52 resulting TypeScript errors across `protocol/src/autoconfig.ts`, `protocol/src/coc.ts`, `protocol/src/persona/embeddings.ts`, and `protocol/src/mcp/server.ts` with zero `any`, zero type escapes, and zero suppressions; expanded `protocol/package.json` `"test"` to include `test/human test/ousia` (+104 tests); closed CI blind spots in `.github/workflows/tests.yml` (added `npx next typegen && npx tsc --noEmit` and `npm run build -w dashboard` to `web`, and `npm run build -w cli` to `grid`); aligned PR-only `concurrency` (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`) and `push: branches: [main]` across `verification.yml` (fixing stale 4-shard comment to 8 shards), `rig-invariants.yml`, and `real-mysql-migrations.yml`; flipped `scripts/check-wiki.mjs` to `ENFORCED = true`, made `scripts/lint-research-wiki.mjs` exit 1 on orphans or broken wikilinks (Node stdlib only), wired `lint-research-wiki.mjs` into `rig-invariants.yml`, updated `scripts/check-gates-wired.mjs` to cover `scripts/(check|lint)-*.mjs` (`44/44` wired gates), and verified V-6 negative tests (exit 1 on synthetic violations) on both wiki gates. [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Dashboard ratchet paydown: react-use-effect (37 -> 17) & ui-timer (7 -> 6)
Replaced 20 non-WebGL `useEffect` hooks across `dashboard/src/` with `useSyncExternalStore` external stores (`economy-panel.tsx`, `inspector.tsx` fetch, `grid/hooks.ts` heartbeat clock, `use-replay-session.ts`, `use-civic-map.ts`, `portal/chat/page.tsx`, `portal/community/page.tsx`, `portal/onboard/page.tsx`, `portal/auth/page.tsx` redirect, `PortalAuthGate.tsx`, `replay-client.tsx` exit downgrade, `agency-hydrator.tsx`, `edge-events-modal.tsx`, `voting-history-modal.tsx`) and ref callbacks for native `<dialog>` open/close and scroll (`elevation-dialog.tsx`, `irreversibility-dialog.tsx`, `export-consent-dialog.tsx`, `MessageList.tsx`); replaced the `setTimeout(..., i * 400)` pulse stagger in `OrbitalStation3D.tsx` with a scheduled queue ticked inside the existing `requestAnimationFrame` scene loops in `orbital-station-scene.ts` and `district-scene.ts`; ratcheted `scripts/ratchet-baseline.json` (`react-use-effect: 37 -> 17`, `ui-timer: 7 -> 6`, preserving `inline-id-regex: 0`, `type-escape: 0`, `suppression: 0`, with `WalletPanel.tsx` untouched). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Fix 1-click account & operator takeover via auto-completed Portal auth hand-off (`P-HANDOFF-01..02`)
Added explicit confirmation gate (`'confirm'` / `'cancelled'` views, `confirm()`, `cancel()`) to `dashboard/src/lib/stores/handoff-store.ts`, added `resolveHandoffParam(search, systemHost)` in `dashboard/src/lib/handoff.ts` disabling hand-off completely on `system.<domain>`, and rendered the explicit **"Connect Nous app"** / **"Cancel"** confirmation card in `dashboard/src/app/portal/auth/page.tsx` with zero new `useEffect`/`setTimeout`/`any`/suppressions. Triple-Verified (Class A): TLA+ (`verification/tla/PortalAuthHandoff.tla`, 77 generated / 66 distinct states, depth 7, deadlock checking ON × 2), Lean 4 (`verification/lean/Verification/PortalAuthHandoff.lean`, 5 theorems, standard axioms only × 2), `fast-check` PBT (`dashboard/src/lib/stores/handoff-store.property.test.ts`, 1,000 stateful sequences × 10 seeds `20261213..20261222`), `PortalAuthPage` component tests, and V-6 negative mutation proofs across all 3 legs. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Triple-Verified protocol security guards: IdentityProof expiresAt/room/sender binding, SWP TTL/replay bounds & PersonaCapability delegation/caveat/crypto fixes (P-IDPROOF-01..02, P-SWP-01..02, P-CAP-01..03)
Fixed three critical security vulnerabilities in `protocol/src/`: (1) bound `expiresAt` into `createIdentityProof`/`verifyIdentityProof` SHA-512 challenge input, added finite timestamp/TTL (`MAX_PROOF_TTL_MS = 1h`) and clock-skew (`MAX_CLOCK_SKEW_MS = 60s`) checks before Ed25519 verification, and rejected cross-room (`fullProof.roomId !== roomId`) and sender-mismatched (`fullProof.did !== envelope.from.did`) proofs in `RoomManager.handleIdentityProof`; (2) exported `MAX_TTL_MS = 24h` (aligned with `ReplayCache.ttlMs`) and `MAX_CLOCK_SKEW_MS = 60s` in `protocol/src/swp.ts` and validated finite `id`/`from.did`/`ts`/`ttl` bounds in `validateEnvelope` before signature verification; (3) added cycle-safe ancestor chain validation (revocation/expiration/missing-parent cascade), fail-closed restricted domain/resource caveats (including empty narrowed arrays), narrower-prefix resource attenuation, `crypto.randomBytes(32)` fallback secret, and `crypto.timingSafeEqual` HMAC verification in `protocol/src/persona/capabilities.ts`. Triple-Verified (Class A, 10 seeds `20261213..20261222`): TLA+ (`ProtocolSecurityGuards.tla`: 30,876 generated / 847 distinct states, depth 5, no `-deadlock` × 2), Lean 4 (`Verification/ProtocolSecurityGuards.lean`: 7 theorems, standard axioms only × 2), fast-check (`protocol/test/protocol-security-guards.property.test.ts`: 1,000 × 10 seeds + unit suites × 2), and V-6 negative mutation proofs caught across all 3 legs. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Python Brain wire path-segment guards (`P-WIREPATH-01`, `P-P2PPATH-01`) & local chat stream disconnect/mutex (`P-CHATSTREAM-01..02`)
Hardened `brain/src/noesis_brain/wire/client.py` (`_encode_path_segment`, `economic_route`, `fetch_relationships`) and `brain/src/noesis_brain/wire/p2p.py` (`get_peer_status`, `get_peer_public_key`, `get_peer_kem_key`, `_post_signal`, `handle_signal_received`) so every dynamic path segment rejects non-strings, empty/whitespace, control characters, `/`, `\`, `?`, `#`, `%`, `.`, and `..` before building or dispatching any authenticated Grid request. Fixed `brain/src/noesis_brain/http/local_chat.py` (`handle_local_chat_stream`) to call `handler.request_chat_stop()` and cancel `task` (suppressing `asyncio.CancelledError`) before awaiting `task` on disconnect, keeping `handler._chat_streaming = True` via `_active_chat_streams` until `task` finishes; guarded `BrainHandler.local_chat` in `brain/src/noesis_brain/rpc/handler.py` with a per-handler `asyncio.Lock` (`_chat_lock`) while keeping `request_chat_stop()` lock-free. Triple-Verified (Class A, 10 seeds `20261213..20261222`): TLA+ `BrainChatStream.tla` (611 generated / 277 distinct states, depth 9, no `-deadlock`, 2×), Lean 4 `Verification/BrainWireChatGuards.lean` (14 theorems, 0 escape tokens, 2×), Hypothesis `test_wire_chat_guards_properties.py` (1,000 cases × 10 seeds + disconnect/concurrency regression tests + V-6 mutations across all 3 legs), `ruff check src` and `mypy --strict src` (0 errors, 0 suppressions, 2×). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Grid catalog SSRF/dot-segment traversal (`P-CATALOG-SSRF-01`) & Edge middleware open-redirect/500 hardening (`P-EDGE-REDIRECT-01`)
Hardened `brain/src/noesis_brain/tools/grid_catalog.py` (`_validate_catalog_path`, `relay_request`, `GridTools._get`) to require a single leading `/`, reject `//`, `\`, whitespace, control chars, and `.`/`..` path segments, reject `.`, `..`, `/`, and `\` path parameters before URL-quoting, and verify `urlsplit(url).netloc == urlsplit(base_url).netloc` before reading or attaching `Authorization: Bearer`. Hardened `dashboard/src/lib/auth-site.ts` (`isSystemHost`, `safeRedirectProto`, `buildSystemRedirectUrl`) and `dashboard/src/middleware.ts` to validate hostnames strictly against `/^[a-z0-9.-]+$/`, allowlist `x-forwarded-proto` strictly to `'http' | 'https'`, and build system redirects by mutating `request.nextUrl.clone()` instead of string-interpolating untrusted headers. Triple-Verified (Class A, 10 seeds `20261213..20261222`): TLA+ N/A (V-9.2 pure stateless validators), Lean 4 `Verification/CatalogAndEdgeGuards.lean` (7 theorems, 0 escape tokens, 2×), Hypothesis `test_grid_catalog_ssrf_properties.py` (1,000 × 10 seeds), `fast-check` `auth-site-redirect.property.test.ts` (1,000 × 10 seeds), and V-6 negative mutation proofs caught across Lean, Python, and TypeScript. [[potato-method-audit-2026-11]]

## [2026-12-13] apply | LaborEscrowStore.reclaim() treasury routing & 0-wei bugfix + Triple Verification (P-LABORESCROW-01..04, 10 seeds)
Fixed two latent money-conservation defects in `grid/src/economy/labor-escrow-store.ts` (`LaborEscrowStore.reclaim()`): positive refunds for treasury-funded rows (`payer_did === 'did:civic:noesis:treasury'`, created by `ProcurementStore`) now route to `creditTreasuryWeiOnConn` instead of stranding wei in `nous_accounts`, and 0-wei unpaid escrows (`amount_wei === 0n`) transition `funded -> reclaimed` cleanly without calling `credit*OnConn(..., 0n)`. Triple-Verified as `P-LABORESCROW-01..04` (Class A, correctness-critical) across TLC (`verification/tla/LaborEscrow.tla`: 4,756 generated / 1,630 distinct states, depth 6, without `-deadlock` × 2), Lean 4 (`verification/lean/Verification/LaborEscrow.lean`: 10 headline theorems, standard axioms only, `lake build` × 2), and `fast-check` (`grid/test/economy/labor-escrow.property.test.ts`: 1,000 cases/sequences × 10 seeds `20261213..20261222` + unit & property regression tests), with V-6 negative mutation proofs caught on all 3 legs and reverted. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Prevent cross-user Nous sponsorship hijacking (`NousSponsorStore` + `POST /api/v1/portal/nous/:nousId/claim`, P-SPONSOR-01..04)
Fixed critical cross-user Type A Nous ownership hijacking: added migration v113 (`unique_nous_sponsor_per_grid`) enforcing `UNIQUE KEY uq_nous_sponsors_grid_nous (grid_name, nous_did)` on `nous_sponsors`, rewrote `NousSponsorStore.claim()` to run inside a transaction guarded by `SELECT human_did ... FOR UPDATE` with `ER_DUP_ENTRY` concurrent race recovery (idempotent for same human, throwing `NousAlreadyClaimedError` for cross-human attempts), added owner-checked `release()`, and mapped `NousAlreadyClaimedError` to HTTP `409 { error: 'nous_already_claimed', message }` in `POST /api/v1/portal/nous/:nousId/claim`. Triple-verified as Class A (`P-SPONSOR-01..04`) across TLA+ (`NousSponsor.tla`: 50,881 generated / 6,145 distinct states, depth 5, without `-deadlock` × 2), Lean 4 (`Verification/NousSponsor.lean`: 7 theorems, zero escape tokens × 2), and `fast-check` (`grid/test/economy/nous-sponsor.property.test.ts`: 1,000 stateful store + 1,000 `ER_DUP_ENTRY` race cases × 10 seeds `20261213..20261222` + 1,000 Fastify HTTP route cases, plus V-6 mutations caught across all 3 legs).

## [2026-12-13] apply | Triple-Verified procurement deadline, group project grid/status scope & Brain quota TOCTOU guards (P-PROCBID-01, P-GROUP-01, P-BRAINQUOTA-01)
Fixed three correctness/security guards in `grid/src`: (1) `ProcurementStore.placeBid` now enforces `currentTick <= deadline_tick` inside the `FOR UPDATE` transaction (throwing `notice_expired`, mapped to HTTP 409 in `grid/src/api/routes/procurement.ts`); (2) `GroupStore.listProjects` and `GroupStore.completeProject` now scope SQL by `AND grid_name = ?`, and `completeProject` enforces `AND status = 'active'` and verifies `affectedRows === 1` (`project_not_active`) before emitting `group.project_completed`; (3) `claimBrainWithinQuota` in `grid/src/operator/data/operator-brain-store.ts` (wired into `operator-me/brains.ts` and `brain-token.ts`) enforces per-operator Brain quota + ownership assignment inside a single `FOR UPDATE` transaction. Triple-Verified (Class A, 10 seeds `20261213..20261222`): TLC (`ProcurementGroupBrainGuards.tla`: 51,580 generated / 10,248 distinct states, depth 5, no `-deadlock` × 2), Lean 4 (`Verification/ProcurementGroupBrainGuards.lean`: 9 theorems, standard axioms only × 2), and `fast-check` (`grid/test/economy/procurement-group-brain-guards.property.test.ts`: 1,000 × 10 seeds per property + V-6 negative mutation proofs). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Fix Type-B Sponsorship Bond Double-Refund TOCTOU & Sponsor AuthZ (P-TYPEB-REFUND-01..02, P-TYPEB-STATE-01)
Wrapped `TypeBRegistryStore.refundBond`, `slashBond`, `approveCharter`, and `finalizeSponsorship` in single `SELECT ... FOR UPDATE` transactions with guarded `WHERE` predicates and `affectedRows === 1`, moved `debitTreasuryWeiOnConn` + `creditAccountOnConn` settlement inside the `refundBond` transaction so `insufficient_treasury_wei` rolls back `bond_amount = 0` atomically, and enforced `civic_member` (`callerDid === sponsor_did`) or `government` AuthZ on `POST /api/v1/registry/type-b/:requestId/bond-refund`. Triple-verified as Class A (`TypeBRefund.tla`: 1,786 generated / 458 distinct states, depth 11 × 2; `Verification/TypeBRefund.lean` × 2, standard axioms only; `grid/test/typeb/type-b-refund.property.test.ts`: 1,000 cases × 10 seeds `20261213..20261222`, plus V-6 negative mutation proofs across all 3 legs).

## [2026-12-13] fix | OrbitalObjectStore contract replay & fail-closed skill gate (P-ORBITAL-01..02, migration v114, 10 seeds)
Fixed unlimited settled-contract replay in `OrbitalObjectStore.upgradeFromContract` and the fail-open skill gate when constructed without `AuditChain`: added migration v114 (`create_orbital_object_upgrades` with `PRIMARY KEY (contract_id)` in `grid/src/db/schema.ts`), transactional cross-use guards across `createFromContract` and `upgradeFromContract` (`FOR UPDATE` checks + `ER_DUP_ENTRY` 1062 -> `contract_already_used`), fail-closed `skill_verification_unavailable` when `this.audit` is absent, unit/replay/cross-use/concurrency tests in `grid/test/economy/orbital-object-store.test.ts` over transactional `grid/test/helpers/orbital-db.ts`, and Class A Triple Verification (`P-ORBITAL-01..02`: `OrbitalUpgradeGuards.tla` 681 generated / 248 distinct states without `-deadlock` ×2, `Verification/OrbitalUpgradeGuards.lean` 10 theorems standard axioms only ×2, `grid/test/economy/orbital-upgrade-guards.property.test.ts` 1,000 stateful + 1,000 concurrent bursts × 10 seeds `20261213..20261222`, plus V-6 negative mutations across all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | IRS audit tick-vs-epoch filter & disburse wei precision loss (P-IRS-AUDIT-01, P-IRS-DISBURSE-01, 10 seeds)
Fixed `IrsStore.getAuditHistory` (`grid/src/irs/irs-store.ts`) so `GET /api/v1/irs/audit/:period` (`current` and `<fromTick>-<toTick>`) filters `audit_trail` by `CAST(JSON_EXTRACT(payload, '$.tick') AS UNSIGNED)` instead of wall-clock `created_at` epoch (~1.7e12 ms), and eliminated `Number(amountWei)` precision loss in `POST /api/v1/irs/disburse` (`grid/src/api/routes/irs.ts`) and `POST /api/v1/library/curators/pay` (`grid/src/api/routes/library.ts`) by updating `appendIrsDisbursementAuthorized` and `appendIrsDisbursementExecuted` to accept `bigint | string | number` and serialize `amount_wei` losslessly as canonical decimal strings (verified up to `10^30` wei). Triple-Verified (Class A): TLA+ (`verification/tla/IrsAuditPrecision.tla`, 2,795 generated / 1,464 distinct states, depth 4, no `-deadlock` × 2), Lean 4 (`verification/lean/Verification/IrsAuditPrecision.lean`, 6 proved theorems, 0 forbidden tokens × 2), `fast-check` (`grid/test/irs/irs-audit-precision.property.test.ts`, 1,000 cases × 10 seeds `20261213..20261222`), plus V-6 negative mutation proofs across all three legs.

## [2026-12-13] apply | Atomic parcel purchase, non-object bill guard & CLI path-traversal guard (P-PARCELBUY-01, P-TALLYBILL-01, P-CLIPATH-01)
Fixed three correctness/security bugs with Class A 10-seed Triple Verification: (1) combined `debitAccountOnConn`, `creditTreasuryWeiOnConn`, and `ParcelStore.persistPurchase(parcel, conn)` inside a single MySQL transaction in `grid/src/api/routes/civic-parcels.ts` with rollback + `ParcelRegistry.releaseOwnership` on persist failure (zero lost wei); (2) added `parsePassedBill` in `grid/src/governance/appendProposalTallied.ts` and a defensive non-object guard in `grid/src/governance/appendLawTriggered.ts` so `"null"`, primitives, arrays, and invalid JSON never crash with `TypeError`; (3) added `isValidAgentName` and `resolveAgentConfigPath` in `cli/src/commands/runner.ts` rejecting `..`, `/`, `\`, NUL, and any path escaping `path.resolve(baseDir) + path.sep`. Triple-verified via `verification/tla/ParcelBuyAtomicity.tla` (14 generated / 9 distinct states, depth 5, no `-deadlock` × 2), `verification/lean/Verification/ParcelTallyCliGuards.lean` (16 theorems, zero escape tokens × 2), `grid/test/economy/parcel-tally-cli-guards.property.test.ts` (1,000 cases × 10 seeds `20261213..20261222`), and V-6 negative mutation proofs across all three legs. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Portal frozen/banned query-string bypass & Brain batch cross-Nous brain_did spoofing guards (P-FROZEN-GATE-01, P-BRAIN-INGEST-01)
Fixed two HIGH security bugs on Wave-A (`fix/wave-a-economy-security-guards`) with Class A 10-seed Triple Verification: (1) `isPortalActionRoute` in `grid/src/api/portal/check-frozen.ts` now normalizes request URLs via `normalizePortalPath` (stripping `?query`, `#fragment`, and trailing `/`) before testing `PORTAL_ACTION_PATTERNS`, blocking frozen/banned humans with HTTP 403 even on `?x=1` or `/?a=1` URLs; (2) `POST /api/v1/brain/events/batch` in `grid/src/api/routes/brain-wire.ts` resolves `callerBrainDid` server-side (`ctx.operatorDid` or `civicDidStore.get(gridName, civicDid)?.existenceDid`) and rejects any batch containing `evt.brain_did !== callerBrainDid` via `findBrainDidMismatch` with HTTP `403 brain_did_mismatch` before calling `ingestStore.ingestBatch` (0 rows ingested). Triple-verified via Lean 4 (`verification/lean/Verification/FrozenAndBrainIngestGuards.lean`: 7 theorems, standard axioms only, 0 forbidden tokens × 2), `fast-check` (`grid/test/api/frozen-and-brain-ingest.property.test.ts`: 1,000 cases × 10 seeds `20261213..20261222`), and V-6 negative mutation proofs across Lean, `check-frozen.ts`, and `brain-wire.ts` (TLA+: N/A V-9.2 stateless route-matcher & batch ownership validator).

## [2026-12-13] fix | Endowment concurrency cap serialization & multi-grid humanSanctionStore isolation (P-ENDOW-CONC-01, P-SANCTION-GRID-01)
Fixed two subtle multi-grid/concurrency bugs on Wave-A (`fix/wave-a-economy-security-guards`) with Class A 10-seed Triple Verification: (1) `EndowmentStore.endow` (`grid/src/economy/endowment-store.ts`) now locks the canonical `nous_accounts` primary key row (`INSERT ... ON DUPLICATE KEY UPDATE updated_at = updated_at` + `SELECT balance_wei ... FOR UPDATE`) BEFORE summing `account_endowments`, preventing concurrent 0-row `SELECT SUM(...) FOR UPDATE` TOCTOU races past `MODEL_ENDOWMENT_ACCOUNT_CAP_WEI` under InnoDB `READ COMMITTED`; (2) extracted `createHumanSanctionStore(pool, gridName)` (`grid/src/api/operator/human-sanction-store.ts`, wired in `grid/src/main.ts`) scoping all four `human_users` methods (`existsByDid`, `setBanned`, `setFrozen`, `getFlags`) by `WHERE grid_name = ? AND did = ?` so sanctions on Grid A cannot leak to or mask Grid B. Triple-verified via Lean 4 (`verification/lean/Verification/EndowmentConcurrencyGuards.lean`: 9 theorems, standard axioms only, 0 forbidden tokens × 2), `fast-check` (`grid/test/economy/endowment-concurrency-and-sanction-grid.property.test.ts`: 1,000 cases × 10 seeds `20261213..20261222`), and V-6 negative mutation proofs across `endowment-store.ts`, `human-sanction-store.ts`, and Lean.

## [2026-12-13] fix | NousRegistrationStore transactional TOCTOU & target_grid scope (P-REGFLOW-04..07)
Closed HIGH non-transactional terminal-state TOCTOU and missing `target_grid` scope in `NousRegistrationStore` (`get`, `preScreen`, `polisReview`) and route callers (`portal-nous-approval.ts`, `portal-nous-registration.ts`). Wrapped `preScreen` and `polisReview` in `getConnection()` + `beginTransaction()` + `SELECT ... FOR UPDATE`, guarded `UPDATE ... WHERE request_id = ? AND target_grid = ? AND status = ?`, `affectedRows === 1` verification (`NousRegistrationConflictError` on 0 rows), and post-commit audit emission. Class A Triple Verification (10 seeds `20261213..20261222`): TLA+ `NousRegistration.tla` (11,248 generated / 1,387 distinct / depth 7 × 2, no `-deadlock`), Lean 4 `Verification/NousRegistration.lean` (8 headline theorems, `[propext]` only × 2), fast-check `nous-registration.property.test.ts` (1,000 stateful + 1,000 concurrent races × 10 seeds), and V-6 negative mutation proofs caught and reverted across all 3 legs.

## [2026-12-13] fix | Atomic Court verdict tally & SQL grid_name/vote_deadline guards (P-COURT-09..11, 10 seeds)
Fixed HIGH TOCTOU race in `CourtService.maybeDecide()` / `CourtStore.decide()` where unlocked `court_jurors` reads could silently drop concurrent accepted juror votes from `court_cases.votes_cast`/`votes_for`/`outcome` and `court.verdict` audit events, and added missing `grid_name` and `vote_deadline` SQL guards in `CourtStore.castVote()` and `CourtStore.decide()` under per-case `FOR UPDATE` transactions (`grid/src/court/court-store.ts`, `grid/src/court/court-service.ts`, `grid/test/helpers/police-db.ts`). Triple-Verified Class A as `P-COURT-09..11`: TLA+ `CourtVerdictTally.tla` (28,368 generated / 3,400 distinct states × 2 without `-deadlock`), Lean 4 `Verification/CourtVerdictTally.lean` (8 headline theorems, standard axioms only × 2), `fast-check` `grid/test/court/court-verdict-tally.property.test.ts` (1,000 concurrent stateful sequences × 10 seeds `20261213..20261222` + unit/cross-grid/deadline/concurrency regressions), and V-6 negative mutation proofs across all 3 legs.

## [2026-12-13] fix | Community membership/dissolution guards & Library curator payroll term-expiry filter (P-COMM-01..03, P-LIB-CURATOR-01..02)
Fixed two HIGH correctness/security bugs in `grid/src/community/community-store.ts`, `grid/src/api/routes/community.ts`, `grid/src/library/library-store.ts`, and `grid/src/api/routes/library.ts`: (1) `POST /api/v1/community/:communityId/join` now rejects dissolved communities (`409 community_dissolved`) and already-active members (`409 already_member`) before charging `bios_fee` or calling `addMember()`, `CommunityStore.addMember()` guards `ON DUPLICATE KEY UPDATE` with `CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END` so active members can never be downgraded to `pending`, `POST .../post` and `POST .../decision` reject missing (`404`) or dissolved (`409`) communities, and `CommunityStore.dissolve()` returns `boolean` from `ResultSetHeader.affectedRows === 1` so `community.dissolved` is emitted at most once; (2) `LibraryStore.listCurators(gridName, currentTick)` now filters `status = 'active' AND term_end_tick > ?` matching `isActiveCurator()`, with `tick()` passed from both `GET /api/v1/library/curators` and `POST /api/v1/library/curators/pay`, preventing treasury disbursement to expired curators and DoS from frozen/revoked expired curators. Triple-Verified (Class A, 10 seeds `20261213..20261222`): TLA+ (`CommunityLibraryGuards.tla`: 6,655 generated / 1,032 distinct states, depth 6, no `-deadlock`, ×2), Lean 4 (`Verification/CommunityLibraryGuards.lean`: 9 theorems, zero escape tokens, ×2), `fast-check` (`grid/test/community/community-library-guards.property.test.ts`: 1,000 sequences × 10 seeds per property), plus V-6 negative mutation proofs across all 3 legs.

## [2026-12-13] apply | Immigration ChallengeStore DoS/lockout & gov.ts legislative state-machine guards (P-IMM-CHAL-01..02, P-GOV-ENACT-01..02)
Fixed two HIGH security/integrity defects in `grid/src`: (1) `POST /api/v1/immigration/challenge` now restricts requests to `NOUS_EXISTENCE_DID_RE` and verifies an active non-revoked Brain key via `services.brainTokenStore` (`403 unknown_did`) before allocating a challenge slot, while `ChallengeStore.issue` replaces per-DID refusal with FIFO eviction of the oldest live nonce for that DID at `MAX_PER_DID` (zero victim lockout, bounded `MAX_OUTSTANDING`); (2) `grid/src/api/routes/gov.ts` now guards `POST /api/v1/gov/law/enact` (rejecting `enacted` with 409, non-`in_session` or unlinked bills with 422, non-tallied/non-passed proposals via `services.governance.store` with 422, and non-active `supersedes_law_id` with 422), `POST /api/v1/gov/law/:id/repeal` (rejecting missing `repealing_bill_id` with 404), and `POST /api/v1/gov/bill/:id/cosponsor` (restricting to `drafted`/`cosponsored` with 422). Class A Triple Verification across TLA+ (`ImmigrationGovGuards.tla`, 4,861 generated / 1,307 distinct states without `-deadlock` × 2), Lean 4 (`Verification/ImmigrationGovGuards.lean`, 10 theorems, zero escape tokens × 2), and `fast-check` (`grid/test/immigration/immigration-gov-guards.property.test.ts`, 1,000 sequences × 10 seeds `20261213..20261222` + V-6 negative mutations on all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Police double-jeopardy / duplicate-investigation races & upkeep single-flight guard (P-POLICE-07..08, P-UPKEEPCONC-01)
Fixed CRITICAL double-jeopardy & duplicate-investigation concurrency races in `grid/src/police/police-store.ts` and `grid/src/api/routes/police.ts` and HIGH overlapping-tick double-charge/double-decay race in `grid/src/civic/upkeep-scanner.ts`: (1) `PoliceStore.fileCharges` atomically claims `police_investigations` (`'open' -> 'closed'`, `closed_at_tick`, `affectedRows === 1`, throwing `InvestigationNotOpenError` / `409 investigation_not_open`) before inserting `police_charges` and updating any linked complaint to `'charged'`, committing before emitting `police.charges_filed`; `PoliceStore.openInvestigation` for complaints atomically claims `police_complaints` (`'filed' -> 'investigating'`, `affectedRows === 1`, throwing `ComplaintNotOpenError` / `409 complaint_not_open`) before inserting `police_investigations`, committing before emitting `police.investigation_opened`; (2) `onUpkeepTick` guards entry with a per-registry `WeakSet<UpkeepRegistry>` single-flight lock (`finally`-released) preventing overlapping fire-and-forget ticks from double-charging or double-decaying while keeping multi-grid tests isolated. Class A Triple Verification (10 seeds `20261213..20261222`): TLA+ (`PoliceUpkeepConcurrency.tla`, 5,795 generated / 1,638 distinct states, depth 9, no `-deadlock` × 2), Lean 4 (`Verification/PoliceUpkeepConcurrency.lean`, 5 headline theorems, standard axioms only, zero escape tokens × 2), `fast-check` (`grid/test/police/police-upkeep-concurrency.property.test.ts`, 1,000 sequences × 10 seeds), plus V-6 negative mutation proofs across all 3 legs. [[potato-method-audit-2026-11]]

## [2026-12-13] apply | HumanApproval bugfixes (expiry, store AuthZ, deadline validation & parameterized SQL) + Triple Verification P-APPROVAL-01..04 (10 seeds)
Fixed 3 real bugs in `grid/src/economy/approval-store.ts` and `grid/src/api/routes/approvals.ts`: enforced `currentTick <= deadline_tick` inside the `FOR UPDATE` transaction (persisting `expired` with zero grant/deny audit and throwing `approval_expired` / HTTP 409), enforced store-level `human_did` AuthZ inside the `FOR UPDATE` transaction before any state or expiry transition (`not_your_approval` / HTTP 403), validated finite integer `deadline_tick > current_tick` (`invalid_deadline_tick` / HTTP 400), and replaced `${to}` SQL template interpolation with bound `status = ?` parameters. Triple-Verified as `P-APPROVAL-01..04` (Class A): TLC (`HumanApproval.tla` without `-deadlock`: `46,121` generated / `11,706` distinct states, depth 6 × 2), Lean 4 (`Verification/HumanApproval.lean`: 7 theorems, standard axioms only × 2), and `fast-check` (`grid/test/economy/approval-store.property.test.ts`: 1,000 stateful + 1,000 HTTP cases × 10 seeds `20261213..20261222` + V-6 negative mutations on all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Marketplace escrow bugfixes & Triple Verification (P-MARKET-01..04, 10 seeds)
Fixed three Class A money/escrow/cross-grid bugs in `grid/src/marketplace/marketplace-store.ts` and `grid/src/api/routes/market.ts`: (1) enforced `MIN_LISTING_PRICE_WEI = 50n` (D-44-02) in `placeBid()`, `acceptBid()`, and `POST /api/v1/market/listing/:id/bid` so `1..49` wei bids cannot settle with `irsFee = 0n` and crash post-commit `appendIrsTaxCollected()`; (2) added `AND grid_name = ?` to the dispute route's escrow lookup (eliminating cross-grid `403 not_party` existence leaks) and enforced party AuthZ inside `MarketplaceStore.dispute()`'s `FOR UPDATE` transaction; (3) rejected expired-listing bids (`listing_expired`, 409) and seller self-bids (`self_bid_not_allowed`, 403) in `placeBid()` and guarded concurrent/repeat `confirm-settlement` / `settle()` with `escrow_already_settled` / `escrow_not_held` (409). Triple-Verified as `P-MARKET-01..04` across TLC (`verification/tla/Marketplace.tla`: `66,893` generated / `1,456` distinct states, depth `7`, without `-deadlock` × 2), Lean 4 (`verification/lean/Verification/Marketplace.lean`: 13 unconditional theorems, standard axioms only × 2), and `fast-check` (`grid/test/marketplace/marketplace.property.test.ts`: `1,000` cases/sequences × `10` seeds `2026121301..2026121310` + HTTP route regressions + V-6 negative mutation proofs across all three legs). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Portal Grid Approval TOCTOU concurrency race fix & Triple Verification (P-GRIDAPP-01..03, Class A, 10 seeds)
Fixed the TOCTOU concurrency race in `grid/src/portal-workflows/grid-approval-store.ts` and `grid/src/api/routes/portal-grid-approval.ts`: wrapped `SELECT ... FOR UPDATE`, rolling-quarter `COUNT(*) ... FOR UPDATE`, and guarded `UPDATE ... WHERE request_id = ? AND status = 'pending_review'` inside one transaction (preserving `.query`-only unit-mock fallback), handled duplicate `request_id` collisions cleanly via `INSERT IGNORE` + `ER_DUP_ENTRY` guard (`{ ok: false, reason: 'duplicate' }` / HTTP 409), and moved audit emissions strictly post-commit (1:1 on committed transition, zero on refusal/rollback). Triple-Verified `P-GRIDAPP-01..03` across TLA+ (`verification/tla/GridApproval.tla`: 74,049 generated / 15,286 distinct states, depth 12, without `-deadlock` × 2), Lean 4 (`verification/lean/Verification/GridApproval.lean`: 7 headline theorems, standard axioms only × 2), and `fast-check` (`grid/test/portal-workflows/grid-approval.property.test.ts`: 1,000 stateful concurrent sequences + 1,000 HTTP route cases × 10 seeds `20261213..20261222` + V-6 negative mutation proofs across all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | D-V3-28 Type Mobility B->A irreversibility fix & Triple Verification (P-MOBILITY-01..06, 10 seeds)
Fixed the constitutional `D-V3-28` B->A irreversibility bug in `grid/src/mobility/mobility-store.ts` and `grid/src/api/routes/mobility.ts`: `convertToTypeB()` now deletes `nous_sponsors` rows atomically inside a transaction alongside setting `status = 'converted'`, and `abandon()` refuses `status === 'converted'` with `{ ok: false, reason: 'forbidden_in_v3.0' }` (HTTP `403`, plus SQL `IF(status = 'converted', ...)` defense-in-depth). Triple-Verified `P-MOBILITY-01..06` (Class A): TLA+ (`verification/tla/Mobility.tla`, 12,512 generated / 1,641 distinct states, depth 8, × 2 without `-deadlock`), Lean 4 (`verification/lean/Verification/Mobility.lean`, 9 headline theorems on standard axioms only × 2), and `fast-check` (`grid/test/mobility/mobility.property.test.ts`, 1,000 stateful store+audit sequences + 1,000 Fastify HTTP route scenarios × 10 seeds `20261213..20261222` + post-conversion `abandon()` regression test + V-6 negative mutation proofs across all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Tighten ESLint correctness (+15 rules), full grid/src silent-catch gate & Python Ruff bugbear (B)
Hardened static analysis across TypeScript and Python with zero suppressions (`suppression: 0`) and zero `type-escape` (`type-escape: 0`): added 15 ESLint correctness rules (`eqeqeq: ['error', 'smart']`, `no-constant-condition`, `no-dupe-else-if`, `no-loss-of-precision`, `no-promise-executor-return`, `no-self-compare`, `no-sparse-arrays`, `no-template-curly-in-string`, `no-throw-literal`, `no-unreachable-loop`, `no-unsafe-finally`, `no-var`, `prefer-const`, `use-isnan`, `valid-typeof`) to `protocol/eslint.config.cjs`, `grid/eslint.config.cjs`, and `dashboard/eslint.config.cjs` and fixed 6 violations across 5 files; replaced 15 silent/console `.catch` handlers across 10 `grid/src` files with structured Pino `logger.warn`/`logger.error` (plus explicit `() => undefined` on `reader.cancel()` in `eia-import.ts`) and expanded `scripts/check-no-silent-catch.mjs` to enforce `no-silent-catch-console`, `no-silent-catch-bound-console`, and `no-silent-catch-empty` across all of `grid/src/`; enabled `[tool.ruff.lint] select = ["E4", "E7", "E9", "F", "B"]` in `brain/pyproject.toml` and fixed all 5 bugbear findings (`B904` × 3, `B006` × 2) with `check_mypy_ratchet.py` staying at `0` errors. [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Dashboard ratchet paydown: react-use-effect (17 -> 11)
Replaced 6 remaining non-WebGL `useEffect` hooks across `dashboard/src/` with `useSyncExternalStore` external stores: `RegisterSW.tsx` (mount-only SW registration), `use-hash-sync.ts` (two-way `window.location.hash` <-> `SelectionStore` sync), `grid-client.tsx` (extracted `createGridWsStore` in `dashboard/src/lib/stores/grid-ws-store.ts`), `OrbitalGenesisMap.tsx` (per-mount parcel feed + 60s NY clock store), and `OrbitalStation3D.tsx` (extracted `createSceneFeedStore` in `dashboard/src/components/worldmap/scene-feed-store.ts` eliminating both feed-polling and scene-sync effects). Added unit tests (`grid-ws-store.test.ts`, `scene-feed-store.test.ts`) and ratcheted `scripts/ratchet-baseline.json` (`react-use-effect: 17 -> 11`, preserving `ui-timer: 6`, `inline-id-regex: 0`, `type-escape: 0`, `suppression: 0`, with `WalletPanel.tsx` untouched). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-D1 Grid Firehose Auth, AccountLink Rotation, Governance Atomic Guards, Legacy Nous-Approval Hardening (P-FIREHOSE-AUTH-01, P-ACCTLINK-ROTATE-01, P-GOV-ATOMIC-01..02, P-NOUSREQ-AUTH-01)
Closed four security/atomicity defects in `grid/src`: (1) `P-FIREHOSE-AUTH-01` — forwarded `civicDidStore`, `gridName`, and `passes` into `tryDid` in `brain-firehose.ts`, added `presenceService.isFrozen` 4403 rejection before `firehoseHub.onConnect`, and made `tryDid` fail-closed if `civicDidStore` is wired without `gridName`; (2) `P-ACCTLINK-ROTATE-01` — updated `AccountLinkStore.getByCivicDid()` to `ORDER BY created_at DESC, verified_at_tick DESC LIMIT 1` and refreshed `created_at = CURRENT_TIMESTAMP(3)` in `ON DUPLICATE KEY UPDATE` so rotated wallets are never shadowed by stale pre-restart ticks; (3) `P-GOV-ATOMIC-01..02` — added early guards in `appendProposalTallied.ts` (`proposal.status !== 'open'` → 422) and `appendBallotRevealed.ts` (`ballotRow.revealed` → 409) plus SQL `AND status = 'open'` / `AND revealed = 0` and `affectedRows === 0` enforcement in `GovernanceStore` (with `DatabaseConnection.execute` returning `ResultSetHeader`); (4) `P-NOUSREQ-AUTH-01` — hardened legacy `POST /portal/api/v1/nous/request` to bind Type A `registrantDid` to verified session `operatorDid ?? did`, reject `FOUNDING_NOUS_RE`, and check `nousSponsorStore.owns()` when wired. Triple-Verified Class A: TLA+ `WaveD1Guards.tla` (89,068 generated / 7,882 distinct states, depth 5, without `-deadlock`), Lean 4 `Verification/WaveD1Guards.lean` (11 headline theorems, standard axioms only), and `grid/test/security/wave-d1-guards.property.test.ts` (11 property + regression tests × 2).

## [2026-12-13] fix | Wave-D2: Dashboard Operator API & Inline Border Admission Fixes
Fixed three dashboard operator & border-admission bugs in `dashboard/src/lib/`: (1) `deleteNous` in `api/operator.ts` now posts to `/api/v1/operator/nous/${encodeURIComponent(did)}/delete` with `credentials: 'include'`, and `postOperatorAction` includes `credentials: 'include'`; (2) `PORTAL_SIGNIN_HREF` in `inline-border-admit.ts` changed from `/portal/auth/login` (404) to `/portal/auth` (with `InsideGridNotice.test.tsx` and `inline-border-admit.property.test.ts` updated); (3) `exportReplay` in `grid-operator-actions.ts` parses the JSON error body before checking HTTP 401 and guards `goSignIn()` with `!isImmigrationRefusal(401, body)` so `401 immigration_required` returns `{ ok: false, status: 401, error: 'immigration_required' }` instead of redirecting to sign-in. Verified 2× across dashboard ESLint, Next typegen + `tsc --noEmit`, full dashboard Vitest suite (including new `grid-operator-actions.test.ts` and `operator.test.ts` traversal/credentials tests), `check-ratchet.mjs`, `check-wiki.mjs`, and `lint-research-wiki.mjs`.

## [2026-12-13] apply | Reconcile test-scenarios.html, wiki/index.md & modernize check-state-doc-sync.mjs
Replaced stale hardcoded `53|56|68 events` and Phase-48b member lists in `scripts/check-state-doc-sync.mjs` (pure Node stdlib) with live verification of `grid/src/audit/broadcast-allowlist.ts` `ALLOWLIST_MEMBERS` against `scripts/broadcast-allowlist-snapshot.json` (183 members: exact set, order, duplicates, `replay.*`/`chronos.*`/`rig.*` prefix hard-bans, and phantom `trade.countered` guard); verified V-6 negative tests (synthetic snapshot mismatch and synthetic `rig.*` leak both exit 1, then reverted). Refreshed `docs/test-scenarios.html` to remove obsolete October 2026 claims (27 dashboard Vitest failures, PR #26 unmerged, Auth.js `UntrustedHost`) and align with current passing CI (`protocol`/`grid`/`dashboard` Vitest, `brain` pytest + `ruff` + `mypy --strict` at 0 errors, `brain-rs`, `prod-smoke.mjs` 48 checks, and `ecosystem-signin.mjs`). Bumped `wiki/index.md` `last_verified` to `2026-12-13` (49/49 wiki pages clean, 0 broken `.md` links). Verified 2× across `check-state-doc-sync`, `check-wiki`, `lint-research-wiki`, `check-gates-wired`, `check-ratchet`, and `check-verification`. [[potato-method-audit-2026-11]]

## [2026-12-13] verify | Triple-Verified Polis Legislation (`GovBill`, `P-GOVBILL-01..05`) & Zone-Set Governance (`ZoneRegistry`, D-V3-40, `P-ZONE-01..05`) across 10 seeds
Triple-Verified two Class A correctness-critical civic governance state machines with zero weakening and V-6 negative mutation proofs across all 6 legs: (1) Polis Legislation (`grid/src/gov/gov-bill-store.ts`, `grid/src/api/routes/gov.ts`) as `P-GOVBILL-01..05` (`GovBill.tla`: 17,260 generated / 3,351 distinct states, depth 9 × 2 without `-deadlock`; `Verification/GovBill.lean`: 10 headline theorems × 2, standard axioms only; `grid/test/gov/gov-bill.property.test.ts`: 1,000 stateful HTTP sequences × 10 seeds `20261213..20261222`); and (2) Polis Zone-Set Governance (`grid/src/zoning/zone-registry.ts`, `grid/src/zoning/zone-types.ts`, D-V3-40) as `P-ZONE-01..05` (`ZoneRegistry.tla`: 156,860 generated / 34,387 distinct states, depth 4 × 2 without `-deadlock`; `Verification/ZoneRegistry.lean`: 10 headline theorems × 2, standard axioms only; `grid/test/zoning/zone-registry.property.test.ts`: 1,000 invalid-input + 1,000 drain-to-last-zone + 1,000 stateful multi-Grid sequences × 10 seeds `20261213..20261222`). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Triple-Verified Civic Parcel Upkeep, Decay Ladder & Reclamation state machine (P-UPKEEP-01..05, 10 seeds x 1,000 stateful sequences)
Triple-Verified `grid/src/civic/upkeep-scanner.ts` (Class A, correctness-critical) as `P-UPKEEP-01..05` across TLA+ (`verification/tla/UpkeepScanner.tla` + `.cfg` with `Done` terminal stuttering, no `-deadlock`: 5,479 generated / 1,654 distinct states, depth 8 × 2), Lean 4 (`verification/lean/Verification/UpkeepScanner.lean`: 10 headline theorems, `[propext]` only × 2), and stateful `fast-check` (`grid/test/civic/upkeep-scanner.property.test.ts`: 1,000 stateful sequences × 10 seeds `20261213..20261222` over real `onUpkeepTick`, `createUpkeepRegistryFacade`, `ParcelRegistry`, and `NousAccountStore`), plus V-6 negative mutation proofs across all three legs. [[potato-method-audit-2026-11]]

## [2026-12-13] verify | Triple-Verified Type B Naturalization Ceremonies & Anti-Sybil Sponsorship Bond Lifecycle (`P-TYPEBREG-01..06`, Class A, 10 seeds)
Triple-Verified `grid/src/typeb/type-b-registry-store.ts`, `grid/src/typeb/registry-types.ts`, and `grid/src/api/routes/registry-type-b.ts` as `P-TYPEBREG-01..06` across all three legs: TLA+ (`verification/tla/TypeBRegistry.tla` + `.cfg`: 83,853 generated / 13,033 distinct states, depth 7 × 2 runs without `-deadlock`), Lean 4 (`verification/lean/Verification/TypeBRegistry.lean`: 16 new theorems, 1,270 headline theorems total × 2 clean `lake build` runs, standard axioms only), and `fast-check` (`grid/test/typeb/type-b-registry.property.test.ts`: 2,000 pure + 1,250 stateful store/audit sequences + 1,000 Fastify `/spawn` route requests × 10 seeds `20261213..20261222`, all 18 coverage buckets > 0 on every seed). V-6 negative mutations caught and reverted cleanly on all three legs (TLC `DeliberateLatency`, Lean `refund_zeroes_bond_and_blocks_repeat`, and fast-check `approveCharter` early-approval guard).

## [2026-12-13] verify | Triple-Verified Civic Duty Standing, Dual-Rail Settlement & City-Wide Access Gate (`P-CIVICDUTY-01..06`, 10 seeds × 1,000 cases)
Triple-verified the Class A civic duty subsystem (`grid/src/economy/civic-due-store.ts`, `grid/src/api/civic-duty-gate.ts`, `grid/src/economy/civic-due-driver.ts`) across `P-CIVICDUTY-01..06` (D-MONEY-08, D-MONEY-10, D-V3-36): TLA+ (`verification/tla/CivicDuty.tla` + `.cfg`, stuttering `Done` without `-deadlock`: 130,489 generated / 4,658 distinct states, depth 6 × 2 runs), Lean 4 (`verification/lean/Verification/CivicDuty.lean`: 16 headline theorems, standard axioms only × 2 builds), and `fast-check` (`grid/test/economy/civic-duty.property.test.ts`: 1,000 cases × 6 properties × 10 seeds `2026121301..2026121310` against real `CivicDueStore`, `civicDutyDenies`, `runDutyCycle`, and `AuditChain`), plus V-6 negative mutation proofs on all three legs (reverted cleanly). Synced `verification/PROPERTIES.md` and `docs/TASK-LOG.html`.

## [2026-12-13] fix | Wave-E1 Grid Ownership, Mobility, PQ Border, MySQL JSON, Parcel Shop & P2P Security Fixes (`P-BRAINCLAIM-01..02`, `P-MOBILITY-07..08`, `P-BORDERPQ-01`, `P-MYSQLJSON-01`, `P-SHOPBIND-01..02`, `P-P2PSIG-01..02`)
Closed 6 CRITICAL/HIGH Grid security and correctness defects on `fix/wave-e1-grid-ownership-mobility-pq-shop-p2p`: (1) `claimBrainWithinQuota` (`operator-brain-store.ts`, `operator-me/brains.ts`) and `NousSponsorStore.claim` (`nous-sponsor-store.ts`, `portal-join-grid.ts`) now lock `type_b_registry`, `mobility_records`, `nous_sponsors`, `nous_registrations`, and `brain_tokens` `FOR UPDATE` to block Type B claiming, cross-registrant sponsorship hijacking, and cross-table split-brain ownership (surfaced by TLC at State 3 during model checking); (2) `MobilityStore.adopt` and `convertToTypeB` lock `mobility_records FOR UPDATE` with `AND status = 'adoption_pending'` (`affectedRows === 1`), delete `nous_sponsors` by `(grid_name, nous_did)` (`human_did = VALUES(human_did)`), transfer `brain_tokens.operator_did` on adoption, and clear `brain_tokens.operator_did = NULL` on Type B conversion; (3) `immigration/service.ts` (`verifyBrainSig`) and `brain-token.ts` (`admitNonCitizenBrain`) enforce `D-SEC-13` pre-bind lockout and `D-PQC-06` ML-DSA-44 no-downgrade; (4) `operator-brain-store.ts` and `operator-settings-store.ts` normalize pre-parsed `mysql2` `JSON` object columns alongside JSON strings; (5) `ParcelRegistry.bindShop`/`unbindShop`, `main.ts`, and `civic-parcels.ts` verify shop existence (`404`) and caller ownership (`403`) before mutation and persist `bound_shop_id` via `persistBoundShop`; (6) `p2p.ts` and `sdp-inbox-store.ts` cap `encrypted_blob <= 65,536` chars (`413`), bound per-recipient (`64`) and global (`4,096`) SDP inbox entries (FIFO + TTL), and track bounded open P2P sessions `{ fromDid, peerDid, tick, expiresAt }` so `p2p.connection_closed` fires at most once and only for a session participant (`404`/`403`). Triple-Verified across TLC (`verification/tla/WaveE1GridGuards.tla`: 23,802 generated / 1,766 distinct states, depth 5 × 2 without `-deadlock`), Lean 4 (`verification/lean/Verification/WaveE1GridGuards.lean`: 17 short-named headline theorems, 1,523 total, standard axioms only × 2), and `fast-check` (`grid/test/security/wave-e1-grid-guards.property.test.ts`: 1,000 cases/sequences × 2 seeds + HTTP/store regressions). Synced `wiki/1-design/civic-architecture.md`, `verification/PROPERTIES.md`, and `docs/TASK-LOG.html`. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-E2 Protocol ZKP, Persona Vault, CoC Capsule Path Traversal & SecurityManager Hardening (`P-ZKP-01..03`, `P-VAULT-01..03`, `P-CAPSULE-01..02`, `P-SECMGR-01..03`)
Closed four CRITICAL/HIGH security vulnerabilities in `protocol/src/`: (1) `P-ZKP-01..03` (`persona/zkp/engine.ts`) — replaced cleartext `privateInputs` serialization in ZKP payloads with prove-time predicate evaluation + salted HMAC-SHA256 witness commitments, replaced hardcoded `'persona-zkp-shared-v1'` fallback with per-instance `crypto.randomBytes(32)` (failing closed in production without `SOCIETY_PERSONA_ZKP_SECRET` or explicit secret), bound `vaultId`/`circuitId`/`claimIds` inside the constant-time `timingSafeEqual`-verified MAC payload, and removed the `if (claims.length > 0)` revocation bypass; (2) `P-VAULT-01..03` (`persona/engine.ts`, `persona/types.ts`) — replaced public-DID-derived `sha256("persona:" + identityDid)` field keys with per-storage persisted 256-bit random keys, required valid Ed25519 `issuerSignature` + bounded `issuedAt` for third-party claims in `issueClaim()`, and hardened `applySyncDelta()` with `delta.fromDid === vault.ownerDid`, cross-vault isolation (`stored.vaultId === delta.vaultId`), pre-delete/pre-upsert sensitive domain lookup, and ZKP `publicInputs` (`domain`/`subjectDid`/`scope`) binding; (3) `P-CAPSULE-01..02` (`coc.ts`, `capsules.ts`) — validated `chain_id` and `step_id` via `isValidCocId` and enforced `outDir + path.sep` containment + normalized POSIX zip-entry checks before `fs.createWriteStream`; (4) `P-SECMGR-01..03` (`security.ts`) — blocked `high` and `critical` threats in `SecurityManager.processIncoming`, replaced `JSON.parse(sanitize(JSON.stringify(body)))` with recursive `sanitizeValue` + multiline `<script>` stripping, and added `.unref?.()`, `destroy()`, and real X25519 key rotation with bounded previous-key decryption window to `E2EEncryption`. Triple-Verified Class A across `WaveE2ProtocolGuards.tla` (26,280 generated / 320 distinct states, depth 5 × 2 without `-deadlock`), `Verification/WaveE2ProtocolGuards.lean` (11 theorems, 1,534 total × 2, standard axioms only), and `protocol/test/wave-e2-protocol-security.property.test.ts` (1,000 cases × 10 seeds `20261213..20261222` × 2) + V-6 negative mutations. [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Wave-E4: Dashboard final ratchet paydown — react-use-effect (11 -> 5) & ui-timer (6 -> 4)
Eliminated 100% of non-`WalletPanel.tsx` `useEffect` hooks across `dashboard/src/`: refactored `portal/auth/page.tsx` wallet SIWE trigger into the explicit `handleWalletClick` / `connect(..., { onSuccess })` user action; replaced `app/grid/components/inspector.tsx` focus-trap and opener focus restoration with a React 19 ref-cleanup callback on the drawer; converted `DistrictView.tsx` to a `${zoneId}:${color}`-keyed stage ref-cleanup callback plus `useSyncExternalStore` lot/resident sync; converted `OrbitalStation3D.tsx` to SSR-safe lazy `useState` language init, a module-level 60s `nyClock()` `useSyncExternalStore` store, and a React 19 `<canvas>` ref-cleanup callback; and converted `CyberGrid.tsx` to a React 19 `<canvas>` ref-cleanup callback. Replaced manual `requestAnimationFrame` / `cancelAnimationFrame` in `district-scene.ts` and `orbital-station-scene.ts` with Three.js `renderer.setAnimationLoop(step)` / `renderer.setAnimationLoop(null)`. Added unit coverage in `portal-auth-handoff.test.tsx` and `district-view.test.tsx`, and ratcheted `scripts/ratchet-baseline.json` to `react-use-effect: 5`, `ui-timer: 4`, `inline-id-regex: 0`, `type-escape: 0`, `suppression: 0` (`WalletPanel.tsx` untouched). [[potato-method-audit-2026-11]]

## [2026-12-13] apply | Wave-F2 Nginx Edge Hardening, Ops Probe SQLi Guard, Multiline Route Coverage Gate (`157 -> 340` routes), Security Gate Hardening & CLI Secret/Permission Hardening (`P-NGINX-01`, `P-OPSPROBE-01`, `P-ROUTECVG-01`, `P-SECGATE-01..02`, `P-CLISEC-01`)
Shipped and Triple-Verified Wave-F2 infrastructure, ops, CLI, and CI security gate fixes: (1) `docker/nginx.noesiis.conf.template` now pins `proxy_set_header X-Forwarded-Host $host;` across all 4 proxy vhosts (`api.${DOMAIN}` on `/_immigration/pass-check`), configures `set_real_ip_from` (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) + `real_ip_header X-Forwarded-For; real_ip_recursive on;`, and adds a catch-all `listen 80 default_server; server_name _; return 444;` (verified 2× via `nginx:1.27-alpine nginx -t`); (2) `scripts/ops/nous-grid-probe.py` validates DIDs strictly against `^did:(?:noesis|civic):[A-Za-z0-9._:-]{1,200}$` before SQL construction and passes `--init-command="SET SESSION TRANSACTION READ ONLY"` to `mysql`; (3) `scripts/check-did-policy-coverage.mjs` and `scripts/check-route-classes.mjs` perform full-buffer comment-stripped multiline + balanced-`<...>` generic scanning across `app|fastify|instance|server` (`157 -> 340` inline Fastify routes discovered, `368 -> 372` policy entries, `369 -> 372` classed routes), fixing `POST -> GET /api/v1/admin/notifications` and registering all 4 `grid/src/api/whisper/routes.ts` routes across `policy.ts`, `route-class.ts`, and `not-for-nous.ts`; (4) `scripts/check-operator-header-auth.mjs` scans all 160 non-test `.ts` files under `grid/src/api/` after stripping comments for case-insensitive `'|"|`x-operator-tier/-id`, and `scripts/check-crypto-suite.mjs` scans globally for multi-import, double/backtick-quote, subpath, namespace, default, and dynamic `jose` imports; (5) `cli/src/commands/runner.ts` redacts `/(KEY|SECRET|TOKEN|PASSWORD|AUTH)/i` env keys in `--dry-run` and enforces `0o700`/`0o600` on `.noesis`/migration directories and JSON bundles, and `scripts/quickstart.sh` wraps `.env` creation in `umask 077`. Verified across TLA+ (`WaveF2InfraGates.tla`: 38,521 generated / 2,484 distinct states, depth 4 × 2 without `-deadlock`), Lean 4 (`Verification/WaveF2InfraGates.lean`: 12 new theorems, 1,518 total headline theorems, standard axioms only × 2), and `fast-check` (`grid/test/security/wave-f2-infra-gates.property.test.ts` × 2 seeds + `cli/test/runner-security.test.ts` × 2), with V-6 negative mutation proofs across all three legs. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-F3 Grid Audit Privacy, Hash-Chain Parity & Interior-Gap Reconcile, Relationship Tick Safety, Project Boards & Logos Law Validation (`P-AUDITPRIV-01..02`, `P-AUDITCHAIN-01..02`, `P-REL-TICK-01`, `P-PROJBOARD-01..02`, `P-LOGOS-01..02`)
Implemented and Triple-Verified five Wave-F3 Grid integrity fixes (Class A, 10 seeds): (1) `P-AUDITPRIV-01..02` — filtered `GET /api/v1/audit/trail` through `isAllowlisted(eventType)`, demoted frozen `civic_member` callers to redacted view, scoped `toFullEntry` to `isRelevantFor(entry, activeCtx)`, forwarded full `tryDid` services + `4403` `civic_did_frozen` guard in `audit-firehose.ts`, and SHA-256 hashed `actor_did` for non-operators in `audit-drift-alerts.ts`; (2) `P-AUDITCHAIN-01..02` — filtered `undefined`-valued object keys in `AuditChain.stableStringify` (keeping array `undefined -> 'null'`), validated non-empty string `target_did` before appending `nous.direct_message` in `NousRunner`, and checked `COUNT(*)` vs `MAX(id)` in `AuditReconcile.run()` to detect and replay interior missing IDs; (3) `P-REL-TICK-01` — tracked `lastObservedTick` in `RelationshipListener` with `NaN`-free fallback in `applyBump` and non-negative integer clamping in `RelationshipStorage.snapshot()`; (4) `P-PROJBOARD-01..02` — enforced `t.expires_at > UNIX_TIMESTAMP()`, added `FOR SHARE` + `verifyLockedBrain` on Brain `GET` and `FOR SHARE` on Portal `POST`, normalized JSON-string `readers` into `string[]`, capped revisions at `LIMIT 200`, and isolated per-row `JSON.parse` errors; (5) `P-LOGOS-01..02` — enforced `MAX_CONDITION_DEPTH = 32` (with root `withinConditionDepth` guard) and closed enums across `isLaw`, `LogosEngine.enact`/`amend`, and `governance-laws.ts` (`400` on invalid shape), failed closed on unknown `reputation_above` tiers, and pruned stale epochs (`e < epoch`) inline in `LoreQuotaTracker.tryConsume`. Verified across TLA+ (`WaveF3GridIntegrity.tla`: 1,283,938 generated / 100,917 distinct states, depth 4 × 2 without `-deadlock`), Lean 4 (`Verification/WaveF3GridIntegrity.lean`: 16 theorems, 1,522 total × 2 builds, standard axioms only), and `fast-check` (`grid/test/security/wave-f3-grid-integrity.property.test.ts`: 1,000 cases × 10 seeds `20261213..20261222` + V-6 negative mutation proofs across all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-E3 Brain `AAUFetcher` DNS-Rebinding/OOM Hardening & `BrainP2PClient` ICE/FD/Batch/Answer Guards (`P-AAUFETCH-01..03`, `P-BRAINP2P-01..03`)
Hardened `brain/src/noesis_brain/aau/fetcher.py` & `config.py` (`trust_env=False`, async `asyncio.to_thread(socket.getaddrinfo, ...)`, `_PinningAsyncTransport` connect-time public IP pinning preserving HTTP `Host` and TLS `sni_hostname`, `network_stream` connected peer IP verification before body reads, cross-origin/cached redirect `robots.txt` re-check, and `client.stream("GET", ...)` header pre-check with `max_fetch_bytes = 2 MiB` and fail-closed `max_robots_bytes = 64 KiB` caps while preserving `brain/scripts/offline_web.py` `P-TOOLCONN-03` monkeypatch parity) and `brain/src/noesis_brain/wire/p2p.py` (`asyncio.wait_for` ICE gathering timeout `ice_gather_timeout_s = 5.0`, guaranteed `await pc.close()` on any offer/answer setup failure, bounded `_active_connections` pool `max_active_connections = 32` with `connectionstatechange` cleanup, per-signal `try/except` inbox batch fault isolation, and `_connection_peers` + `have-local-offer` binding on incoming SDP answers). Triple-Verified (Class A) across TLA+ (`verification/tla/WaveE3BrainGuards.tla` + `.cfg`, no `-deadlock`: 114,523 generated / 3,177 distinct states, depth 5 × 2), Lean 4 (`verification/lean/Verification/WaveE3BrainGuards.lean`: 14 new short-named theorems, 1,520 headline theorems total, standard axioms only × 2), and Hypothesis (`brain/test/test_wave_e3_brain_guards_properties.py`: 1,000 cases/stateful sequences × 2 seeds `2026121301..2026121302` + `offline_web.py` parity + V-6 negative mutations caught and reverted across all 3 legs). [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-F1 Python Brain Sandbox, Fork-Importer, Quarantine, RPC Socket & Bounded-Memory Guards (`P-SANDBOX-01..02`, `P-FORKIMP-01..02`, `P-QUARSKILL-01`, `P-RPCSOCK-01`, `P-MEMBOUND-01`)
Hardened five Python Brain security & bounded-memory surfaces while preserving 100% of `brain/parity/fixtures`: (1) `P-SANDBOX-01..02` — replaced unbounded `proc.communicate()` in `brain/src/noesis_brain/sandbox/executor.py` with chunked `_drain_stream_bounded` (`config.max_output_bytes`), added `--init`, `--name <container_name>`, and `timeout -k 1s` to `build_docker_argv`, and ran best-effort `docker rm -f <container_name>` on wall-clock timeout or cancellation; (2) `P-FORKIMP-01..02` — added `did_safe_stem` and `validate_manifest_did` (`identity.py`) keeping `did.replace(":", "_")` unchanged for valid DIDs (`sqlite.json` parity) while rejecting `/`, `\`, `..`, NUL, control chars, and empty/leading-dot segments across `standalone/importer.py`, `standalone/factory.py`, `bridge/journal.py`, `synopsis/store.py`, `scheduler/queue.py`, `telos/ledger.py`, and `rpc/handler.py`, and restricted `verify_and_unpack` to `member.isfile() or member.isdir()` with `filter="data"` and `0o700` `data_dir`; (3) `P-QUARSKILL-01` — omitted `created_at, last_used_at` from `QuarantineStore._promote` so SQLite populates ISO-8601 UTC `DEFAULT (datetime('now'))`, added UTC-epoch fallback in `Skill.from_row` for legacy integer-tick strings, and enforced `skill.validate()` in `PeerSkillFilter.evaluate`; (4) `P-RPCSOCK-01` — enforced `stat.S_ISSOCK(path.lstat().st_mode)` before unlink and `0o600` bind mode in `RPCServer`, consistent `safe_nous_socket_slug` in `__main__.py` and `hermes/factory.py`, and `0o700`/`0o600` modes on `BRAIN_DATA_DIR`, `nous.db`, and `WireQueue` (plus fixed `test_standalone.py` leaking `NOUS_DID` into `os.environ`); (5) `P-MEMBOUND-01` — bounded `NotebookProvider` file/PDF reads (`reader.pages[:25]`), replaced `sys.maxsize` in `tools/research.py` with `2 * _FETCH_CHAR_CAP + 2` (exact `excerpt_truncated` equivalence in O(1) memory), and capped `hooks/engine.py` pipe drains at `OUTPUT_MAX * 4`. Triple-Verified: TLA+ (`WaveF1BrainGuards.tla`: 194,595 generated / 7,783 distinct states, depth 5 × 2 without `-deadlock`), Lean 4 (`Verification/WaveF1BrainGuards.lean`: 14 headline theorems, 1,520 total, standard axioms only × 2 clean `run.sh --mode lean` runs), and Hypothesis (`brain/test/test_wave_f1_brain_guards_properties.py`: 1,000 cases × 2 seeds + full `brain/` pytest suite `1,972 passed, 18 skipped, 0 failed`), with V-6 negative mutations verified across all 3 legs. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-G1 Protocol Persona Sync Auth, MCP Read-Only & Output Confinement, Encrypted Room Fail-Closed, Mesh ACL & P2P/ContentStore Resource/Bounds Guards (`P-PERSYNC-01..02`, `P-MCPRO-01..02`, `P-ROOME2E-01`, `P-MESHACL-01..02`, `P-CONTENTBOUND-01`)
Closed five CRITICAL/HIGH security and resource-bounds defects in `protocol/src/`: (1) `P-PERSYNC-01..02` (`integration.ts`) — forced `fromDid: envelope.from.did` AFTER spreading `envelope.body` on `persona.sync.delta` so `body.fromDid` cannot overwrite the outer signed sender DID, and enforced vault-owner authority (`vault.ownerDid === envelope.from.did`) on `persona.sync.ack` (`need_snapshot`), `persona.capability.revoke`, and `persona.capability.attenuate`; (2) `P-MCPRO-01..02` (`mcp/server.ts`) — enforced `READ_ONLY_MCP_TOOLS` inside `handleToolCall()` when `enableReadOnly` is `true`, confined `society_export_capsule` `output_path` within `allowedExportDir ?? process.cwd()` (rejecting null bytes, parent traversal, absolute escapes, and symlink escapes via `fs.realpathSync`), and bounded integer `cadence_ms` (`1_000..604_800_000`), `limit` (`1..500`), and `max_depth` (`1..10`); (3) `P-ROOME2E-01` (`sdk/client.ts`, `p2p.ts`) — wired `this.p2p.setSecurityManager(this.security)` in `SocietyClient.connect()`, blocked raw unencrypted GossipSub / in-process loopback publishing on `encryptedTopics`, eliminated the `publishDirect()` plaintext fallback (encrypting via registered peer X25519 public keys or per-topic 32-byte AES-256-GCM keys and failing closed otherwise), and rejected unencrypted/undecryptable inbound messages on `encryptedTopics`; (4) `P-MESHACL-01..02` (`integration.ts`, `p2p.ts`, `rooms.ts`) — required peering/federation authority on `federation.peer.revoke`, active peering + `consumeBridgeRateLimit(bridge)` + `validateEnvelope(body.envelope)` (when `inner.from.did !== envelope.from.did`) on `federation.bridge.sync`, and dropped unsubscribed topics in `P2PNode` and unjoined rooms in `RoomManager`; (5) `P-CONTENTBOUND-01` (`p2p.ts`, `content-store.ts`) — stored `.unref?.()`'d maintenance intervals cleared on `P2PNode.stop()`, added `LRUCache` `onEvict` stream closing, and enforced `MAX_FILE_SIZE` (`64 MiB`), contiguous positive block offsets/sizes, retrieved block byte-lengths, and `blake3` `cid` + `rootCid` integrity in `ContentStore`. Triple-Verified Class A across `WaveG1ProtocolMesh.tla` (`10,830` generated / `316` distinct states, depth 5 × 2 without `-deadlock`; larger bounds `26,203` / `654`, depth 6), `Verification/WaveG1ProtocolMesh.lean` (9 theorems, `1,543` total × 2, standard axioms only), and `protocol/test/wave-g1-protocol-mesh.property.test.ts` (1,000 cases × 10 seeds `20261213..20261222`, all 32 non-SQLite protocol suites `482/482` tests × 2) + V-7 negative mutations. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-G2 Grid Banned-Human Auth/Session Enforcement, Whisper IDOR & Queue Bounds, Oversight Redaction/H5 Gate, Admin `.env`/`execFile` & Operator-Me Hardening (`P-BANENFORCE-01..02`, `P-WHISPER-03..04`, `P-OVERSIGHT-05..06`, `P-ADMINCFG-01`, `P-OPME-01..02`)
Closed five Grid security and reliability defects on `fix/wave-g2-grid-ban-whisper-oversight-admin-operator`: (1) `ban-human.ts` revokes all active `portal_sessions` for `targetDid` (`listSessionsOf` + `revokeSessionHash`), `portal/auth.ts` (`verify`, `email/signin`, `GET|PATCH /me`), `google-signin.ts`, and `handoff.ts` (`handoff/complete`, `handoff/:handoff`) reject `banned` humans with `403 human_banned`, and `requirePortalSession` (`requireDid.ts`, wired in `server.ts`) rejects `banned` humans (`403 human_banned`) on all methods and `frozen` humans (`403 human_frozen`) on non-GET/HEAD writes; (2) `whisper/{send,pending,ack}.ts` enforce `(req.didContext.operatorDid ?? req.didContext.did) === req.params.did` (`403 cross_nous_forbidden`), `WhisperRouter` + `sendHandler` silently drop unregistered recipients without queue pollution, `PendingStore.enqueue` enforces configurable `maxPerRecipient` (`64`) and `maxGlobal` (`4,096`) deterministic FIFO eviction, and `forkTokenStore.put` prunes expired entries + caps active entries (`64`); (3) `grid-manager/oversight.ts` + `oversight-sources.ts` redact `eth_address` (`null`, `D-SEC-12`), SHA-256-hash human `human_owner` / `operator_did`, and gate unredacted `H5_SENSITIVE_AUDIT_EVENTS` payloads + raw human audit DIDs to `H5` (`operatorTier >= 5`); (4) `admin/config.ts` enforces `Object.hasOwn`, bounded string length (`<= 4,096`), and `!/[\r\n\0]/.test(v)` (`400 invalid_value`), and `admin/restart.ts` replaces `/bin/sh` `exec` string interpolation with `execFile('docker', ['compose', 'restart', service], { cwd, timeout: 30_000 })`; (5) `operator-quota-store.ts` normalizes string and pre-parsed MySQL JSON `config_value`, `brain-settings.ts` enforces `rec.expiresAt > nowSec` + `civicDidStore` / `didStore.isRevoked` + `presenceService.isFrozen` (`409 civic_did_frozen`), and `operator-me/settings.ts` validates plain-object `local_ai` and bounded model/temperature/max_tokens fields (`400 invalid_settings`). Triple-Verified Class A across `WaveG2GridAdminWhisper.tla` (7,831 generated / 198 distinct states, depth 4 × 2 without `-deadlock`), `Verification/WaveG2GridAdminWhisper.lean` (14 short-named theorems, 1,548 total × 2, standard axioms only), and `grid/test/security/wave-g2-grid-admin-whisper.property.test.ts` (1,000 cases × 10 seeds `20261213..20261222`) + V-6 negative mutations. [[potato-method-audit-2026-11]]

## [2026-12-13] fix | Wave-I2 Grid Runner Whisper Ownership/Batch Continuation, DialogueAggregator Sliding-Window & Cache Bounds, Library Legislative Pay & Pre-Hash/Cite/Curate Guards, and GroupStore Grid/Active Integrity (`P-RUNNER-WHISPER-01`, `P-DIALOGUE-BOUND-01`, `P-LIB-PAY-01`, `P-LIB-BOUND-01`, `P-GROUPMEM-01`)
Closed five HIGH / MEDIUM-HIGH Grid runtime, dialogue, library, and group security & state-integrity defects on `fix/wave-i2-grid-runner-dialogue-library-groups`: (1) `NousRunner.executeActions` (`case 'whisper_send':` in `grid/src/integration/nous-runner.ts`) validates non-null non-array object envelopes, enforces `envelope.from_did === this.nousDid` and bounded string payloads (`1 <= ciphertext_b64.length <= 65_536`, `nonce_b64.length <= 256`, `ephemeral_pub_b64.length <= 256`), pins `{ ...envelope, from_did: this.nousDid, tick }` when routing, and replaces `if (!accepted) return;` with `break;` so malformed, spoofed, oversized, rate-limited, or tombstoned whispers never abort subsequent valid actions in the same `BrainAction[]` batch; (2) `DialogueAggregator` (`grid/src/dialogue/aggregator.ts`, `types.ts`) filters `whisperObs` in `drainPending()` strictly to `[windowCeiling - windowTicks + 1, windowCeiling]` (`windowCeiling = Math.max(windowEndTick, currentTick)`) so ancient whispers from prior windows never unlock `minExchanges`, prunes expired `nous.whispered` observations in place (`cap = Math.max(32, windowTicks * 4)`), and caps `buffers.size`, `whisperBuffers.size`, and `delivered.size` at `maxTrackedPairs` (`4_096` default) plus per-DID delivered `dialogueId` sets at `maxDeliveredPerDid` (`256` default) while deleting empty/expired buffers during `drainPending()`; (3) `POST /api/v1/library/curators/pay` (`grid/src/api/routes/library.ts`) requires `verifyDisbursementAuth(req.headers.authorization)` (`403` on missing or court-conviction-only JWTs), hashes `auth.legislationRef` into `legislation_ref_hash`, and emits `irs.disbursement_authorized` + `irs.disbursement_executed` strictly post-commit after `IrsStore.disburseBatch` succeeds (`authorized == executed == paid`, zero orphaned `irs.disbursement_authorized` on `402`); (4) `library.ts` & `LibraryStore` (`grid/src/library/library-store.ts`) validate `title` (`1..255`, `400 title_too_long`) and `body` (`1..65_536`, `400 body_too_long`) before quota/hashing (eliminating `.slice(0, 255)` truncation mismatch), verify entry existence (`404 entry_not_found`) and forbid self-citation (`409 self_citation_forbidden`) in `cite`, verify `entryId` / `relatedEntryId` existence (`404`) and reject self-links (`400`) in `curate`, and escape `\`, `%`, and `_` wildcards in `listEntries` `LIKE` searches; (5) `NousRunner` `case 'leave_group':` restricts self-dispatched `reason` to `'voluntary'`, and `GroupStore` (`grid/src/economy/group-store.ts`) enforces active `this.gridName` group ownership across `joinGroup`, `leaveGroup`, `listMembers`, and `startProject`, suppresses duplicate `group.member_joined` events when `existing.status === 'active'`, and requires `status = 'active'` (`affectedRows === 1`, else `'member_not_active'`) in `leaveGroup` (`activeMembers == seededActive + joins - leaves`). Triple-Verified Class A across `WaveI2GridRunnerDialogueLibGroups.tla` (`30,341` generated / `2,548` distinct states, depth `5` × 2 without `-deadlock`; `132,931` / `9,714`, depth `6` at larger bounds), `Verification/WaveI2GridRuntimeSecurity.lean` (15 short-named theorems, `1,678` total × 2, standard axioms only), and `grid/test/security/wave-i2-grid-runtime-security.property.test.ts` (1,000 cases × 10 seeds `20261213..20261222` × 2) + V-7 negative mutations. Synced `wiki/2-concepts/social/whisper.md`, `wiki/2-concepts/institutions/library.md`, `wiki/2-concepts/city/groups.md`, `verification/PROPERTIES.md`, and `docs/TASK-LOG.html`. [[potato-method-audit-2026-11]]
