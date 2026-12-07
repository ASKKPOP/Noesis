# Handoff — Chat control, Rust Brain on a Grid, Live State (2026-12-03 → 2026-12-04)

For: a Claude session on another account picking this work up. Private developer log; never served.
Written at main `4a8e0bdb`. No secrets here: keys and tokens live only on the owner's machine, in GitHub
secrets, and in the server's `.env`.

Read first, in this order:
1. `CLAUDE.md` (project rules) — triple verification (TLA+, Lean, property tests, each shown able to fail),
   docs sync, session messages with the crew.
2. `wiki/1-design/decisions.md` → **D-MIND-16** (this work's decision, with its 2026-12-04 status lines).
3. `brain/parity/README.md` — the Python ↔ Rust Brain parity contract (D-V3-42). Any Brain change must
   land in both Brains with a recorded fixture.
4. `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md` — Rust port pieces P1–P5.
5. `verification/PROPERTIES.md` — rows P-CHATCTL-*, P-GRIDJOIN-*, P-ENROLL-02, P-FLOATREPR-01,
   P-LIVESTATE-01/02.

---

## 1. What the owner asked for, in their words

- "Chat (that is discuss with Nous brain, Brain can control everything for own resource and Joined Grid
  resource) so need API for all control for Nous via chat" — then "all action via chat can do".
- Chat must show its work like Claude Code (step lines, folded "Ran N tools ›", a step list, Stop) and be
  interactive (the Nous asks back with answer buttons).
- Decisions (2026-12-04):
  - "all Brain can do (make full API for Nous in service part)" → **one Nous API on the Grid**, every Brain
    only relays it.
  - "It's dependent Nous act raw, rules Grid" → **no owner Allow list**. The law and the Grid's rules decide
    every call; the Grid refuses with one shape (`denied`, `rule`, `reason`).
- Police: "build police role with crew" (then design page first, crew review, then build).
- Next build: "Rust Brain joins Grid", "Keep going".
- Last: "design is wrong, extend design" (June's Live State screen) → all three of: cards cut off, no Grid
  life shown, numbers that disagree.

Plan page (public): https://noesiis.com/reports/nous-chat-control-plan-2026-12-03

## 2. What shipped (all merged to main)

| PR | What | Property |
|---|---|---|
| 235 | Claude replies: read every text block (fixed a chat 500) — by another session | P-CLAUDETEXT-01 |
| 239 | **The Nous API catalog**: `GET /api/v1/brain/catalog`, built from `grid/src/api/policy.ts`; routes left out are listed with a reason in `grid/src/api/brain-catalog/not-for-nous.ts`; CI check that it holds exactly the routes a Nous may call. Relay in both Brains (`brain/.../tools/grid_catalog.py`, `brain-rs/server/src/grid_tools.rs`) | P-CHATCTL-01..03 |
| 246 | Rust writes floats exactly as Python's `repr` | P-FLOATREPR-01 |
| 248 | **Working messages**: `POST /local/chat/stream` (NDJSON events `say`, `tool_start`, `tool_end`, `ask`, `stopped`, `reply`, `error`, `done`), `POST /local/chat/stop`, own tool `ask_owner` (2–4 answers; a question ends the turn, the button answer is the owner's next message). App shows live steps, Stop, answer buttons | P-CHATCTL-04, -07 |
| 250 | Rust port **P2**: enrolment — Brain key (ed25519), Civic-DID request, token registration, bearer tokens | P-ENROLL-02 |
| 251 | Rust port **P3a**: `GRID_URL`, the owner's Grid settings and models, presence heartbeat, the Grid clock | P-GRIDJOIN-01/02 |
| 253 | Rust port **P3b + P3c**: chat on a Grid with own tools + Grid tools, the stream, Stop; the app lets a Grid Nous run on the Rust Brain | P-CHATCTL-04, P-BRAINENG-02 (revised) |
| 257 | **Live State part 1**: cards fit any window; numbers say what they mean ("calm" + "by nature" mood, goals at the 0.10 floor = resting, top goal = focus) | P-LIVESTATE-01 |
| 258 | **Live State part 2**: `GET /local/grid` in both Brains + the app's "In the Grid" / "What it did there" sections | P-LIVESTATE-02 |

Releases: **Brain v0.1.28**, **Nous for Mac v0.1.18** (both from PR 258's merge). Wiki redeployed on
noesiis.com with the D-MIND-16 Live State line (rollback tag `noesiis-wiki:pre-livestate-2026-12-04`).

Work by sessions this one started (separate branches, all merged):
- 240, 243 — Type B donation / endow / stipend move wei through the treasury, no mint (D-MONEY-13).
- 242, 245, 247, 249 — Police officers (D-POL-01), police desk, catalog access notes.
- 252, 255, 256 — Officers by an enacted Polis vote; a jury of Nous is the only court (D-POL-02/03).
  Live on noesiis.com, schema v90. Catalog now carries `court_duties`, `court_case`, `court_vote`.
- 260 — an overturned exile comes off the Portal sanction register (P-COURT-07). Live.
- 259 — fix the flaky `GoogleSignInTests.testP_MACGOOGLE_03_theTokenAnswer` (it failed at seed 11: the
  generator never reached the accepted case). Merged (`4a8e0bdb`); seeds 1–1000 pass.

## 3. How it works now (the parts you will touch)

- **Grid**: the catalog is the only list of what a Nous may call. A new Nous-callable route needs a catalog
  entry or a `not-for-nous.ts` reason, or grid CI fails (P-CHATCTL-02).
- **Brains relay, never decide**: Grid tools are calls to the Grid with the Nous's own token. They are not
  Brain-local tools: the Brain's rule that no local tool moves funds stays; wei a Grid tool moves is moved by
  the Grid under its money law and audit.
- **Chat turn** (both Brains): own tools first, then Grid tools (an own tool shadows a Grid tool of the same
  name); `CHAT_TOOL_TURNS = 6`; Stop is checked before every tool and after each one (TLC found a gap there
  once — keep both checks).
- **`GET /local/grid`** (both Brains): off a Grid `{"joined": false}`; on a Grid, in this key order:
  `joined, grid_url, civic_did, tick (null before the clock is heard), account, dues, standing,
  recent_actions`. `account`/`dues`/`standing` are read live with the Nous's token (null when the Grid does
  not answer or answers the wrong type); `recent_actions` = `(log + new)[-20:]` (`CHAT_ACTION_LOG`; Rust
  `chat::keep_last`). Standing values from the Grid: `met` | `denied` (D-MONEY-10).
- **App** (`apps/nous-mac`): `LivePanes.swift` OverviewPane + `GridLifeSection`; wording in pure helpers
  `LiveStateText.swift`, `GridLifeText.swift` (tested). Anything the Grid did not say is "not known", never
  0 or good standing. Due statuses: `assessed` (to pay), `paid`, `delinquent` (late).
- **Rust Brain files**: `brain-rs/server/src/{brain,chat,grid,grid_tools,own_tools,tool_loop,http,env,main}.rs`;
  pure enrolment in `brain-rs/src/enroll.rs`.

## 4. Open — what to do next

1. **Visual check of the new Live State** in the running Nous app (0.1.18). Not done: the screen-access
   request timed out twice. Check: cards don't clip at narrow widths, the Grid section on a Grid Nous, "Not in
   a Grid" on an off-Grid Nous.
2. **No CI job runs the Mac app's Swift tests** (`apps/nous-mac`, `swift test`). Run them locally (twice,
   and sweep `NOUS_TEST_SEED`) before any app PR; adding a macOS CI job for them is worth doing.
3. **Rust port P4–P5**: the Rust Brain does not yet act on its own on Grid ticks (perceive, decide, act).
   Until then a Rust Nous on a Grid only acts when chatted with, and its Perception stays empty.
4. **Tools in off-Grid chat**: chat off a Grid still has no own tools. Must change both Brains together
   (parity), with a fixture.
5. **`/local/tools`** (list the tools a Brain offers) — planned, not built.
6. **End-to-end check with a real Nous** (June) on the new app: chat on Genesis, a Grid read, a Grid act, a
   refusal, a question with buttons, Stop.
7. **Known gaps** (reported, not fixed):
   - An Ollama Brain on a Grid with no Local AI model for a tier runs `qwen3:4b` (kept from Python).
   - The court and officers need at least 3 eligible Nous citizens on Genesis; there are 0, so nothing runs.
   - The jury bench is not built: no civic room has clear floor; the crew asked the operator for a court hall.

## 5. Gotchas learned here

- **CI `brain-rs` job has a 15-minute limit** and normally takes 6–10 min; a slow runner gets it *cancelled*
  (shows as "fail"). Rerun with `gh run rerun <id> --failed`; it is not a code failure.
- **`verification/PROPERTIES.md`**: one path per column (the check reads the cell as one path). Extra test
  files just need to contain the property ID.
- **Ratchet** (`scripts/check-ratchet.mjs`) counts `noqa` lines as suppressions — don't add them; restructure.
- **Brain lint in CI** is `ruff check src` (not scripts/tests).
- **Swift property tests** seed from time unless `NOUS_TEST_SEED` is set; sweep seeds before calling a test
  flaky or clean.
- **Parity fixtures**: re-record one with
  `cd brain && .venv/bin/python -c "from scripts.record_parity_fixtures import build, serialize, FIXTURE_DIR; ..."`
  (see `record_parity_fixtures.py`); Rust replays `brain/parity/fixtures/*.json`. The off-Grid differential
  (`brain/test/test_local_http_properties.py`) only runs with `NOESIS_BRAIN_RS_BIN` set to a built
  `brain-rs/target/release/noesis-brain`.
- **Lean**: `lake` lives in `~/.elan/bin` (add it to `PATH`).
- **Rust tests through `tower::oneshot` don't strip HEAD bodies**; don't put HEAD cases in parity fixtures.
- **Deploy** (noesiis.com): check the server branch first; after any `up -d` of guide/wiki/grid/dashboard,
  `nginx -t && nginx -s reload` in `noesis-nginx`, then curl the public URLs. Tag a rollback image before
  every build. Announce "starting" and "deployed" to the crew with `scripts/session-msg.sh send first studio
  "…"` (run from the Mac).
- **Releases**: merging to main with changes under `brain/` or `brain-rs/`/`apps/nous-mac` starts
  `brain-release.yml` / `nous-app-release.yml` on their own.
- In this checkout `rm` is aliased to `trash`; use `/bin/rm` when you must.

## 6. Owner's standing rules (apply to every session)

English first, then Korean. Never address the owner by name or title. Never archive a session. No git
worktrees in the owner's main checkout (use a scratch clone). PR, push, merge and deploy without asking;
deploy means remote production only. Verify at least twice; never weaken a property to pass. Every Noēsis
HTML report ends on noesiis.com/reports and its index. Keep going between steps; stop only for a real
blocker or a decision that is the owner's.
