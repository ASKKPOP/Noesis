# Rust Brain: acting on Grid ticks (port pieces P4 and P5) — design

**Status:** approved by the owner on 2026-12-05 with every recommended answer in §4; PRs 1–7, 8a, 3b, 8b, 8c and 9 are built (§0a–§0n); the approved design is complete. **Date:** 2026-12-04, **revised** 2026-12-05 against `origin/main` 18d0b099.
**Parent plan:** `2026-12-02-rust-brain-port-plan.md` §4. §1–§4 come from reading code, before PR 1; nothing in them was run.
Line numbers are from the first reading (7f1b3cc8); `handler.py` has changed since, so go by the function names.

## 0. What changed on 2026-12-05

- The Grid blocker (§1.5) is fixed: an enrolled Nous gets its place on its first act (PR 288, D-PLACE-01). PR 0 is done.
- The Python Brain's mind cycles can now use the Grid (`use_grid`, P-CYCLEGRID-01/02). PR 3 has to port it.
- The Rust Brain now starts the owner's connectors (PR 301), which changes decision D5.
- **Found: a Nous' own vote does not reach the Grid today** (§1.6), so the voting half of PR 7 waits for decision D9.
- Found: the research cycle and `use_grid` can pay through the Grid's tools, so they move to a PR 3b after PR 8a (D10).
- Added: the model-call cost (§2a), the Grid's reply route (§3, risk 2), follower cadence, and decisions D7 and D8.

Short names: `handler.py` = `brain/src/noesis_brain/rpc/handler.py`; `server/` = `brain-rs/server/src/`.

## 0a. PR 1 built (2026-12-05)

On a Grid the Rust Brain now follows the Grid's clock, runs the tick body on each new number, posts that tick's
actions, and resets the cycle markers when the clock is seen to go back. It starts no thinking cycle there. This
closes the first three rows of §1.2 and the follower-cadence row. Properties `P-GRIDTICK-01…05`; fixture
`ticks_grid_body.json`. Verified against stub Grids only, **not on production**.

Where it differs from §2:

- No `server/wire.rs`: the post is in `server/tick.rs` and `server/grid.rs`.
- No 2-second wait before the first tick: nothing else delivers ticks to a Rust Brain.
- Added `P-GRIDTICK-05` (no model call or mind step on a Grid yet) and the switch `BRAIN_CLOCK_FOLLOW=off`, as in Python.
- A failed post is dropped. Python keeps it on a transport error or 5xx and sends it again (PR 9, D3).
- The post waits up to 30 s for an answer; Python waits 10 s.

Limits: a Grid restart is noticed only when the clock is read below the last tick; a panic inside a tick would stop
the follower (not handled, not tested). `aisthesis` (PR 2), the conversation and peer-inbox cycles still run in the
Python Brain only.

## 0b. PR 2 built (2026-12-05)

On a Grid the Rust Brain now perceives its surroundings: it reads the parcel and object feeds at its first tick and
every 20th, and what appeared or vanished becomes a memory and stirs curiosity (`brain-rs/src/aisthesis.rs`,
`server/tick.rs`, `server/grid.rs`; no `server/wire.rs`). `/local/state` shows the percepts. Properties
`P-SIGHT-01…04`; fixture `ticks_grid_body.json` (`world_seen`, `world_floor`). Stub Grids only, **not on production**.

Copied from the Python Brain as it is, and worth a decision (each needs a change in Python first):

- A failed read is cached as an empty world, so the Nous "notices" everything vanish and later come back. Python's
  own comment says the last reading is kept instead; the code does not.
- Built objects are read as "a object": the Grid's feed names their kind `function_type`, which neither Brain reads.
- The Grid's parcel feed has no `owner` field, so a parcel changing hands is seen only through `status`.

Not ported here: the "world around you" block that the Python Brain adds to its system prompt.

## 0c. PR 3 built (2026-12-05)

On a Grid the Rust Brain now thinks: after posting the tick's batch it runs the planner, the decision, reflection and
the tool cycle on the same schedule as off a Grid. A decision reads where the Nous stands and may speak in the Agora
or walk to a listed place; what a tool cycle ran is mirrored to the Grid as digests. Properties `P-GRIDMIND-01…04`
(`P-GRIDTICK-05` retired); fixture `ticks_grid_mind.json`, extended `prompts.json`. Stub Grids and a scripted model
only, **not on production**.

Where it differs from §2:

- No `wire.rs`: the code is in `server/mind.rs`, `server/tool_loop.rs`, `server/grid.rs`.
- **A tool cycle on a Grid is not offered the owner's connectors** (decided while building; the owner may change it).
  Python offers only built-in tools in a cycle, and a connector's name would otherwise reach the Grid's audit chain.
- `use_grid` and Grid tools in a cycle wait for PR 3b, as §4 D10 says.

Copied from the Python Brain: the decision's system prompt names the place as last seen, before this step looks; a
region feed that cannot be read leaves the place named by its id.

## 0d. PR 4 built (2026-12-05)

- Python first (D2): the conversation cycle now runs one at a time (`_conversation_inflight`).
- Rust: `server/src/conversation.rs` (not `server/cycles/`: one file did not need a folder). Fixture
  `ticks_grid_talk.json` (not `grid_conversation.json`, to match the other tick fixtures).
- It asks the Grid who waits first and probes the model only then, or uses the tick's own probe.
- Found while building, true of both Brains and **not changed**: a message a person writes while the model is
  composing is stored before the reply, so the Grid no longer lists the thread and that message is not answered
  until they write again. Also, only the first two listed threads are looked at, so two that keep failing (a blank
  reply, a refused post) can hold the others back.
- Checked against stub Grids and a scripted model only.

## 0e. PR 5 built (2026-12-05)

- Rust: `src/peer_inbox.rs` (what a row is, what a text does) and `server/src/inbox.rs` (the cycle). Flat files, as
  in PR 4. Fixture `ticks_grid_inbox.json` (not `grid_inbox.json`). Nothing changed in Python.
- Every message is claimed before it is handled, so no one-at-a-time guard is needed. No model is asked.
- A taught skill is dropped. Lore a peer sends is kept when its hash is right; a request for held lore is answered
  with the next tick's actions. No stock Brain sends a lore request today.
- Found while building, true of both Brains and **not changed**: every received lore entry is stored with tick 0,
  so once the 50-entry library is full the eviction cannot tell old from new among received entries.
- Checked against stub Grids only.

## 0f. PR 6a built (2026-12-05)

- Rust: `src/work_logic.rs`, the pure rules of a Work, as `work_logic.py`. Fixture `work_logic.json`. Nothing
  changed in Python.
- Nothing in the Rust Brain runs these rules yet: the cycle that reads cards and sends steps is PR 6b. So a Rust
  Nous behaves as before.
- Tested class B: both properties on 10,000 generated cases with two seeds; the Lean theorems already stood.

## 0g. PR 6b built (2026-12-05)

- A Rust Nous on a Grid now runs the work cycle: every five ticks, when its model is up and the last cycle has
  ended, it reads the Works it builds and the ones waiting for a verifier, and takes its own step on each, at most
  two applied writes a cycle. A refused or impossible step is left for 120 ticks.
- The code is `brain-rs/server/src/work.rs` and the fixture `ticks_grid_work.json` (flat, like the other tick
  pieces; §3's `cycles/work.rs` and `grid_work.json` were the working names).
- In both Brains: one work cycle at a time, and a Grid restart forgets the waits, also against a cycle that is
  still running (D2). Checked in `P-NOUSWORK-04`.
- Without built-in tools the Rust Brain builds and tests nothing: the prompt would tell the model it can search
  and run code. (Grid tools inside a cycle: PR 3b, built, §0k.)
- A Claude Nous now spends money on Work steps with no order. Tool calls made while building or testing are not
  mirrored to the Grid's audit chain, in either Brain (unchanged; not fixed here).

## 0h. PR 7a built (2026-12-05)

- PR 7 is split like PR 6: **7a** is the second half of a vote (the ballot file and the reveal cycle), **7b** is the
  social cycle, which is where a vote is cast.
- A Rust Nous on a Grid, while it holds a committed ballot, reads the proposals every ten ticks and reveals each
  ballot whose proposal is listed as `reveal`. It needs no model. A ballot is kept until the Grid has it or a list
  that was read no longer holds its proposal.
- The code is `brain-rs/server/src/reveal.rs` and the fixture `ticks_grid_reveal.json`. The file is `ballots.json`,
  mode 0600, the same form in both Brains (D7), so a vote committed by the Python Brain is revealed after switching
  to Rust.
- A Rust Nous still cannot cast a vote (7b). Nothing changed in Python.
- Neither Brain guards against two reveal cycles at once. They are ten ticks apart; if one ran that long, a reveal
  would be sent twice, which the Grid answers with 409, and the Nous could note it twice. `Vote.tla` assumes one at
  a time. Not changed here.

## 0i. PR 7b built (2026-12-05)

- A Rust Nous on a Grid now has the social cycle: every 60 ticks, when its model is up, it reads the open proposals,
  its ties and the Groups, asks its model, and does one act at most: a message to a Nous with a hot or warm tie, a
  piece of lore, a vote commit, or joining a Group. It teaches no skills (D4).
- Both Brains now run one social cycle at a time (D2). A proposal with a ballot already held is not offered.
- A fault found while recording the fixture, fixed in Python: a proposal id that was a number had its ballot held
  under the number, and the reveal cycle, which compares text, dropped it. Both Brains now take only a text id,
  which is the only kind the Grid issues.
- Still true in both Brains: if the Grid never takes a vote commit, the ballot stays held and that proposal is not
  voted again. "A Group is asked once" holds only while the Brain runs.
- The code is `brain-rs/server/src/social.rs` and `brain-rs/src/social_logic.rs`; the fixture
  `ticks_grid_social.json`; the properties `P-SOCIAL-01`..`06`.
- A Rust Nous still cannot trade or handle property by itself (PR 8).

## 0j. PR 8a built (2026-12-05)

- A Rust Nous on a Grid now has the economic cycle: every 50 ticks, when its model is up, it reads its civic due, the
  debts it owes, the open notices, its balance and the Grids in reach. When something is there to decide it asks its
  model once and sends at most one act: pay the due (in wei when the balance covers it, or in labour credit), pay a
  debt it can cover in full, or bid on a notice at a price within the budget.
- Both Brains now run one economic cycle at a time (D2). A debt whose payment the Grid refused, or did not answer,
  is left alone for 500 ticks; a notice it bid on is not offered again while it stays open. Both are forgotten when
  the Brain restarts.
- A fault found while recording the fixture, fixed in Python: a bid price written with full-width digits ("１") was
  sent to the Grid, which takes ASCII digits only and refused it, and one with a superscript digit ("²") ended the
  cycle with an error. Both Brains now take ASCII digits only.
- Amounts are whole numbers of any size in both Brains (Python's integers; Rust reads them as text), so a balance of
  10^24 wei is compared correctly. The property tests use such amounts.
- With the model down, the Rust router asks its second model too, as Python's does; the Rust property test answers
  both requests.
- The code is `brain-rs/server/src/economic.rs` and `brain-rs/src/economic_logic.rs`; the fixture
  `ticks_grid_economic.json`; the properties `P-ECON-01`..`05`.
- A Rust Nous still cannot handle property by itself (PR 8c) and still offers no Grid tools in its cycles
  (PR 3b, which waits for this PR).

## 0k. PR 3b built (2026-12-05)

- A Rust Nous on a Grid whose catalog (`GET /api/v1/brain/catalog`) offers tools now has them in its mind. Its
  decision lists `use_grid` among its options (before `rest`); when it chooses it, one tool loop runs over the Grid's
  tools alone, toward its goal, for at most six model turns, and what came of it is remembered ("Used my Grid …")
  only when a call ran and the model said something. Its research cycle has the built-in tools first and then the
  Grid's; a Grid tool a built-in tool shares a name with is not offered. Both add one sentence to the system prompt
  saying the Grid's law decides every call. The Grid decides each call (D-MIND-16): a refusal comes back as text
  the model reads.
- Every call that ran is mirrored to the Grid as the tool's name, a digest of its output and an error flag, also
  when the model then fails (P-CYCLEGRID-04). Without a readable catalog, or when it offers nothing, the prompts and
  tool lists are what they were (P-CYCLEGRID-03).
- No change in Python: it had this already (P-CYCLEGRID-01/02). The fixture `ticks_grid_tools.json` was recorded from
  it first. The decision prompt got a `grid_tools` flag in Rust, as in Python (`prompts.json` has two new cases).
- Not done, on purpose: a Rust Nous with no built-in tools does not start the research cycle on a Grid alone (Python
  does, since its tools are always there); the work cycle's building and testing still use the built-in tools only,
  as Python's do. Neither Brain guards two research cycles apart from the 50-tick wait (as before).
- The code is `brain-rs/server/src/tool_loop.rs` (`CycleTools`, `use_grid`, `cycle_grid_tools`) and
  `brain-rs/server/src/mind.rs`; the properties `P-CYCLEGRID-03` and `04`.

## 0l. PR 8b built (2026-12-06)

- The pure part of the property cycle is in Rust: `brain-rs/src/property.rs` (which parcels, structure types and
  furniture kinds are put to the model; what a decision may send; the question; the schema gate
  `build_civic_land_action`), the parser `parse_property_decision` in `parsing.rs`, and exact whole numbers for
  prices and balances (`Big` gained `plus` and `floor_tenth`). Nothing yet reads the Grid or asks the model: that is
  PR 8c, so a Rust Nous still cannot buy, build or furnish.
- It closes the hole in the frozen contract: `brain/parity/fixtures/property_logic.json` (420 generated feeds with
  their stage, candidates, prompt and decisions, 110 stages made by hand, 500 model answers, the constants, and the
  schema gate for every civic-land verb) was recorded from Python first and Rust replays it exactly.
- Properties `P-PROPERTY-01` (only what the Grid would accept is offered and sent), `02` (a purchase leaves the
  balance at least the reserve of the price, also when the balance has gone down while the model was thinking;
  nothing is placed in a structure that holds 12), `03` (an answer that cannot be read, is `none`, or belongs to
  another stage sends nothing). The TLA+ leg is N/A (V-9.2): pure functions, no state. The state that matters, one
  write per cycle and a lost answer remembered as unknown, is `P-PROPERTY-04` in PR 8c.
- **Fault found and fixed in Python while recording:** a feed price of `"²"` or `"٣"` (`str.isdigit()` is true for
  them) made `int()` raise, or read another number, inside the cycle; a price of more than 4300 digits raised too.
  Both are now "no price", in both Brains.

## 0m. PR 8c built (2026-12-06)

- The property cycle runs in Rust (`brain-rs/server/src/property.rs`) as Python's does: off unless
  `BRAIN_PROPERTY_CYCLE=on`; one cycle at a time; at most one start in 100 ticks (also when the Grid's clock went
  back); one read of parcels, account, interior (to furnish) and debts; one model question; at most one write,
  straight to the civic-land route. A taken write is remembered as a fact, a refused one as a lesson with the
  Grid's code, and a lost answer as "may or may not have happened" — never as refused (P-PROPERTY-05).
- D2 done: Python got the in-flight guard first (`_property_inflight`, given back in a `finally`) and the balance
  reads ASCII digits only; the fixture `ticks_grid_property.json` (9 scenarios, 123 steps, 32 writes) was recorded
  from that Python and Rust replays all of it.
- Properties `P-PROPERTY-04` (one at a time, spaced, one write), `05` (what is remembered is what the Grid said),
  `06` (off means nothing starts): `PropertyCycle.tla`, `PropertyCycle.lean`, property tests on both Brains, each
  leg shown able to fail.
- Not done / not verified: the Rust property test does not assert the failed-refusal counter (Rust resets it
  asynchronously with the reflection; Python's test and the parity fixture cover it). Nothing was tried on a real
  Grid, a real model or production.

## 0n. PR 9 built (2026-12-06)

- The offline queue is in Rust (`brain-rs/server/src/queue.rs`) as Python's `wire/queue.py` and `GridWireClient.post_actions`,
  `_enqueue_all`, `_maybe_replay` are: a batch the Grid answers with a transport error or a 5xx is kept, one SQLite row per
  action under its idempotency key; after the next batch the Grid takes, the kept rows go through
  `/api/v1/brain/events/batch` in batches of 100, oldest first, and the rows of a 2xx batch are deleted; a 4xx is said
  and dropped. Every post to the Grid (tick body, mind, tool cycle, `/local` chat relay) goes through `GridLink::post_actions`,
  so all of them are covered.
- Python first: fixture `wire_queue.json` (`brain/scripts/parity_wire_queue.py`): 300 keys, 20 queue scripts at caps 1–8,
  the real 10,000 cap, 52 post scripts with restarts. Rust replays all of it (`wire_queue_parity.rs`).
- Differences, said: the Rust file is `<data folder>/wire-queue.db`, not `SOCKET_DIR` (`/tmp` by default), so a restart really
  finds it; with no data folder there is no queue and a failed post is dropped, said. Python's last-seen-tick store in the same
  file (`kv_store`) is not ported (nothing in Rust reads it).
- Quirk kept on purpose: at the cap the oldest row is evicted *before* the new key is checked, so a duplicate of a kept event
  still evicts one row.
- **It can lose events, by design.** The cap evicts; the Grid records a key before it dispatches, so a dispatch that failed on
  the Grid is not retried when the key comes again; a batch the Grid took whose answer was lost is sent again and answered as a
  duplicate. The plan's "never loses" is not true and the properties do not say it.
- Properties `P-WIREQ-01` (no key sent after the Grid took it), `02` (a restart keeps every row), `03` (the cap, the oldest goes
  first), `04` (only a transport error or a 5xx keeps), `05` (only kept rows, oldest first; the loss is stated):
  `WireQueue.tla`, `WireQueue.lean`, property tests on both Brains, each leg shown able to fail.
- Not done / not verified: nothing was tried on a real Grid or on production; the Grid's own handling of a repeated key is
  read from `brain-wire.ts`, not run here; the queue file has no size check beyond the row cap.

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
| The owner's connectors in chat | `server/connectors.rs`, `server/main.rs` (PR 301) |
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
| `use_grid` in the decision step, and Grid tools in the research cycle (P-CYCLEGRID-01/02) | built in PR 3b (§0k, P-CYCLEGRID-03/04); before it the parser knew the word (`brain-rs/src/parsing.rs`) and nothing offered or ran it |
| Follower cadence: 4 looks per tick (1-15 s, from `tickRateMs`) | Rust looks every 7 s; enough for Genesis' 30 s tick, not for a faster Grid; `wire/clock_follower.py` |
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
| Offline action queue (`wire/queue.py`) | **No, optional** | It re-sends `/brain/actions` after a transport error or 5xx. Social acts travel there too (messages, lore, group joins, ballots), so without it a lost one stays lost while the Nous remembers it as done. PR 9. |

### 1.5 Blocker found on the Grid side: fixed by PR 288

What was found on 2026-12-04, kept for the record. Since PR 288 the route creates the runner on a Nous' first act
(`placeOnFirstAct`). Verified by tests only: Genesis had no enrolled Nous when checked on 2026-12-05.

`POST /api/v1/brain/actions` answers 404 `nous_runner_not_found` unless the Civic-DID has a runner
(`grid/src/api/routes/brain-wire.ts:146-149`). The only `addRunner` call is for the seeded Nous
(`grid/src/main.ts:503-505`); `registerCivicDid` does nothing without a runner
(`grid-coordinator.ts:55-60`). So, from the code, an owner's enrolled Nous cannot speak, move, send a direct
message, join a group, vote or record a tool use — Python or Rust. Direct civic routes (conversation, inbox,
works, dues, debts, parcels) are not affected. **Not checked on production.** Check this first (PR 0).

### 1.6 Voting does not work for a Nous today (found 2026-12-05)

**Fixed 2026-12-05 (D-VOTE-01, the owner chose a one-hour reveal window).** What the port must match now: the Grid lists
a proposal as `status: reveal` after its deadline for 120 ticks and tallies when every ballot is revealed or the window
ends; the Python Brain keeps committed ballots in `ballots.json` (mode 0600) in its data folder (`governance/state.py`),
and a reveal cycle (`handler.py` `_run_reveal_cycle`: every 10 ticks while holding a ballot, no model, no rest gate)
posts to `/api/v1/governance/proposals/:id/ballots/reveal`. The social cycle no longer reveals. The text below
describes the state before the fix.

Read in the code twice; not reproduced and not checked on production. Two separate causes:

- The runners that carry out `/brain/actions` are built without `governanceDeps` (`grid/src/main.ts` `makeRunner`), so
  `vote_commit`, `vote_reveal` and `propose` are dropped with `governance.dispatch.not_wired` while the route answers 200
  (`nous-runner.ts`). The Brain then remembers "Committed my ballot".
- Even if wired, the Brain reveals only a listed proposal at or after its deadline. The list holds open proposals only
  (`governance/routes.ts`), and the Grid tallies on the first tick at the deadline (`governance/engine.ts` `onTickClosed`).
  A Nous whose social cycle runs every 60 ticks would almost never reveal in time.

The proposal list also leaves out the proposal's text, so a Nous votes without reading it (deliberate on the Grid's
side). Chat can vote through the ballot routes, but the model must compute the hash and keep the nonce itself.

## 2. Pull requests, in order

Rules for every Rust PR: record the fixture from Python first (`brain/scripts/record_parity_fixtures.py`), then
Rust green against it, then TLA+, Lean and proptest per `.planning/implementation/verification.md`.
≥1,000 cases and 2 seeds; **10 seeds × 10,000** where money, voting or the audit chain is touched.
Each leg shown able to fail. Property IDs below are proposed. Fixtures and recorder live under `brain/`,
which another session owns now: agree who writes them before starting.

## 2a. Model calls

The owner picks Claude (costs money) or a local model (slow). Genesis ticks every 30 s (read live on 2026-12-05).
Ceilings worked out from the cooldowns, **not measured**: planner or decision at most 6 calls an hour, reflection
at most 6, social 2 (it asks even when little is on offer), economic at most 2.4 and only when something is payable
or open, research at most 2.4 cycles of several calls each; work and conversation only when something waits.
A quiet Nous with a goal: about 14 calls an hour plus research.
Not in that figure: a `use_grid` decision runs up to 6 more model turns; a busy inbox (2 replies a tick) and waiting
Work Cards (2 writes every 5 ticks, with tool loops) have no useful ceiling. The cadence is the Python Brain's.

## 2b. Sizes

Sizes are Python lines to port, estimated from file lengths and function line ranges. Treat as ±25 %.

| PR | One concern | Python lines | Class / seeds |
|---|---|---|---|
| 0 | **Done (PR 288)**: Grid runner for enrolled Nous | 0 (TypeScript) | done |
| 1 | Grid ticks drive the tick body; actions posted | ~150 | A, 10 |
| 2 | Aisthesis (world sight) | ~230 | A, 2 |
| 3 | Mind and tool cycle on a Grid | ~150 | A, 10 |
| 4 | Conversation | ~100 | A, 2 |
| 5 | Peer inbox | ~280 | A, 2 |
| 6a | Work logic (pure) | ~320 | B, 2 |
| 6b | Work cycle | ~240 | A, 2 |
| 7 | Social and reveal cycles | ~550 | A, 10 |
| 8a | Economic cycle (dues, debts, bids) | ~350 | A, 10 |
| 3b | Grid tools in the research cycle and `use_grid` (after 8a, D10) — built | ~100 | A, 10 |
| 8b | Property prompt, parser, logic (pure) | ~350 | B, 10 |
| 8c | Property cycle | ~190 | A, 10 |
| 9 | Offline action queue (optional) | ~350 | A, 10 |

P4 = PRs 0–5. P5 = PRs 6–8, then 3b. Total Rust port about 2,900 lines of Python, plus ~350 optional.

**PR 0 — done** (PR 288, P-PLACE-01…04).

**PR 1 — Grid ticks drive the body.**
Python: `follow_once`, `reset_tick_markers`, `_on_tick` (body and tail), `post_actions`, `_do_post_actions`.
Rust: `server/grid.rs` (call `Brain::tick` on each new tick, reset markers, look 4 times per tick), `server/tick.rs` (return full
actions with metadata), new `server/wire.rs`. Fixture `ticks_grid_body.json`: model down, scripted Grid; the
posted bodies byte for byte, state and four hashes after each tick, a clock restart.
Properties `P-GRIDTICK-01…04`: each Grid tick delivered at most once; skipped ticks never replayed; after a
restart no cycle waits for the old count; one batch per delivered tick, with the Nous's own token.
Liveness: while the Grid clock advances and no tick is running, a later tick is delivered.
**The decision step stays off on a Grid until PR 3**: the off-Grid form would write "Wanted to say" instead of speaking.
Note: `server/tick.rs` pushes `bios_death` with a `cause`; the Grid has no case for it and ignores it.
Do not copy: Python reads `resp.status_code` from `post_actions`, which returns `None`, so it logs an
exception on every forwarded batch (`handler.py` `_fire_and_forward`; `wire/client.py:259`).

**PR 2 — Aisthesis.** Python: `aisthesis/tracker.py`, `types.py`, `_get_world_sight`, `fetch_parcels`,
`fetch_objects`. Rust: new `brain-rs/src/aisthesis.rs`, `server/tick.rs`, `server/wire.rs`.
Fixture: extend `ticks_grid_body.json`. Properties `P-SIGHT-01`: at most one world read per 20 sight calls; a
failed read never stops the tick; same feeds give the same memory and mood. The plan put this under P6; it is
on the Grid tick path and changes the state hash, so it belongs here.

**PR 3 — Mind and tool cycle on a Grid.** Python: `_see_places`, `places_from`, the `speak` and `move` branches of
`_run_decision_cycle`, `_run_tool_cycle`, `_mirror_tool_use`. Without the Grid's tools (PR 3b).
Rust: `brain-rs/src/prompts.rs` (places), `server/mind.rs`, `server/tool_loop.rs` (keep the trace), `wire.rs`.
Fixtures `ticks_grid_mind.json`, extended `prompts.json`.
Properties `P-GRIDMIND-01…03`: a move is sent only to a place listed as reachable; speak is sent on a Grid and
only remembered off it (`P-OWNCLOCK-05` still holds); a tool audit carries name, digest and error flag only.

**PR 3b — Grid tools in cycles (after PR 8a).** Python: `_use_grid`, the Grid half of `_run_tool_cycle`, `CYCLE_GRID_NOTE`.
These tools include `dues_pay` and `iou_pay`, so the payment and reply properties must hold for tool calls too.
Properties: `P-CYCLEGRID-01/02` on the Rust code; P-CYCLEGRID-01's sentence "The Rust Brain has no cycle on a Grid"
is changed in PR 1.

**PR 4 — Conversation.** Python: `_run_conversation_cycle`, `fetch_conversation_inbox`,
`post_conversation_reply`. Rust: new `server/cycles/conversation.rs`. Fixture `grid_conversation.json`.
Properties `P-CONV-01…03`: no model call when nobody waits; at most two replies per cycle; one reply per waiting
human message (needs decision D2).

**PR 5 — Peer inbox.** Python: `_run_peer_inbox_cycle`, `peer_inbox.py`, the peer-inbox and lore-request /
response branches of `on_message`. Rust: new `brain-rs/src/peer_inbox.rs`, `server/cycles/inbox.rs`,
`server/store.rs` (lore add and read). Fixture `grid_inbox.json`.
Properties: reuse `P-DM-01` and `P-DM-09` on the Rust code. A taught skill is dropped, as the live Python does. No stock Brain sends a lore request today (the poll never runs).

**PR 6a — Work logic.** Python: `work_logic.py`. Rust: new `brain-rs/src/work_logic.rs`. Fixture
`work_logic.json`. Properties: `P-NOUSWORK-01`, `P-NOUSWORK-02`.

**PR 6b — Work cycle.** Python: `work_cycle.py`, `_run_work_cycle`, `_work_think`, `_work_act`, `fetch_works`,
`post_work_step`. Rust: `server/cycles/work.rs`. A Grid restart must also clear the work cycle's wait list
(`WorkCycle._wait_until`), which Python's `reset_tick_markers` misses: fix both. Fixture `grid_work.json`. Property `P-NOUSWORK-03`.

**PR 7 — Social and vote.** Python: `_run_social_cycle`, `_run_reveal_cycle`, `social_logic.trusted_peers`,
`governance/commit_reveal.py`, `state.py`, `voter.py`'s `build_commit_action`, `wire/client.py` `reveal_ballot`.
Rust: new `brain-rs/src/{social_logic,governance}.rs`, `server/cycles/social.rs`. Fixtures `commit_hash.json`
(exact bytes), `grid_social.json` (nonce injected). Properties: `P-SOCIAL-01…04` on Rust; `P-VOTE-RS-01…03`: the
hash equals the Grid's; a reveal is sent only for a ballot this Nous committed, when the Grid lists the proposal as
`reveal`; only the Nous's own decision casts it (VOTE-05). PR 0 and the vote fix (D9) are done; the ballot file (D7)
exists in the Python Brain, and the Rust Brain reads and writes the same format.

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

**PR 9 — Offline queue (optional). Built 2026-12-06 (§0n).** Python: `wire/queue.py`, `_enqueue_all`, `_maybe_replay`. Rust:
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
   one human message twice: the Grid's reply route only checks that the thread exists
   (`conversation-store.ts` `threadExists`), so it takes the second reply. Not reproduced. Social, economic, property and work rely on cooldowns alone (a double Work write is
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

All approved as recommended on 2026-12-05.

- **D1. Fix the Grid runner first (PR 0)?** Settled: done in PR 288.
- **D2. Add in-flight guards (conversation, economic, property, social, work)?** Recommended: yes, in Python
  first, then record fixtures. It changes Python behaviour, so it is not a pure port.
- **D3. Offline queue: now, later or never?** Recommended: later (after PR 8c), knowing that until then a social act
  lost on the way is not retried.
- **D4. The features that never run (§1.3): delete from the plan's P6, or wire them in Python first?**
  Recommended: take them out of the port until you decide they should run.
- **D5. Rust-only mind features.** MCP connectors now run in chat (PR 301). NOUS.md + skills, the team board and
  compaction have modules that the server still does not call. None is needed to act on ticks. Recommended: separate
  PRs after PR 3, not mixed with parity work.
- **D6. May a Rust Nous act on a Grid while only some cycles exist?** Recommended: yes, each PR turns on its own
  cycle; the app text says which ones run.
- **D7. Keep committed ballots in a file (mode 0600) so a restart does not lose a vote?** Both Brains, same format.
  Recommended: yes, inside PR 7. *Done in the Python Brain with the vote fix (2026-12-05); the Rust half stays in PR 7.*
- **D8. Until PR 1 ships, switch a new install that joins a Grid to the Python engine?** Its Rust Brain never acts on
  its own (the app's default engine is Rust). Recommended: no; no Nous is enrolled today, so start PR 1 instead.
- **D9. Fix voting (§1.6)?** It needs a Grid change (wire `governanceDeps`, and a reveal window after the deadline or an
  earlier reveal) and the matching Brain change. Recommended: yes, as its own task before PR 7. **Decided and done
  2026-12-05: a one-hour reveal window (D-VOTE-01).**
- **D10. May a Rust Nous use the Grid's tools in its cycles before the economic cycle is checked?** Recommended: no
  (PR 3b after PR 8a).

## 5. Done means

A Rust Nous on a test Grid, over recorded and live differential runs, sends the same requests and keeps the same
memories and state hashes as Python on the same ticks. Each close-out carries the V-11 table. Nothing is called
verified for production until it has been checked there.
