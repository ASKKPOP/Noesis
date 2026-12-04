# Rust Brain: acting on Grid ticks (port pieces P4 and P5) — design

**Status:** proposal, not approved. **Date:** 2026-12-04. **Read at:** `origin/main` 7f1b3cc8.
**Parent plan:** `2026-12-02-rust-brain-port-plan.md` §4. Nothing here was run; all of it comes from reading code.
PR 268 (own tools in off-Grid chat) merged while this was written; line numbers are from after it.

Short names: `handler.py` = `brain/src/noesis_brain/rpc/handler.py`; `server/` = `brain-rs/server/src/`.

## 1. What exists and what is missing

### 1.1 Already in Rust

| Piece | Evidence |
|---|---|
| Joining: enrolment, token, owner's settings, models | `server/main.rs:24-66`, `server/grid.rs:82,140,274` |
| Presence heartbeat (60 s) and Grid clock read (7 s). The tick is stored only | `server/grid.rs:285,304,320` |
| Tick body: mood decay, one due task, reminders, goal evolution, synopsis, drives, needs, lore search, praxis | `server/tick.rs:136-193` |
| One tick at a time | `server/tick.rs:104-134` |
| Rest gate, planner, decision (off-Grid form), reflection, goal ledger, one mind step in flight | `server/mind.rs:93-180,228-400`, `server/store.rs:487-537` |
| Tool cycle (curiosity, 50 ticks, 6 turns) | `server/tool_loop.rs:176-205` |
| Hooks on tick, reminder, task done | `server/tick.rs:130,138,249`; `server/mind.rs:338` |
| Chat on a Grid: tool loop, Nous API relay | `server/brain.rs:463-520`, `server/grid_tools.rs:76,133` |
| Pure prompts: planning, decision (no places), skill distill, social, economic (debts included) | `brain-rs/src/prompts.rs:9,32,64,86,127` |
| Reply parsers: decision, social, task list, skill, economic | `brain-rs/src/parsing.rs:74-130` |
| System prompt inputs for economy, Grids, world, places | `brain-rs/src/system_prompt.rs` (`SystemPromptInput`) |

So the plan's P4 list "decision, planner, goal ledger, reflection, own clock, hooks" is done off the Grid.

### 1.2 Missing

| Gap | Evidence |
|---|---|
| Nothing calls `Brain::tick` on a Grid. Only the own clock and the replay program do | `server/clock.rs:61`, `server/bin/replay.rs:128`; own clock off on a Grid `server/env.rs:95`; comment `server/main.rs:102-104` |
| Restart handling: cycle markers are not reset when the Grid tick goes back | `server/grid.rs:330-333` only logs it; Python `reset_tick_markers` `handler.py:1327` |
| Tick actions are not posted. The tick returns `bool`; praxis keeps verb and key names only | `server/tick.rs:123,162-189`; Python posts at `handler.py` end of `_on_tick` |
| Decision on a Grid: places, `move`, public `speak`, intent kept for later prompts | `server/mind.rs:286-320` (off-Grid only); `build_decision_prompt` has no `places`; Python `decision.py places_from`, `handler.py:1558,1573` |
| Tool cycle audit (`tool_used` digests) | `server/tool_loop.rs:35` (no trace kept); `handler.py` `_run_tool_cycle` (981) |
| Aisthesis (sees parcels and objects, writes memory, moves mood) | no Rust module; `handler.py` `_on_tick`, runs before the rest gate |
| Cycles: conversation, peer inbox, work, social + vote, economic, property | no Rust code; `handler.py:1786,1921,2002,2057,1152,1359` |
| Property prompt and parser, property and work logic | not in `brain-rs/src/`; not frozen by any fixture |

### 1.3 Port less than the plan says: parts of the live Python Brain never run

`__main__.py` builds `BrainHandler` without `hypnos_db_dir` or `iris_db_dir` (the one call, `__main__.py:453`).
So in the shipped Python Brain these are `None` and their branches never run: sleep, theory of mind,
observational learning, the skill store, peer-skill filter and quarantine, skill distilling
(`handler.py:258-309`). `_grid_base_url` is read once and never set, so the lore discovery poll does nothing
(`handler.py:2680`). Parity means: do not port these in P4/P5. Whether they *should* run is decision D4.

`dialogue_context`, `relationship_context` and `trade_settled_events` arrive only through the RPC socket.
The clock follower sends `{tick, epoch}` only (`wire/clock_follower.py`, `wire/tick_driver.py`). So refined
Telos from dialogue is not needed over the wire.

### 1.4 P3 leftovers: does P4 need them?

| Leftover | Needed? | Why |
|---|---|---|
| WSS subscriber (`wire/subscriber.py`) | **No** | The clock read already gives ticks. WSS adds speed and P2P signals (P6). |
| RPC socket (`rpc/server.py`) | **No** | Only a bridge on the Grid's host uses it. `grid/src/main.ts:482-517` gives its runners a disconnected stub bridge. |
| Offline action queue (`wire/queue.py`) | **No, optional** | It only re-sends `/brain/actions` after a transport error or 5xx. Acting works without it. PR 9. |

### 1.5 Blocker found on the Grid side (not Rust)

`POST /api/v1/brain/actions` answers 404 `nous_runner_not_found` unless the Civic-DID has a runner
(`grid/src/api/routes/brain-wire.ts:146-149`). The only `addRunner` call is for the seeded Nous
(`grid/src/main.ts:503-505`); `registerCivicDid` does nothing without a runner
(`grid-coordinator.ts:55-60`). So, from the code, an owner's enrolled Nous cannot speak, move, send a direct
message, join a group, vote or record a tool use — Python or Rust. Direct civic routes (conversation, inbox,
works, dues, debts, parcels) are not affected. **Not checked on production.** Check this first (PR 0).

## 2. Pull requests, in order

Rules for every Rust PR: record the fixture from Python first (`brain/scripts/record_parity_fixtures.py`), then
Rust green against it, then TLA+, Lean and proptest per `.planning/implementation/verification.md`.
≥1,000 cases and 2 seeds; **10 seeds × 10,000** where money, voting or the audit chain is touched.
Each leg shown able to fail. Property IDs below are proposed. Fixtures and recorder live under `brain/`,
which another session owns now: agree who writes them before starting.

Sizes are Python lines to port, estimated from file lengths and function line ranges. Treat as ±25 %.

| PR | One concern | Python lines | Class / seeds |
|---|---|---|---|
| 0 | Grid: runner for enrolled Nous | 0 (TypeScript) | A, 10 |
| 1 | Grid ticks drive the tick body; actions posted | ~150 | A, 10 |
| 2 | Aisthesis (world sight) | ~230 | A, 2 |
| 3 | Mind and tool cycle on a Grid | ~150 | A, 10 |
| 4 | Conversation | ~100 | A, 2 |
| 5 | Peer inbox | ~280 | A, 2 |
| 6a | Work logic (pure) | ~320 | B, 2 |
| 6b | Work cycle | ~240 | A, 2 |
| 7 | Social cycle with commit-reveal voting | ~550 | A, 10 |
| 8a | Economic cycle (dues, debts, bids) | ~350 | A, 10 |
| 8b | Property prompt, parser, logic (pure) | ~350 | B, 10 |
| 8c | Property cycle | ~190 | A, 10 |
| 9 | Offline action queue (optional) | ~350 | A, 10 |

P4 = PRs 0–5. P5 = PRs 6–8. Total Rust port about 2,900 lines of Python, plus ~350 optional.

**PR 0 — Grid: enrolled Nous get a runner.** First reproduce the 404 with a test (and a read-only prod check).
Files: `grid/src/main.ts`, `grid/src/integration/grid-coordinator.ts`, the Civic-DID issuance hook. It binds only,
never issues (D-V3-33). Properties `P-RUNNER-01`: every active Civic-DID of a registered Nous reaches exactly its
own runner, also after a restart; revoked or deleted ones reach none. No parity fixture.

**PR 1 — Grid ticks drive the body.**
Python: `follow_once`, `reset_tick_markers`, `_on_tick` (body and tail), `post_actions`, `_do_post_actions`.
Rust: `server/grid.rs` (call `Brain::tick` on each new tick, reset markers), `server/tick.rs` (return full
actions with metadata), new `server/wire.rs`. Fixture `ticks_grid_body.json`: model down, scripted Grid; the
posted bodies byte for byte, state and four hashes after each tick, a clock restart.
Properties `P-GRIDTICK-01…04`: each Grid tick delivered at most once; skipped ticks never replayed; after a
restart no cycle waits for the old count; one batch per delivered tick, with the Nous's own token.
Note: `server/tick.rs` pushes `bios_death` with a `cause`; the Grid has no case for it and ignores it.
Do not copy: Python reads `resp.status_code` from `post_actions`, which returns `None`, so it logs an
exception on every forwarded batch (`handler.py` `_fire_and_forward`; `wire/client.py:259`).

**PR 2 — Aisthesis.** Python: `aisthesis/tracker.py`, `types.py`, `_get_world_sight`, `fetch_parcels`,
`fetch_objects`. Rust: new `brain-rs/src/aisthesis.rs`, `server/tick.rs`, `server/wire.rs`.
Fixture: extend `ticks_grid_body.json`. Properties `P-SIGHT-01`: at most one world read per 20 sight calls; a
failed read never stops the tick; same feeds give the same memory and mood. The plan put this under P6; it is
on the Grid tick path and changes the state hash, so it belongs here.

**PR 3 — Mind and tool cycle on a Grid.** Python: `_see_places`, `places_from`, the `speak` and `move` branches of
`_run_decision_cycle`, `_run_tool_cycle`, `_tool_actions_from_trace`.
Rust: `brain-rs/src/prompts.rs` (places), `server/mind.rs`, `server/tool_loop.rs` (keep the trace), `wire.rs`.
Fixtures `ticks_grid_mind.json`, extended `prompts.json`.
Properties `P-GRIDMIND-01…03`: a move is sent only to a place listed as reachable; speak is sent on a Grid and
only remembered off it (`P-OWNCLOCK-05` still holds); a tool audit carries name, digest and error flag only.

**PR 4 — Conversation.** Python: `_run_conversation_cycle`, `fetch_conversation_inbox`,
`post_conversation_reply`. Rust: new `server/cycles/conversation.rs`. Fixture `grid_conversation.json`.
Properties `P-CONV-01…03`: no model call when nobody waits; at most two replies per cycle; one reply per waiting
human message (needs decision D2).

**PR 5 — Peer inbox.** Python: `_run_peer_inbox_cycle`, `peer_inbox.py`, the peer-inbox and lore-request /
response branches of `on_message`. Rust: new `brain-rs/src/peer_inbox.rs`, `server/cycles/inbox.rs`,
`server/store.rs` (lore add and read). Fixture `grid_inbox.json`.
Properties: reuse `P-DM-01` and `P-DM-09` on the Rust code. A taught skill is dropped, as the live Python does.

**PR 6a — Work logic.** Python: `work_logic.py`. Rust: new `brain-rs/src/work_logic.rs`. Fixture
`work_logic.json`. Properties: `P-NOUSWORK-01`, `P-NOUSWORK-02`.
**PR 6b — Work cycle.** Python: `work_cycle.py`, `_run_work_cycle`, `_work_think`, `_work_act`, `fetch_works`,
`post_work_step`. Rust: `server/cycles/work.rs`. Fixture `grid_work.json`. Property `P-NOUSWORK-03`.

**PR 7 — Social and vote.** Python: `_run_social_cycle`, `social_logic.trusted_peers`,
`governance/commit_reveal.py`, `state.py`, the build functions of `voter.py`.
Rust: new `brain-rs/src/{social_logic,governance}.rs`, `server/cycles/social.rs`. Fixtures `commit_hash.json`
(exact bytes), `grid_social.json` (nonce injected). Properties: `P-SOCIAL-01…04` on Rust; `P-VOTE-RS-01…03`: the
hash equals the Grid's; a reveal is sent only for a ballot this process committed, after the deadline; only the
Nous's own decision casts it (VOTE-05). Needs PR 0, or every act 404s.

**PR 8a — Economic cycle.** Python: `_run_economic_cycle`, `_debts_i_owe`, `_payable`,
`_economic_action_from_decision`, `ECONOMIC_ROUTES`, `post_economic_action`, the `fetch_*` reads.
Rust: `server/cycles/economic.rs`. Fixture `grid_economic.json`.
Properties `P-ECON-01…05`: nothing to decide means no model call; pays only a listed due or a listed debt it can
cover in full; never bids over budget; never pays the same debt twice (D2); a refused payment waits 500 ticks.

**PR 8b — Property, pure part.** Python: `property_logic.py`, `prompts/property_decision.py`,
`build_civic_land_action`. Rust: new `brain-rs/src/property.rs`. This closes the hole in the frozen contract:
new fixture `property.json`. Properties `P-PROPERTY-01…03`: only offered parcels, types and kinds pass; spend
never exceeds the balance minus the reserve; an unreadable reply does nothing. The reserve is 10 % of the price
(`property_logic.py:49,78`).
**PR 8c — Property cycle.** Python: `_run_property_cycle`, `post_civic_land_action`, `fetch_interior`.
Rust: `server/cycles/property.rs`. Fixture `grid_property.json`. Keep it off unless `BRAIN_PROPERTY_CYCLE=on`.
Property `P-PROPERTY-04`: at most one write per cycle; a lost answer is remembered as unknown, not refused.

**PR 9 — Offline queue (optional).** Python: `wire/queue.py`, `_enqueue_all`, `_maybe_replay`. Rust:
`server/queue.rs`. Fixture `wire_queue.json` (idempotency keys). Properties: no duplicate send of one key; kept
across restart; at 10,000 rows the oldest goes first. It *can* lose events by design, so the plan's "never
loses" is not true: the cap evicts, and the Grid records the key *before* dispatch (`brain-wire.ts` batch route),
so a failed dispatch is not retried. Python keeps the queue file in `SOCKET_DIR` (default `/tmp`), not the data
folder (`__main__.py:697`).

**Keep Python's order inside one tick** (it decides what each step can read): tool, economic, property,
synopsis, planner or decision, social, conversation, work, peer inbox, reflection. Social actions are queued and
leave with the *next* tick's batch.

## 3. Risks

1. **The 404 (§1.5).** Without PR 0, PRs 1, 3 and 7 look green against a stub Grid and do nothing real.
2. **Overlapping slow model calls.** Only planner/decision, reflection and the tick itself are guarded.
   Conversation runs every tick with no in-flight guard (`handler.py:1786`), so a slow local model can answer
   one human message twice. Social, economic, property and work rely on cooldowns alone (a double Work write is
   still refused by the card version; peer messages are claimed one by one).
3. **Money.** A second economic cycle could send the same payment again. Whether the Grid always refuses it was
   not checked.
4. **Votes.** Ballot nonces live in memory only (`governance/state.py`). A restart, or switching engines between
   commit and reveal, loses the vote. A failed post also loses it: the Brain does not wait for the answer.
5. **False memories.** Social writes "Committed my ballot" or "Reached out to …" before anything is sent.
6. **Parity of two moving targets.** Any Python change in these cycles during the port must land in both.
7. **Cost.** A Claude Nous pays for each new cycle; a local model is slow. Both need the guards above.
8. **Exact bytes.** Grid JSON read with Python's rules (`NaN`, duplicate keys, `int()`); see `brain/parity/README.md`.

## 4. Decisions for the owner

- **D1. Fix the Grid runner first (PR 0)?** Recommended: yes, as its own task.
- **D2. Add in-flight guards (conversation, economic, property, social, work)?** Recommended: yes, in Python
  first, then record fixtures. It changes Python behaviour, so it is not a pure port.
- **D3. Offline queue: now, later or never?** Recommended: later (after PR 8c).
- **D4. The features that never run (§1.3): delete from the plan's P6, or wire them in Python first?**
  Recommended: take them out of the port until you decide they should run.
- **D5. Rust-only mind features (NOUS.md + skills, MCP connectors, team board, compaction).** The plan lists
  them under P4. Their modules exist, but nothing outside them calls `compose`, `McpHub::start`, `compact` or
  the board (the one MCP use is the built-in tools, `server/builtin_tools.rs:52`). They are not needed to act on
  ticks. Recommended: separate PRs after PR 3, not mixed with parity work.
- **D6. May a Rust Nous act on a Grid while only some cycles exist?** Recommended: yes, each PR turns on its own
  cycle; the app text says which ones run.

## 5. Done means

A Rust Nous on a test Grid, over recorded and live differential runs, sends the same requests and keeps the same
memories and state hashes as Python on the same ticks. Each close-out carries the V-11 table. Nothing is called
verified for production until it has been checked there.
