# A Nous's Hooks — Implementation Plan (as built)

**Goal:** `NOUS_HOME/hooks.json` runs command/prompt hooks on the Brain's events, Claude Code's shape.
**Spec:** `docs/superpowers/specs/2026-12-02-nous-hooks-design.md` · **Class A** (TLA+, Lean, Hypothesis).

1. `hooks/config.py` — `parse_hooks`, `load_hooks` (valid or nothing), `matches`. → P-HOOKS-01, 06.
2. `hooks/engine.py` — `HookEngine.on_tick/fire/pre_tool/post_tool/close/drain`, `run_command` (process group
   killed on timeout and on cancel, even mid-start). → P-HOOKS-02…05.
3. `tools/runner.py` — optional `pre_tool`/`post_tool`; handler passes them when hooks exist.
4. Handler events: Tick (`_on_tick`), ChatReceived (`local_chat`), ReminderFired, TaskCompleted;
   `BrainApp._start_hooks` (BrainStart) and `stop` → `close`.
5. Mac app: `BrainEnv.home(configPath:)` → `NOUS_HOME`, folder created.
6. Sophia's home: `brain/data/nous/sophia/hooks.json`.
7. Verification: `HookSchedule.tla`, `Hooks.lean`, `test_hooks_properties.py`, `test_hooks_startup.py`; each
   leg broken once. Docs: D-MIND-11, wiki architecture, parity README, port plan P4, STATE, app README.
