# A Nous's Own Clock — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Brain started with `BRAIN_OWN_CLOCK=on` and no Grid ticks itself, plans and works its goals; never two clocks, never two mind steps at once.

**Architecture:** New module `noesis_brain/own_clock.py` (pure tick arithmetic + an asyncio loop, mirroring `wire/clock_follower.py`). `BrainHandler` gains a fixed tick source, an internal tick entry, a lifted planner/decision gate for the own clock, and a one-mind-step guard. `__main__` starts the loop; the Mac app sets the switch.

**Tech Stack:** Python 3 / asyncio / Hypothesis; TLA+ (TLC 1.7.4); Lean 4; Swift (Mac app).

**Spec:** `docs/superpowers/specs/2026-12-02-nous-own-clock-design.md`

## Global Constraints

- Switch `BRAIN_OWN_CLOCK=on` (case-insensitive, trimmed); never inferred from a missing `GRID_URL`.
- Pace `BRAIN_OWN_CLOCK_SECONDS`: default 30, accepted 5–3600 inclusive, else 30 + warning.
- Clock file `<BRAIN_DATA_DIR>/clock.json` = `{"tick": int, "at": float}`; atomic write; no file when `BRAIN_DATA_DIR` is unset (in-memory only).
- Look interval `period / 4` bounded to [1 s, 15 s].
- No change to anything under `brain/parity/fixtures/`, to prompts, parsers, `/local/*` routes or store schemas. `cd brain && .venv/bin/pytest test/test_parity_fixtures.py` and `cd brain-rs && cargo test` must stay green untouched.
- Off the Grid nothing calls the wire client; `speak` becomes memory `Wanted to say: "<text>"` (text stripped, ≤500 chars).
- Property IDs `P-OWNCLOCK-01…06` exactly as worded in spec §6; 2 seeds × ≥1,000 cases; each leg broken once on purpose and reverted.
- Do not touch `apps/nous-mac` files other than `BrainProcess.swift` and its test (other sessions' PRs).

## Review Focus

1. Mac asleep for hours, then wakes → exactly one tick, numbered by wall time, no burst (test in Task 1).
2. System clock set back a day → no tick until it catches up, numbers never repeat (Task 1).
3. `clock.json` corrupt / half-written / tick negative or a bool → starts above any readable tick, never crashes (Task 1).
4. Local model takes 15 min per reply at 30 s ticks → never two decision/planner steps in flight (Task 2).
5. Server Brain without `GRID_URL` and without the switch → behaves exactly as before (no clock, RPC ticks accepted) (Task 3).

---

### Task 1: Tick arithmetic, clock file, loop — `own_clock.py`

**Files:**
- Create: `brain/src/noesis_brain/own_clock.py`
- Test: `brain/test/test_own_clock_properties.py` (P-OWNCLOCK-02, -03 + Review Focus 1–3)

**Interfaces — Produces:**
- `DEFAULT_PERIOD = 30.0`, `MIN_PERIOD = 5.0`, `MAX_PERIOD = 3600.0`
- `parse_period(raw: str | None) -> float`
- `own_clock_enabled(raw: str | None) -> bool` — `raw.strip().lower() == "on"`
- `@dataclass(frozen=True) ClockState(tick: int, at: float)`
- `next_due(state: ClockState | None, now: float, period: float) -> int | None` — `None` → 1 when state is None; else `state.tick + floor((now - state.at)/period)` if that is `> state.tick`, otherwise `None` (covers `now < state.at`).
- `load_state(path: Path | None, now: float) -> ClockState | None` — missing file → None. Valid → the stored state. Invalid `at` but a usable `tick` (non-bool int ≥ 0) → `ClockState(tick, at=now)`. Nothing usable → log a warning and return `ClockState(0, at=now)`. Rule: never below a used number. (A corrupt file with no readable tick can only come from a crash mid-write, which the atomic write prevents.)
- `save_state(path: Path | None, state: ClockState) -> None` — temp file in same dir + `os.replace`; no-op on None.
- `look_wait(period: float) -> float`
- `async run_own_clock(deliver: Callable[[dict], Awaitable[Any]], path: Path | None, period: float, *, now: Callable[[], float] = time.time, sleep = asyncio.sleep) -> None` — loop: `due = next_due(...)`; if due: save `ClockState(due, now())` **before** calling `deliver({"tick": due, "epoch": 0})` (a failing tick is not retried, as in the follower); exceptions other than CancelledError are logged and the loop continues.

- [ ] Step 1: write tests: `test_ticks_strictly_increase` (generated sequences of `now` values with forward gaps 0–10⁶ s and backward jumps, restarts that reload from a temp file → delivered ticks strictly increasing, P-OWNCLOCK-02); `test_gap_delivers_one` (any gap ≥ period → exactly one delivery per look, P-OWNCLOCK-03); `test_corrupt_file_never_lowers` (generated file bytes incl. `{"tick": true}`, `{"tick": -3}`, truncated JSON → first delivered tick > any valid tick previously saved); `test_parse_period` (generated strings → value in [5, 3600] or 30). Header prints `PBT_SEED`, `PBT_CASES` as in `test_peer_inbox_properties.py`.
- [ ] Step 2: run `cd brain && .venv/bin/pytest test/test_own_clock_properties.py -q` → FAIL (module missing).
- [ ] Step 3: implement `own_clock.py`.
- [ ] Step 4: run again → PASS; run with a second `PBT_SEED` → PASS.
- [ ] Step 5: commit `feat(brain): own clock — tick arithmetic and loop (P-OWNCLOCK-02/03)`.

### Task 2: Handler — tick source, gate, speak, one mind step

**Files:**
- Modify: `brain/src/noesis_brain/rpc/handler.py` (`__init__` near `_last_tick_seen` ~L166; `on_tick` ~L2084; `_should_run_planner_cycle` ~L1353; `_should_run_decision_cycle` ~L1401; `_run_decision_cycle` speak branch ~L1480; planner/decision dispatch in `_on_tick`)
- Test: `brain/test/test_own_clock_handler_properties.py` (P-OWNCLOCK-01 handler half, -04, -05)

**Interfaces — Consumes:** nothing from Task 1. **Produces:**
- `BrainHandler.use_own_clock() -> bool` — sets `self._tick_source = "own"`; returns False (and leaves `"external"`) when `self._grid_wire_client is not None`. Default `_tick_source = "external"`.
- `BrainHandler.own_tick(params: dict) -> Awaitable[list[dict]]` — the own clock's entry; same in-flight guard as `on_tick`, then `_on_tick`.
- `on_tick` (RPC/follower/driver entry): when `_tick_source == "own"` returns `[]`, logs a warning once.
- Gate: planner/decision allowed when `self._grid_wire_client is not None or self._tick_source == "own"`.
- `self._mind_step_inflight: bool`; planner and decision dispatch skipped while True; set True on dispatch, reset in a `finally` inside both `_run_planner_cycle` and `_run_decision_cycle` (the cooldown marker is NOT set when skipped, so the step runs on the next eligible tick).
- Speak with no wire client → `memory.record_event(content=f'Wanted to say: "{text}"', source_did=self.did, tick=tick)`.

- [ ] Step 1: tests — `test_own_source_refuses_external` (after `use_own_clock()`, generated `on_tick` params → `[]`, `_on_tick` never entered; `own_tick` enters); `test_wire_client_wins` (`use_own_clock()` with a wire client → False, source stays external); `test_one_mind_step` (stateful: fake LLM whose replies resolve only when the test releases them; rules `tick`, `release_reply`; invariant: at most one planner/decision coroutine running, P-OWNCLOCK-04); `test_off_grid_never_posts` (own clock, fake LLM returning generated decisions incl. speak/move/work_task/rest/garbage; a wire spy asserts no call; speak leaves the `Wanted to say` memory, P-OWNCLOCK-05).
- [ ] Step 2: run → FAIL.
- [ ] Step 3: implement.
- [ ] Step 4: run (2 seeds) → PASS; then `cd brain && .venv/bin/pytest -q -x` full suite → PASS (one-mind-step guard must not break existing cycle tests; if one depends on overlapping steps, report it, don't weaken the guard).
- [ ] Step 5: commit `feat(brain): own tick source, off-Grid planner/decision, one mind step (P-OWNCLOCK-01/04/05)`.

### Task 3: Start-up wiring in `__main__`

**Files:**
- Modify: `brain/src/noesis_brain/__main__.py` (`start()` beside the follower ~L141; `stop()` ~L176; module docstring env list)
- Test: `brain/test/test_own_clock_startup.py` (P-OWNCLOCK-01 process half, -06, Review Focus 5)

**Interfaces — Consumes:** Task 1 `own_clock_enabled`, `parse_period`, `run_own_clock`; Task 2 `use_own_clock`, `own_tick`.
- In `start()`: if `own_clock_enabled(env)`: if `handler.use_own_clock()` → `self._own_clock_task = asyncio.create_task(run_own_clock(handler.own_tick, data_dir/"clock.json" or None, parse_period(env)))` + log `"[Brain:%s] own clock started (every %ss)"`; else log refusal ("joined a Grid: the Grid's clock runs"). Follower start condition unchanged (wire client required, so the two are exclusive). Cancel/await in `stop()`.

- [ ] Step 1: tests — no switch → no own-clock task, `on_tick` via RPC works (Review Focus 5); switch + no wire → task exists, RPC tick returns `[]`; switch + wire → no own-clock task; liveness `test_goal_eventually_decides` (fake clock `now`/`sleep`, a goal, fake LLM answering → a decision step starts within 21 ticks, P-OWNCLOCK-06).
- [ ] Step 2: FAIL → Step 3 implement → Step 4 PASS ×2 seeds.
- [ ] Step 5: commit `feat(brain): start the own clock when switched on and not joined (P-OWNCLOCK-01/06)`.

### Task 4: TLA+ and Lean legs, registry, break-each-leg

**Files:**
- Create: `verification/tla/OwnClock.tla`, `verification/tla/OwnClock.cfg`, `verification/lean/Verification/OwnClock.lean`
- Modify: `verification/lean/Verification.lean` (import), `verification/PROPERTIES.md` (rows P-OWNCLOCK-01…06 + bounds note)

- TLA+ model: variables `source ∈ {"none","own","external"}` fixed by a `Start` action from `{switch, wire}`; `wall` (0..W, may jump back), `stored`, `delivered` sequence, `restarts ≤ R`, `inflight ∈ 0..2`, `goal`. Invariants 01, 02, 03, 04, 05 (no `Post` action enabled when source = own); 06 as `WF`-fair liveness. Bounds: W = 6, R = 2, period 1.
- Lean: model `nextDue (tick at now period : Nat) : Option Nat` with theorems `own_clock_02_monotone`, `own_clock_03_one_per_gap`, `own_clock_04_guard` (guard step never makes inflight > 1), `own_clock_01_exclusive` over the start function.
- [ ] Step 1: write both; `./verification/run.sh` twice → clean; `node scripts/check-verification.mjs` → clean.
- [ ] Step 2: break each leg once (TLA+: let `Tick` deliver when `due = last`; Lean: change `>` to `≥`; Python: drop the `finally` reset or the `> state.tick` check) → each caught; revert; record what caught it.
- [ ] Step 3: commit `verify: P-OWNCLOCK-01…06 — TLA+, Lean, registry`.

### Task 5: Mac app switch

**Files:** Modify `apps/nous-mac/Sources/NousMac/BrainProcess.swift:41`; test in the existing BrainProcess env test if one exists (else add `apps/nous-mac/Tests/NousMacTests/BrainEnvTests.swift`).
- `if settings.joinGrid, let grid = settings.grid { env["GRID_URL"] = … } else { env["BRAIN_OWN_CLOCK"] = "on" }` — user's Extra-environment lines still override (keep the existing merge order).
- [ ] Test: joinGrid false → `BRAIN_OWN_CLOCK == "on"` and no `GRID_URL`; true with grid → `GRID_URL` set, no `BRAIN_OWN_CLOCK`. `swift test` twice; `./build.sh`. Commit `feat(nous-mac): a Nous off the Grid runs its own clock`.

### Task 6: Docs (same PR)

- `wiki/` Brain architecture page: "Its own clock" section (system truth from spec §4); `wiki/1-design/decisions.md`: next free D-number "A Nous's own clock (option A)"; `node scripts/check-wiki.mjs` clean.
- `brain/parity/README.md` "Not covered yet": own clock + `clock.json` belong to P4.
- `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md` P4: carry `BRAIN_OWN_CLOCK`, `clock.json`, the one-mind-step guard.
- `.planning/STATE.md` + `apps/nous-mac/README.md` Grid Access row: off → own clock.
- Commit `docs: a Nous's own clock`.

### Task 7: Ship and verify on June

- [ ] PR (spec + plan + code), local CI equivalent of `tests.yml` brain job, verification job, rig-invariants; merge.
- [ ] Confirm the Brain release workflow published a new `brain-v*` for the merge commit.
- [ ] Rebuild and install Nous.app; restart June off the Grid; watch the Brain log for `own clock started`; after ≥ 25 ticks, read `/local/memory/recent` and confirm rows with rising ticks (`Planned …`/`Worked on …`/`Chose to rest …`) and no Grid traffic. Leave the `sample:2026-12-02` rows untouched.
- [ ] Tell the port session (local_9ea9e0b5-…) about the P4 additions; note in the shared notes folder.
