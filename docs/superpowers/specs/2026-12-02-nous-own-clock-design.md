# A Nous's own clock — design (2026-12-02)

Status: draft for the owner's approval. First piece of "the Nous Brain like the owner's diagram"
(goal/plan/schedule · own clock · automate engine · lead + 4 helpers on a shared board · memory/wiki ·
connective API). The other pieces get their own specs, after this one lands.

## 1. Why

"자기만의 시계가 필요" — a Nous needs a clock of its own. A Nous acts by itself; nobody orders it
(see the "Nous act with no orders" doctrine). Today a Brain thinks only when something outside it calls
`BrainHandler.on_tick`: the Grid over the Unix socket, the firehose tick driver, or the clock follower
(`wire/clock_follower.py`), which reads the Grid's clock and starts only when a Grid wire client exists.

The owner's local Nous June runs on the Mac with "This Nous joins the Grid" off. The app then sets no
`GRID_URL` (`BrainProcess.swift:41`), so June gets no tick at all: no reminder fires, no scheduled task
runs, no reflection, no sleep. She only answers Chat. Even with a tick she would not pursue her goals:
the planner and the decision step refuse to run without a Grid wire client (`handler.py:1356`, `:1404`).

## 2. Goals, non-goals, anti-goals

Goals (owner's choices in **bold**):

- G1. Off the Grid, a Nous has its own clock and acts on it: reminders, scheduled tasks, emotion decay,
  reflection, sleep, curiosity research — **and it plans and works its goals** (planner + decision step).
- G2. **Which clock runs is chosen once, when the Brain starts** (option A). Own clock when the Nous does
  not join a Grid; the Grid's clock when it does. Never two clocks in one Brain process.
- G3. The pace is one setting (seconds per tick), default 30 s, the Grid's own default (`ticker.ts`).
- G4. Works with whichever model the Nous Brain setup chose: **local AI (Ollama) or Claude**.

Non-goals (this piece):

- Ticking during a Grid outage while joined (that was option B, not chosen).
- The lead + 4 helpers, the shared board, the automate engine's new triggers, connectors, Chat reading
  memory/wiki. Separate specs.
- Porting the clock to the Rust Brain now. The Rust Brain has no tick loop yet; it gets this at port
  piece P4 (tick loop), carried as a requirement into that piece.

Anti-goals (failure even if it "works"):

- Two clocks delivering ticks to one mind (double work, double model spend, double Grid actions).
- A Nous off the Grid posting anything to a Grid, or pretending it did.
- Changing a prompt, parser, local route or store schema frozen for the Rust port (D-V3-42). If the
  design needs one, it stops and goes back to the owner.
- A Brain on the shared server (driven over the socket, no `GRID_URL`) starting its own clock by accident.

## 3. Approaches considered

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Pick the clock at Brain start: own clock iff the start says so and no Grid is configured | Simple, one clock per process by construction; a joined Nous still stalls if the Grid goes down (as today) | **Yes (owner)** |
| B | Own clock always present, ticks only after the Grid has been silent N s, yields on the next Grid tick | Keeps thinking through outages; two tick numberings collide at every switch, cooldowns and memory ages jump, harder to prove, a joined Nous decides blind | No |
| C | The Mac app calls a new `/local/tick` route | Ticks only while the app is open; adds a route to the frozen HTTP contract in both Brains | No |

## 4. Design

### 4.1 Who turns it on

- New environment switch `BRAIN_OWN_CLOCK=on`. **Explicit, never inferred** from a missing `GRID_URL`:
  the Brains on the shared server have no `GRID_URL` and are driven over the socket, so inferring would
  give them two clocks.
- The Mac app sets `BRAIN_OWN_CLOCK=on` when "This Nous joins the Grid" is off, and leaves it out when it
  is on (`BrainProcess.swift`, beside the `GRID_URL` line). The toggle already applies on the next Brain
  start, which is exactly option A's hand-over point.
- If `BRAIN_OWN_CLOCK=on` and a Grid wire client is also configured, the Brain logs a refusal and runs
  **no** own clock (the Grid wins). One clock, never two.
- Pace: `BRAIN_OWN_CLOCK_SECONDS`, default 30, accepted 5–3600; anything else falls back to 30 with a
  warning. Set through the app's existing "Extra environment" lines for now (builder may add a field).

### 4.2 One owner of the tick, for the life of the process

- At start the Brain fixes `tick_source ∈ {own, external}`. While it is `own`, the RPC `brain.onTick`
  (socket) is refused: `on_tick` returns `[]` and logs once. The own clock calls the handler through an
  internal entry, not through the RPC.
- The existing `_tick_in_flight` guard still holds: one `on_tick` at a time.

### 4.3 Tick numbers

- A tick is a count of periods on the wall clock, kept in a small file of the Brain's own,
  `<BRAIN_DATA_DIR>/clock.json`: `{"tick": <last delivered>, "at": <unix seconds when delivered>}`.
  It is a new file, not a table in the four databases frozen for the port, so no frozen schema changes.
  Written atomically (temp file + rename) after every delivered tick.
- Each look: `due = last.tick + floor((now - last.at) / period)`. If `due > last.tick`, deliver **one**
  tick numbered `due` (ticks missed while the Mac slept or the Brain was stopped are skipped, never
  replayed, same rule as the clock follower). If the wall clock went backwards (`now < last.at`), deliver
  nothing until it catches up: tick numbers never go down and never repeat.
- First start (no file): tick 1 at start. Unreadable file: log, start at `max(stored tick if any, 0) + 1`
  — never lower than any tick already used. (Builder: keep the rule "never below a used number".)
- The look interval is `period / 4` bounded to [1 s, 15 s], like the follower, so a tick is not lost to
  the time `on_tick` takes.

Why wall-clock based: reminders (`due_tick`), cooldowns and memory recency are all tick-based; a count
that survives restarts and sleep keeps them meaningful. Memory recency already clamps a negative age to
0 (`recency_score_by_tick`), so a later switch to the Grid's (smaller) numbers cannot produce a score
above 1; it only makes old local memories look fresh. Recorded as a known limitation, not fixed here.

### 4.4 What the mind does on its own clock

- Everything `_on_tick` already runs without a wire client keeps running: quarantine sweep, scheduled
  task, reminders, emotion decay, tool/research cycle (curiosity gate), synopsis, reflection, sleep.
- Planner and decision step: their gate becomes "a Grid wire client **or** the own clock". Cooldowns
  unchanged (planner ≥ 200 ticks and only when the goal's ledger is dry; decision ≥ 20 ticks and only
  with a goal). Economic, property, social, conversation, work and peer-inbox cycles stay Grid-only.
- The decision prompt is **not changed** (frozen). With no Grid, `places` is `None`, so "move" is never
  offered. Its outcomes off the Grid:
  - `work_task` — as today (memory + goal ledger, skill feedback).
  - `rest` — as today.
  - `speak` — nothing is posted; the Brain keeps it as a private memory: `Wanted to say: "<text>"`.
    (The memory wording is new Brain behaviour, not a frozen prompt. Builder: confirm it is not in
    a parity fixture; if it is, stop and ask.)
  - `move` — cannot be chosen (not offered); if a reply names it anyway it is ignored, as today.
- **One mind step at a time.** New guard: no planner or decision step starts while another planner or
  decision step is still running. A local model can take longer than 20 ticks to answer; today a second
  step would start alongside. The guard applies on and off the Grid (builder: this is a behaviour change
  for joined Brains too, a strictly safer one; call it out in the PR).

### 4.5 Cost and load (both model kinds)

At the default pace with a goal set: at most ~144 decision steps/day (every 20 ticks × 30 s = 10 min),
plus at most ~14 planner steps/day, plus reflection/research as today.

- Claude: each step is a paid call (~256 output tokens each). Slower pace = proportionally fewer calls.
- Local AI: no money, but each step loads the Mac; slow replies are why §4.4's one-step guard exists.
- No goal → no planner/decision call at all (existing gate).

### 4.6 What the owner sees

June's Memory pane gains rows like `Planned '<goal>': 3 tasks`, `Worked on '<task>': …`,
`Chose to rest: …`, with increasing tick numbers. The Brain log says which clock it runs and at what
pace. No UI change is required for this piece.

## 5. Rust port (D-V3-42)

- No frozen contract changes: prompts, parsers, local routes and store schemas stay as recorded;
  `clock.json` is new and outside them.
- The Rust Brain has no tick loop (P1 covers read routes, chat, model clients). Add to the port plan:
  P4 must carry `BRAIN_OWN_CLOCK`, `clock.json` and the one-step guard, with fixtures recorded from the
  Python clock. Until then, a Mac running the Rust engine (P1 step 3's switch) has no own clock; the
  port session is told so.

## 6. Verification (class A — `.planning/implementation/verification.md`)

Properties (registry IDs `P-OWNCLOCK-*`):

- 01 One clock: for the life of a Brain process exactly one tick source is active; with the own clock on,
  no external tick reaches the mind; with a Grid configured, the own clock never starts.
- 02 Monotone: delivered tick numbers strictly increase, across restarts and wall-clock jumps backwards.
- 03 No replay: after a gap, at most one tick is delivered for the whole gap.
- 04 One mind step: at most one planner/decision step is in flight at any time.
- 05 Off-Grid silence: on the own clock nothing is posted to a Grid (no wire call); `speak` becomes a
  memory.
- 06 Liveness: with the own clock running, a goal set, and the model answering, a decision step
  eventually starts (weak fairness on the clock and on step completion).

Legs: TLA+ `verification/tla/OwnClock.tla` (01–06, bounded ticks/restarts/clock jumps), Lean
`Verification/OwnClock.lean` (02–04 over the pure tick arithmetic and guard), Hypothesis tests on the
real code (`brain/test/test_own_clock_properties.py`: generated wall-clock sequences incl. sleeps,
restarts, backwards jumps; stateful test of clock + handler with a fake slow model), ≥1,000 cases per
property, 2 seeds (10 not required: not a money/civic path). Each leg broken once on purpose.

## 7. Done means

PR merged; Brain release published by the merge (automatic for `brain/`); Mac app rebuilt with the
`BRAIN_OWN_CLOCK` line and installed on the owner's Mac; June restarted off the Grid and observed acting
on her own (log + new memory rows with rising ticks, no Grid traffic); V-11 table in the PR.
Wiki: the Brain architecture page gains the own-clock section (system truth); `.planning` gets the
decision entry.

## 8. Calls made after the builder review (mine — owner may overturn)

- **Goals.** Planner/decision run only with a goal, and goals come only from the Nous's YAML. June has
  goals (`june.yaml` telos: "Learn how the Genesis Grid works", "Meet other Nous…", …). They are
  Grid-flavoured, so off the Grid she will plan and reason about them in thought only. No goal-editing
  feature in this piece.
- **Tick numbers across joining and leaving.** Not carried over. Scheduled tasks (`due_tick`) and ledger
  attempt ticks set under one clock may fire late or early under the other. Accepted limitation, the same
  class as a Grid restart resetting its tick to 0 today; recorded here and on the wiki page.
- **Actions `_on_tick` returns on the own clock** (sleep, drive crossings, Telos refinements, quarantine
  results): there is no Grid to receive them; they are logged at debug level and dropped. Their effects
  inside the Brain (memory, Telos, sleep) already happened before they were returned.
- **Start paths.** The own clock starts in the shared `BrainApp.start`, only when `BRAIN_OWN_CLOCK=on`, and
  only if the handler offers `use_own_clock` (the Hermes handler does not, so it gets none). Only the Mac
  app sets the switch.
- **One-step guard scope.** Planner and decision only. Reflection already has its own in-flight flag;
  research (50-tick cooldown) and synopsis (120) are left as they are.

## 9. Constraints carried to the later pieces

- **Connective API (owner, 2026-12-02):** "google, slack,.... any connective set Nous, not prod, it's for
  Nous, each Nous use theyself". Connectors (Google Drive, Slack, GitHub, image models, …) are set per
  Nous by that Nous's owner, on the owner's own machine. Each Nous uses its own accounts and keys, kept
  locally (the Mac's Keychain or the Brain's local store), never configured on the production server and
  never shared between Nous.

- **Same architecture as Claude Code (owner, 2026-12-02):** "It's must be same architecture to claude
  code". The later pieces mirror Claude Code's context, per Nous, on the owner's machine, never on prod:
  - `NOUS.md` memory files in a per-Nous folder (like `CLAUDE.md`);
  - `skills/<name>/SKILL.md` — only name + description in context, the body loaded when used;
  - `mcp.json` — MCP servers whose tools join the tool loop and whose instructions join the prompt;
    large tool sets stay deferred behind a tool search (this is how the Connective API is delivered);
  - `agents/<helper>.md` — custom agents: the 4 helpers, each with its own context and tool subset;
  - **hooks on events = the automate engine, driven by this own clock** (a tick is the event source
    the hooks run on when off the Grid);
  - compaction of long context.
  Overview: noesiis.com/reports "noesis-nous-skills-mcp-2026-12-02" (published by the architecture
  session). This piece (the clock) is the trigger source those hooks will hang off; nothing else here
  changes.

- **Architecture split: hybrid, Rust core + Python connectors (owner, 2026-12-02).** Owner: "Rust first",
  then "deep core engin use Rust, integration, API, any connective use Python, I think we can implement
  hybrid", and "there are many python software or open source, so we thinking connective to python".
  - **Rust core (`brain-rs`):** the mind loop — clock, decision cycle, prompts, memory/wiki, skills index,
    helpers + board, hooks dispatch, compaction — plus model calls and the consent gate + journal.
  - **Python layer:** integrations, APIs and connectors (Google, Slack, GitHub, image models, any Python open
    source), each as its own **MCP server process** (e.g. FastMCP), launched per Nous by the Nous Mac app's
    managed `uv` (`uvx <server>`, isolated environment) only when the owner adds that connector. Python is also
    reachable through the `run_code` sandbox, which skill scripts use.
  - **Boundary = MCP over a process** (stdio or local HTTP). Python is never embedded in the Brain (no PyO3).
  - The Brain runs with no Python at all (just fewer connections); a crashing connector cannot take the core
    down; every connector call passes the Rust consent gate and is journalled.
  - Consequence for the build order: the Claude Code–shaped pieces after the clock are built in the Rust
    Brain, coordinated with the port (which owns `brain-rs`). This own clock, already built in Python and off
    by default, is the Python reference the Rust tick loop ports (P4).

## 10. Left to the builder

Exact module name/location (suggest `noesis_brain/own_clock.py` beside `wire/clock_follower.py`), the
log wording, whether the app gets a pace field now, and the decision ID number.
