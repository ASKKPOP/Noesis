# A whole local Nous in the Rust Brain — the next piece (P4L)

**Status:** approved by the operator 2026-12-02 ("Approve, start step 1": the tool cycle stays Python, as MCP connectors). Steps 1–3 built the same day (§2).
**Why now:** the owner chose "Rust first" and a hybrid design: the core mind in `brain-rs`, and
integrations, APIs and connectors in Python as MCP server processes, with no PyO3. The new
Claude-Code-shaped parts (clock → hooks → NOUS.md + skills → MCP → helpers + board → compaction;
report `docs/reports/noesis-nous-skills-mcp-2026-12-02.html`) are built in Rust. Sophia, a local
Nous in the Mac app, must be able to use all of them. So the Rust Brain must first run a **whole
local Nous**: its own clock, its tick, its decisions and its memory.

This piece carves the off-the-Grid part out of P4 of the port plan
(`docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md`) and moves it ahead of P2 and P3
(enrolment, Grid wire). A Rust Nous still cannot join a Grid after it; the app keeps refusing
that (P-BRAINENG-02).

## 1. What a local Nous does on a tick today (Python, PR 184's branch)

Traced in full; line numbers are those of `rpc/handler.py` on `feat/nous-own-clock`.

**The clock.** `own_clock.py` (165 lines):
- `BRAIN_OWN_CLOCK=on` turns it on. `BRAIN_OWN_CLOCK_SECONDS` sets the period: 5–3600, default 30.
- It delivers at most one tick per look and never replays missed ticks.
- `clock.json` in the data folder is written before each tick is delivered.
- A tick still running makes the next one skip (`_guarded_tick`). Ticks from outside are refused
  while the own clock runs.

**Every tick, no model:**
- the mood decays;
- one due scheduled task runs (`remember` / `reminder`);
- due reminders fire;
- goals evolve (stale after 500 ticks);
- drives (Ananke) and needs (Bios) step;
- the reflection counter advances;
- lore is retrieved for the top goal;
- praxis is observed.

**Cycles with the model** (each waits for the model to be up, `_mind_awake`; one mind step at a
time):

| Cycle | When | Writes |
|---|---|---|
| Planner | the top goal has no tasks left; ≥ 200 ticks apart | tasks in the goal ledger (`ledger_<did>.db`), a "Planned …" memory |
| Decision | every 20 ticks with a top goal | task progress, goal advance, memories. Off the Grid `speak` becomes a "Wanted to say" memory, `move` does nothing, `rest` becomes a note |
| Reflection | every 20 ticks, with at least 3 recent memories | a reflection memory (importance 8) |
| Synopsis | every 120 ticks, no model | a synopsis (`synopsis_<did>.db`) |
| Tool | curiosity ≥ 0.6, ≥ 50 ticks apart | a "Researched …" memory; the model gets `web_search` / `web_fetch` (real web requests through `aau/`) and `run_code` (Docker sandbox) |

**Skipped off the Grid, by explicit guards:** perception, the economic, property, conversation,
social, work and peer cycles, sleep and skill distillation (no runtimes off the Grid), and
forwarding actions to a Grid.

**Already in Rust and frozen in fixtures:**
- the planning and decision prompts, the system prompt, and their parsers;
- telos (including `evolve` and `advance`), the mood, drives, needs and subjective time;
- memory scoring and the state hash;
- the model clients and `record_event`.

That is about 3,000 of the ≈ 5,700 lines. **New: ≈ 2,400 lines**, covering the tick body and its
guards, the own clock, the goal ledger, writes to the task queue, reminders, synopsis, lore
retrieval, the reflection prompt and parser, `record_task_outcome` and praxis. The tool cycle
would add ≈ 1,560 lines (`tools/`, `aau/`, `sandbox/`).

## 2. The steps

Each step uses P1's method:
- the Python behaviour is recorded as fixtures first (new `brain/scripts/parity_*.py`; no frozen
  fixture changes);
- Rust reproduces it in `cargo test`;
- the live differential test runs both Brains side by side;
- Triple Verification applies (properties first, TLA+, Lean, property tests, each leg shown able
  to fail);
- each step is its own PR.

**Step 1: the clock and the quiet tick (no model).**
- The own clock, byte-compatible with `clock.json` (a Nous switching engines keeps its tick
  number), and the tick-in-flight guard.
- The no-model body in Python's order: mood decay, the due scheduled task, reminders, goal
  evolution, drives, needs, the reflection counter, synopsis, lore retrieval, praxis.
- The ledger and synopsis databases written by Rust as Python writes them (`sqlite.json` gains
  their schemas).
- Fixture `ticks_quiet.json`: a configuration and a data folder, then N ticks, giving the memories
  written, the rows of each database, the drive and need levels, and the four state hashes after
  every tick.
- Properties: clock monotonic and never replayed (P-OWNCLOCK's Python properties carried over);
  same state hash as Python after every tick; one tick at a time.

*Built 2026-12-02.* `brain-rs/src/{clock,synopsis,praxis,reminders}.rs` (pure) and
`brain-rs/server/src/{clock,tick}.rs`: the own clock (`BRAIN_OWN_CLOCK`, the same `clock.json`) and
the quiet tick in Python's order, with the task queue and synopsis written, lore searched (FTS5) and
deeds journaled. Fixtures `ticks_quiet.json` (4 Nous × 23 ticks) and `own_clock.json`; a development
program `noesis-brain-replay` lets the live differential test tick both Brains on generated Nous and
compare every tick (P-QUIETTICK-01…05). Found on the way: Python's `str.isalnum()` is not Rust's
`char::is_alphanumeric` (combining vowel signs), fixed with a Unicode 16 general-category table.
Not in step 1, as planned: the mind cycles (step 2), the notebook bridge (P7).

**Step 2: the mind (planner, decision, reflection).**
- `_mind_awake` and the one-step-at-a-time guard.
- The planner with the goal ledger, the decision cycle with off-the-Grid actions and
  `record_task_outcome`.
- Reflection: the prompt, `WIKI_UPDATE` split, and `add_reflection`.
- Fixture `ticks_mind.json`: as step 1, with a scripted model server (P1's stub). It records the
  exact requests the model is sent on each tick, and the memories, ledger and state hashes after.
- The live differential test runs both Brains on their own clocks against one scripted model, tick
  by tick (the clock injected so both see the same tick numbers).
- Properties: a task is marked done at most once; a goal advances only through its tasks; at most
  one model call per mind step; no Grid action ever leaves the Brain.

*Built 2026-12-02.* `brain-rs/server/src/mind.rs`: the rest gate (one probe, only when a step is
due), the planner with the goal ledger (`ledger_<did>.db`, `store.rs`), the decision with its
off-the-Grid outcomes and `record_task_outcome`, and reflection. The tick is now async: the body
runs, then the due steps start in the background, one planner-or-decision step and one reflection
at a time. As in Python, each step reads its memories and builds its prompt when it starts, before
anything else that tick writes. Fixture `ticks_mind.json` (5 Nous × 244 ticks, Ollama and Claude).
The live differential test (`brain/test/test_local_mind_properties.py`) runs both Brains on
generated Nous, model answers and tick runs (P-LOCALMIND-01…05). Not in step 2: the tool cycle
(§3). Measured since: a Python Nous on its own clock reaches the tool cycle's curiosity (0.6) at
about its 500th tick, so from there the two engines part until the Rust Brain asks MCP connectors.
That bears on decision 3.

**Step 3: the Mac app.**
- The engine switch stops calling the Rust Brain a preview for a Nous off the Grid. Whether Rust
  becomes the default is the operator's call (decision 3).
- The app's Live State and Memory panes already read the routes P1 serves; nothing else changes
  there.

*Built 2026-12-02.* The engine is labelled "Rust", no longer "Rust (preview)", and Settings says
what it does and does not do: it plans, decides and reflects on its own clock, has no tools yet
(they come as MCP connectors), and cannot join a Grid. Python stays the default: with the tool cycle
missing, a Rust Nous parts from a Python one from about its 500th tick (decision 3 is still the
operator's; my recommendation is to make Rust the default once the MCP client is wired into the
tick). Class C: wording only, no launch logic changed (P-BRAINENG-01…03 unchanged).

**Step 4 onward, with the design session** (it owns these modules; I wire them in):
- hooks firing on the tick (`brain-rs/src/hooks.rs`, `server/src/hooks.rs`), then NOUS.md +
  skills (`src/skills.rs`, `server/src/home.rs`), then the MCP client (`rmcp`), helpers + board
  and compaction, in the owner's order.
- The design session builds its pure modules now, in their own files; this piece calls them once
  the tick exists.

*Hooks built 2026-12-02 (step 4, first part).* `brain-rs/server/src/brain_hooks.rs`: the Brain starts
its hooks from `NOUS_HOME/hooks.json` and fires BrainStart, Tick, ReminderFired, TaskCompleted and
ChatReceived where the Python Brain fires them; a prompt hook asks the Nous's own model. Found: a
hook started at the head of the tick could, in Rust, write before the tick's synopsis read the
memories (in Python it could not run until the tick yielded), so the hooks a tick fires start once
its body is done. Fixture `hooks_wired.json`; P-HOOKWIRE-01…05. Next: the MCP tool cycle (with
PreToolUse/PostToolUse), NOUS.md + skills in the prompts, the board, compaction.

## 3. Where Python stays

- **The tool cycle** (`web_search`, `web_fetch`, `run_code`). Under the hybrid decision these are
  integrations. **Recommendation:** do not port `aau/` and `sandbox/` to Rust. Provide them as MCP
  servers (Python, started by the app's `uv`) once the MCP client lands. Until then a Rust Nous has
  no tool cycle: a documented difference, and the one cycle a local Python Nous runs that a Rust
  Nous does not.
- **Everything Grid-facing** (P2, P3 and the off-Grid-skipped cycles in P5–P6) keeps its place in
  the port plan, after this piece.

## 4. Size and risk

- Step 1: ≈ 1,000 Rust lines; low risk (deterministic, no model).
- Step 2: ≈ 1,400 Rust lines; medium risk. The ordering of the mind step, the ledger and the
  memory writes must match tick for tick, and that is what `ticks_mind.json` and the differential
  test pin.
- Step 3: small.

Not correctness-critical in the V-2 sense (no money, voting, DID issuance), so 2 seeds per
property-test run. 10 seeds where the ledger's done/attempt counts are checked, since those are
counted progress.

## 5. Decisions for the operator

1. **Approve this piece and its order** (clock and quiet tick → mind → app), ahead of Grid
   enrolment and the wire?
2. **The tool cycle:** leave web search, web fetch and run-code to MCP connectors in Python (my
   recommendation, per the hybrid decision), or port them into Rust now (≈ 1,560 lines)?
3. **After step 2, make Rust the default engine** for a Nous off the Grid, or keep Python the
   default until more of the new parts land?

*Decision 3, operator 2026-12-02:* "make Rust the default engine" — done after step 5c (P-BRAINENG-04): new settings and settings saved before the switch get Rust, a Nous that joins a Grid keeps Python, a chosen engine is kept.
