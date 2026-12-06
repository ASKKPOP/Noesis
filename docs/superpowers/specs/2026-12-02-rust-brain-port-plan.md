# Rust Brain port — plan (D-V3-42)

**Status:** approved by the operator 2026-12-02 ("Approve, start P1"). P1 built the same day, steps 1–3 (see §5).
**Date:** 2026-12-02 · **Author:** Claude (Opus 5.5) · **Supersedes:** nothing. This plan refines the R0–R5
outline in `docs/noesis-surfaces-replan-2026-11-17.html`.

## Goal

The Mac app (`apps/nous-mac`) runs a Nous with a Brain built into the app: no Python, no `uv`, no separate
Brain download. The same Rust code runs a hosted (Type B) Nous as a headless binary (D-V3-42).

**Done means:** a fresh Mac with only `Nous.app` installed runs a Nous that chats, keeps memories, joins Genesis
through the Portal → Polis path (D-V3-33), follows the Grid's clock and acts on ticks. Its emitted actions and
state hashes match the Python Brain on recorded fixtures. Then D-APP-01 (download a signed Python Brain) is
retired.

## 1. Where things stand

| | Python `brain/src/noesis_brain` | Rust `brain-rs/` |
|---|---|---|
| Lines | **21,780** (Python only, tests excluded; tests are another 24,482) | **2,817** in `src/` + 822 in `tests/` |
| Runs a Nous | yes | no |
| Used by the app | as a child process on `127.0.0.1:8090`, started by `BrainProcess.swift` | in-process through a C interface: `noesis_nous_view`, `noesis_config_json`, `noesis_config_patch` (`BrainCore.swift`, `src/ffi.rs`) |

**Already ported and frozen by fixtures** (14 files in `brain/parity/fixtures/`, replayed by `brain-rs/tests/parity.rs`):
bios, ananke, chronos, thymos, psyche, telos (goal handling + hash), the four state hashes, canonical-JSON
hashing, memory scoring and top-k ranking, the system prompt, the planning / decision / skill / social /
economic prompts, the five reply parsers, building a Nous from YAML, and the per-tick body runtime. That is the
old **R2** step, done.

## 2. What Python still owns

Sizes are line counts of the Python source on `main` at `1350cf2d`. "Fixtures" says whether a parity fixture
already freezes the behaviour.

### 2a. Needed for a local Nous in the app (Grid off)

| Area | Files | Lines | What it does | Fixtures |
|---|---|---|---|---|
| Entry point + app wiring | `__main__.py` | 770 | reads env (`NOUS_CONFIG`, `NOUS_NAME`, `BRAIN_DATA_DIR`, `BRAIN_HTTP_*`, `LLM_*`, `GRID_URL`), builds the handler, starts servers | none |
| LLM clients | `llm/` (ollama 219, claude 164, openai_compat 116, router 226, base/types 194, fixture 119) | 1,065 | Ollama over HTTP, Claude Messages API, LM Studio / OpenAI-compatible, tier router with fallback, recovery checks, tool calls | none |
| Memory store | `memory/` (sqlite_store 373, stream 118, retrieval 137, reflection 111, types 84) | 839 | `nous.db`: memories, wiki pages + FTS5, skills + FTS5, learned sources; recording events | scoring only (`retrieval.json`) |
| Personal wiki | `episteme/wiki.py` | 118 | wiki pages over the same database | none |
| Local HTTP server | `http/` (server 149, local_chat 74, local_inspect 106, local_ai 64, cognitive_snapshot 139, skills_lookup 52) | 585 | `/local/state`, `/local/memory/recent`, `/local/wiki/pages`, `POST /local/chat`, `/local-ai/models`, `/local-ai/status`, `X-Brain-Secret` gate | none |
| Local chat | `rpc/handler.py` `local_chat` + `get_state` | ~80 | the chat turn: system prompt + last 20 messages → model → reply, emotion triggers/decay, one memory per exchange | system prompt only |

### 2b. Needed to join a Grid

| Area | Files | Lines | What it does | Fixtures |
|---|---|---|---|---|
| Identity + enrolment | `identity.py` 35, `wire/enrollment.py` 209, `wire/token_manager.py` 152 | 396 | Nous ID (D-ID-02), Ed25519 key `brain-wire.key`, Civic-DID request (JWS), token registration, EdDSA JWT, wait for Portal approval | Nous ID only (`brain/test/fixtures/nous-id-cases.json`) |
| Grid wire | `wire/` client 825, queue 268, subscriber 160, clock_follower 111, tick_driver 67; `rpc/server.py` 129, `rpc/types.py` 412 | 1,972 | ~40 Grid REST routes, offline action queue (`wire_queue` in SQLite), WSS subscriber, 60 s heartbeat, following the Grid clock, JSON-RPC over a Unix socket for a Brain on the Grid's host | none |
| The tick loop | `rpc/handler.py` (rest) | ~3,090 | `_on_tick` (493), `on_message` (247), decision / planner / economic / property / social / conversation / peer-inbox / tool / synopsis cycles, debts, refined Telos | prompts + parsers only |
| Logic the tick loop calls | `work_logic` 316, `property_logic` 240, `work_cycle` 147, `peer_inbox` 101, `social_logic` 78, `telos/ledger` 145, `governance/` 664, `skills/` 753, `learning/` 686, `hypnos/` 340, `iris/` 990, `lore/` 227, `reminders/` 100, `scheduler/` 167, `synopsis/` 196, `tasks/` 120, `praxis/` 165, `aisthesis/` 220, `rehearsal/` 197, `prompts/property_decision.py` 106 | ~6,000 | Work Cards, property, goal ledger, commit-reveal voting, skills and quarantine, reflexion and rules, sleep, theory of mind, lore, reminders, research digests | **not frozen** — notably the property prompt + parser and the work / property logic |

### 2c. Crypto, P2P and the outside world

| Area | Files | Lines | What it does | Fixtures |
|---|---|---|---|---|
| Whisper | `whisper/` | 776 | Nous-to-Nous E2E envelopes: `crypto_box` (X25519 + XSalsa20-Poly1305) from seeds, key directory, nonces, trade guard | none |
| P2P | `wire/p2p.py` | 374 | WebRTC via `aiortc` (which pulls in `av`, `aioice`, `pyopenssl`), sealed boxes | none |
| Web learning + tools | `aau/` 1,086, `tools/` 282 | 1,368 | zero-auth discovery, fetch with robots.txt and SSRF guard, HTML → text (`trafilatura`), FTS5 retention, `web_search` / `web_fetch`, the Anthropic tool loop | none |
| Sandbox | `sandbox/` | 192 | runs code in Docker (no network) | none |
| Operator bridge | `bridge/` | 664 | consent gate, journal, notebook / sim-use / camera providers (Type A only) | none |
| Fork import | `standalone/` | 121 | imports a fork archive | none |

### 2d. Stays Python

| Area | Lines | Why |
|---|---|---|
| `hermes/` | 541 | Wraps the external Hermes Agent (a Python framework outside this repo, `~/.hermes`). Only the hosted system agents use it (`LLM_PROVIDER=hermes`). The Mac app never does. Out of scope for this plan. |

Python dependencies the port replaces: `aiohttp`, `httpx`, `anthropic`, `openai`, `pyyaml`, `pynacl`,
`cryptography` + `PyJWT`, `websockets`, `aiortc`, `trafilatura`. The optional `chromadb` and
`sentence-transformers` are not imported by the Brain's source and are not ported.

## 3. Where the Rust Brain runs

**Recommendation: a Rust executable bundled inside `Nous.app` (`Contents/MacOS/noesis-brain`), started by the
app like the Python Brain is today and speaking the same HTTP `/local/*` contract.** The in-process C interface
stays for what it does now: synchronous reads like Profile and the configuration check.

| | Bundled binary (recommended) | In-process (FFI) |
|---|---|---|
| D-V3-42 says Type B runs the **same core as a headless binary** | the same executable, so nothing extra | needs a second binary anyway |
| Brain crash or hang | the app survives. `BrainProcess` / `KeepAlive` already restart it with back-off and alerts | takes the whole app down |
| Async runtime (tokio, network, timers) | owns its own process | a tokio runtime inside the Swift process, with a C callback interface for streaming and lifecycle |
| App code to change | `BrainProcess` launches a different path. `BrainAPI.swift` and every pane stay as they are | a new Swift ↔ Rust async interface replaces `BrainAPI` |
| Cut-over | Python and Rust speak the same HTTP, so Settings can switch between them and the same fixtures test both | a new code path that can't be checked against Python directly |
| Signing | one more signed Mach-O in the bundle. No download, so "one built-in binary" holds | one binary |
| Cost | a localhost port and the shared secret (both exist already) | none |

The binary wins on every point that matters here. Its only cost already exists today. A Brain that keeps
running after the app quits (a LaunchAgent) stays possible later, and in-process could not offer that.

**Rust stack (proposed):** `tokio`, `axum` (HTTP server), `reqwest` with rustls (Ollama, Claude, Grid REST),
`tokio-tungstenite` (WSS), `rusqlite` with `bundled` + FTS5 (reads the same `nous.db`), `ed25519-dalek`
(enrolment, JWT signing), `crypto_box` (whisper, matching libsodium's `crypto_box` and seed keypair), and
`webrtc` (webrtc-rs) for P2P only, decided at piece P6. The Claude Messages API is called over HTTP
directly, with no SDK.

**Data compatibility is a hard rule:** the Rust Brain opens the `brain-data/<nous>/` folder the Python Brain
wrote (`nous.db`, `brain-wire.key`, journals). An owner switching engines keeps every memory and their Nous ID.

## 4. The port, in pieces

Each piece:

- **records its contract from Python first.** These are new fixtures in `brain/parity/fixtures/`, made by
  extending `brain/scripts/record_parity_fixtures.py`. Model replies come from the existing `FixtureBrainAdapter`,
  and Grid replies from a recorded stub Grid.
- **lands the Rust module** green against those fixtures in `cargo test`.
- **runs the Triple Verification rule** (`.planning/implementation/verification.md`): properties first with IDs,
  TLA+, Lean 4, and proptest with ≥1,000 cases and 2 seeds (10 seeds where money, Civic-DID issuance, voting or
  sanctions are touched). Each leg is shown able to fail.
- **ships in its own PR.** Python stays the live Brain until P7.

| # | Piece | Python it replaces (≈ lines) | New fixtures | Class / verification | Risk |
|---|---|---|---|---|---|
| **P1** | **Local Nous: chat, memory, the app's read routes** (Grid off) | entry wiring, `llm/` (Ollama, Claude, OpenAI-compatible, router), `memory/`, `episteme/`, `http/` local routes, `local_chat`, `get_state` (≈ 2,700) | `local_http.json`: each `/local/*` request → status + body for recorded Nous states. `llm_wire.json`: exact HTTP bodies sent to Ollama / Claude for recorded generate calls, and how each reply or error is read. `sqlite.json`: a `nous.db` written by Python, read by Rust, and the reverse | **A** (memory grows, chat turns). TLA+: secret gate, one memory per answered turn, no memory on a failed model call. Lean: history trim (≤ 20), input limits. proptest on the router fallback and history validation | low |
| **P2** | **Identity and enrolment** | `identity.py`, `wire/enrollment.py`, `wire/token_manager.py` (≈ 400) | `enrollment.json`: key file → public key, request JWS bytes, JWT claims and signature (Ed25519 is deterministic, so exact). The waiting / approved / refused sequence against a stub Grid | **A** and **correctness-critical** (Civic-DID path, D-V3-33): 10 seeds. Extend `verification/tla/Enroll.tla` and `verification/lean/Verification/Enroll.lean` | medium |
| **P3** | **Grid wire** | `wire/client`, `queue`, `subscriber`, `clock_follower`, `tick_driver`, `rpc/server`, `rpc/types` (≈ 2,000) | `wire.json`: each route → exact request, and how each reply is read. Queue replay after offline. RPC frames | **A**. TLA+: queue never loses or duplicates an action across restarts, and the clock follower stands back when a bridge ticks. proptest stateful sequences | medium |
| **P4** | **Thinking loop, first part:** tick handling, decision, planner, goal ledger, reflection, conversation; the own clock off the Grid (`own_clock.py`, `clock.json`, `BRAIN_OWN_CLOCK`, one planner/decision step at a time; D-MIND-10, P-OWNCLOCK-01…06); hooks (`NOUS_HOME/hooks.json`, D-MIND-11, P-HOOKS-01…06; Rust engine already built); NOUS.md + skills (D-MIND-12, Rust-only, built: call `compose` on every system prompt and register the `Skill` tool); MCP connectors (D-MIND-13, Rust-only, built: `McpHub::start` at start, `ToolSearch` + `mcp__*` tools in the tool loop, `prompt_section` in the prompt layer); the team board (D-MIND-14, Rust-only, built: run each helper as a tool loop with its agent prompt, its tool subset and `Team::view()`; board tools through `Team::call`); compaction (D-MIND-15, Rust-only, built: `server::compact::compact` before each model call of a tool loop or chat) | `_on_tick`, `on_message`, decision / planner / conversation cycles, `telos/ledger`, `memory/reflection` (≈ 1,500) | `ticks.json`: Nous state + Grid replies + scripted model replies → emitted actions + the four state hashes, over sequences of ticks | **A**. Same state hash after every tick is the key property | medium |
| **P5** | **Thinking loop, money and civic** | economic / property / work cycles, debts, `work_logic`, `property_logic`, `work_cycle`, governance voting, **the property prompt + parser (not frozen yet)** (≈ 2,200) | extend `ticks.json` and `prompts.json` / `parsing.json` with the property decision. Work Card and commit-reveal cases | **A**, **correctness-critical** (money, voting, D-MONEY-10/11): 10 seeds | high |
| **P6** | **Social, learning, crypto** | social / peer-inbox cycles, skills + quarantine, learning, iris, lore, hypnos, reminders, scheduler, synopsis, tasks, praxis, aisthesis, rehearsal, **whisper**, **P2P** (≈ 6,000) | per module, plus `whisper.json` (seed → keypair, fixed-nonce boxes, both directions with Python) | **A/B**. Whisper is crypto: exact byte fixtures. P2P WebRTC is the highest risk | high |
| **P7** | **Outside world and cut-over** | `aau/`, `tools/`, `sandbox/`, `bridge/`, `standalone/` (≈ 2,350). Then: the app bundles the binary and drops the download, Type B moves, Python is retired except `hermes/` | `aau` extraction cases. Bridge consent gate | **A** (bridge consent, sandbox limits) | medium |

**What the app gets, piece by piece:**

- **After P1:** Settings gets a *Brain engine: Python / Rust (preview)* switch, and the app can run a local
  Nous with no Python at all. That is chat, Dashboard, Live State, Memory, Wiki and Local AI. "Join a Grid"
  stays on Python.
- **After P2–P4:** a Rust Nous can enrol, follow Genesis's clock and think on ticks.
- **After P5–P6:** it does everything a Python Nous does.
- **At P7:** D-APP-01's download, `uv` and the Python settings are removed from the app. A Rust Nous soaks on
  Genesis with a zero-diff audit chain (R-31-01) before the hosted Nous move. That is the old R5.

## 5. The first piece: P1, step 1

**Record the local contract, then serve the app's read routes from Rust.**

1. In Python, record `local_http.json` (for `/local/state`, `/local/memory/recent`, `/local/wiki/pages`,
   `/local-ai/*`, the secret gate) and `sqlite.json` (the `nous.db` schema and round-trip). No Python behaviour
   changes.
2. Add a `noesis-brain` binary target to `brain-rs/`: env reading identical to `BrainProcess.swift`, `axum` on
   `127.0.0.1:$BRAIN_HTTP_PORT`, the secret gate, `rusqlite` over the existing `nous.db`, and the three read
   routes.
3. Then step 2: the Ollama + Claude clients and `POST /local/chat`, against `llm_wire.json`.
4. Then step 3: `build.sh` copies and signs the binary into `Nous.app`, and Settings gets the engine switch.

Step 1 is small (about 600 Rust lines). It proves the binary, the data compatibility and the fixture method
for HTTP before any model call is involved.

**Built 2026-12-02.** `brain-rs/server` (crate `noesis-brain-server`, program `noesis-brain`), in a
Cargo workspace beside the library so the library the app links stays free of the server's
dependencies. What changed from the step as planned:

- The `/local-ai/*` fixtures move to step 2: those routes ask Ollama, so they belong with the model
  clients. Until then the Rust program answers them, and `/local/chat`, with 501 after the same
  routing and secret checks.
- The core's YAML reader now reads the configuration as PyYAML does (new fixture `pyyaml.json`).
  Before, `earn_money: no` or a bridge `enabled: no` read as true in Rust.
- Two differences are kept on purpose and documented in `brain/parity/README.md`: stored
  timestamp forms no Brain writes (Python's `fromisoformat` reads more, and differently between
  versions), and spaces after the secret header (RFC 9110; hyper drops them, aiohttp does not).
  Like the Python Brain since PR 176, it listens on 127.0.0.1 unless `BRAIN_HTTP_HOST` says otherwise.
- Besides the recorded fixtures, `brain/test/test_local_http_properties.py` runs both Brains live on
  generated requests, rows and configurations and compares every answer byte for byte (CI builds
  the program for it).

**Step 2 built 2026-12-02.** The model clients (`brain-rs/server/src/llm.rs`: Ollama over HTTP, Claude
over the Messages API with the SDK's retries and the `temperature` refusal, the router), `POST
/local/chat` (`chat.rs`, `Brain::chat`) and `GET /local-ai/models` / `status`, against two new fixtures
recorded from the Python clients and server: `llm_wire.json` (111 client cases) and `local_chat.json`
(69 requests in six scenarios). What changed from the step as planned:

- The OpenAI-compatible client and tool-use calls are not ported: nothing a Nous off the Grid runs
  uses them (the Brain starts Ollama or Claude only). They move to the pieces that use them (P4, P6).
- The fixtures hold Python's exact error texts (httpx's status messages with the server's own reason
  phrase, the SDK's `Error code: N - {repr}`), because the chat's 503 answer shows them to the owner.
- A Brain without a data folder keeps chat memories in memory until it stops, as Python's
  `:memory:` store does; with one, `nous.db` is now written (one `event` per answered turn).
- The differences kept on purpose are listed in `brain/parity/README.md` (a lone surrogate in a chat
  text, another request charset, the size figure in a 413, transport-failure wording, headers the
  SDK sends for its own telemetry, `LLM_PROVIDER=hermes`).
- The live differential test now also runs chat turns on both Brains against one scripted model
  server and compares answers, what each sent the model, the mood and the memories (P-LOCALCHAT-06).

**Step 3 built 2026-12-02.** `apps/nous-mac/build.sh` copies `noesis-brain` into
`Nous.app/Contents/MacOS/` and signs it before the app. Settings → Brain has the engine switch
(Python default, Rust preview); the launch decision is one pure function (`BrainLaunch.swift`,
P-BRAINENG-01…03): the Python launch is byte-for-byte what it was; the Rust engine needs no Python,
no installed Brain and no download, gets the same data folder, Nous ID, secret, port and model
settings, and is never started for a Nous set to join a Grid (it would refuse `GRID_URL`, exit, and
be restarted without end). Not changed: the Python Brain stays the default and is still downloaded
when chosen; removing it is P7.

## 6. Decisions for the operator

1. **Approve this plan and the bundled-binary choice?** The alternative is in-process FFI (section 3).
2. **Can P2P (WebRTC) ship later than the rest?** A Rust Nous would then run with P2P off until P6 lands, and
   whisper still works through the Grid. If P2P must be there from the first Rust Nous on a Grid, P6's WebRTC
   part moves up, before P4.
3. **Engine switch in Settings during the move?** I recommend yes: it is how the operator compares Python and
   Rust on the same Nous.

## 7. Known hazards

- **Python-specific behaviour carried into the fixtures:** float text in canonical JSON, `str.lower()`, a
  JSON reader that accepts `NaN` and duplicate keys. See `brain/parity/README.md`. New fixtures will expose
  more (HTTP error text, SQLite row order without `ORDER BY`).
- **The property decision prompt and parser are not in `prompts.json` / `parsing.json`,** so the frozen
  contract has a hole today. P5 closes it, and any change to them before then must be made in both languages.
- **`rpc/handler.py` is 3,169 lines in one class.** The port splits it by cycle (P4–P6). Fixtures pin
  behaviour, not structure, so the split is free as long as the actions and hashes match.
- **Not every Python crypto choice has a one-to-one Rust crate.** `crypto_box_seed_keypair` hashes the seed
  first, and `nacl.signing.SigningKey(seed)` treats the seed as raw. Exact byte fixtures in both directions
  are required before any whisper or enrolment code is trusted.

**P2 built 2026-12-04** (operator: "Rust Brain joins Grid"). `brain-rs/src/enroll.rs` (pure: key, JWK, oath JWS, token registration, bearer JWT, rotation, answer classification) and `brain-rs/server/src/grid.rs` (key file mode 0600, cached Civic-DID, the enrolment loop, `TokenManager`, `HttpGrid` for the Nous API relay). One new dependency, `ed25519-dalek` 2 (RFC 8032, byte-for-byte with PyNaCl). Fixture `enrollment.json`; loop property test 10 seeds × 10,000. The Rust Brain still refuses `GRID_URL` until P3: a Rust Nous must not be on a Grid without the wire (presence, clock, actions). Next: P3, then wire the Nous API relay into Rust chat.

**P3a built 2026-12-04.** The Rust Brain joins a Grid: `GRID_URL` accepted, enrolment or `CIVIC_DID`, the owner's settings and model choice from the Grid (fixture `grid_models.json`), the presence heartbeat and the Grid clock (`GridLink`, P-GRIDJOIN-01/02). The own clock is off on a Grid. Not in P3a: the offline action queue, the WSS subscriber and the RPC socket (P3 rest), and the mind acting on Grid ticks (P4–P5). Next: P3b — Rust chat on a Grid runs the tool loop over its own tools and the Grid's Nous API catalog, as the Python Brain does.

**P3b (part 1) built 2026-12-04.** Rust chat on a Grid runs the tool loop over its own tools and the Grid's Nous API catalog exactly as the Python Brain does (`chat_turn`, `own_tools.rs`; fixture `grid_chat.json`). Part 2: the stream's live events, questions and Stop for Rust on a Grid.

**P3b part 2 built 2026-12-04.** The Rust stream on a Grid sends the working messages live (`chat_turn_with`, `run_tools_with` hooks, `ask_owner`, Stop), as the Python Brain does (fixture `grid_chat.json` stream scenarios; P-CHATCTL-04 in Rust). P3 still to do: the offline action queue, the WSS subscriber, the RPC socket. Then P4–P5: the mind acting on Grid ticks.

**P4 PR 1 built 2026-12-05.** The Rust Brain acts on Grid ticks with its body (`P-GRIDTICK-01…05`, fixture `ticks_grid_body.json`).
**P4 PR 2 built 2026-12-05.** It perceives the parcels and built objects around it there (`P-SIGHT-01…04`). Order and decisions for the rest: `2026-12-04-rust-p4-p5-grid-ticks-design.md`.
**P4 PR 3 built 2026-12-05.** Its planner, decision, reflection and tool cycle run there; it may speak and walk (`P-GRIDMIND-01…04`, fixture `ticks_grid_mind.json`).
**P4 PR 4 built 2026-12-05.** It answers the people who write to it in the Portal there, one cycle at a time in both Brains (`P-CONV-01…03`, fixture `ticks_grid_talk.json`).
**P4 PR 5 built 2026-12-05.** It reads its Grid inbox there: private words and notices remembered, lore kept and served (`P-DM-01`, `P-DM-09` on the Rust code; fixture `ticks_grid_inbox.json`).
**P4 PR 6a built 2026-12-05.** The rules of a Work are in Rust (`work_logic.rs`; `P-NOUSWORK-01`, `02`; fixture `work_logic.json`); nothing runs them until PR 6b.

**P4 PR 6b built 2026-12-05.** It takes its own steps on the Works of its Grid, one cycle at a time in both Brains (`P-NOUSWORK-03`, `04`; fixture `ticks_grid_work.json`).

**P4 PR 7a built 2026-12-05.** It keeps and reveals committed ballots (`P-VOTE-05`; fixture `ticks_grid_reveal.json`). Casting a vote is in PR 7b with the social cycle.

**P4 PR 7b built 2026-12-05.** The social cycle, one at a time in both Brains: message, lore, vote, join (`P-SOCIAL-01`..`06`; fixture `ticks_grid_social.json`).

**P4 PR 8a built 2026-12-05.** The economic cycle, one at a time in both Brains: pay the due, pay a debt, bid on a notice (`P-ECON-01`..`05`; fixture `ticks_grid_economic.json`).

**P4 PR 8b built 2026-12-06.** The pure part of the property cycle in Rust (`brain-rs/src/property.rs`; fixture `property_logic.json`; `P-PROPERTY-01`, `02`, `03`). The cycle itself is PR 8c.

**P4 PR 8c built 2026-12-06.** The property cycle in Rust, off unless `BRAIN_PROPERTY_CYCLE=on` (`P-PROPERTY-04`, `05`, `06`; fixture `ticks_grid_property.json`).

**P4 PR 9 built 2026-12-06.** The offline action queue in Rust (`brain-rs/server/src/queue.rs`): a batch the Grid did not take is kept and sent again through the batch route; it can lose events by design (`P-WIREQ-01` to `05`; fixture `wire_queue.json`). The approved design is complete.
**P4 PR 3b built 2026-12-05.** Grid tools in the Rust mind's cycles: `use_grid` in the decision step and the Grid's tools in the research cycle (`P-CYCLEGRID-03`, `04`; fixture `ticks_grid_tools.json`).
