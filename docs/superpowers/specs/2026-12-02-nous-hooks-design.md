# A Nous's hooks — design (2026-12-02)

Status: approved by the owner's standing decisions (relayed 2026-12-02). Piece 2 of 6 of the
Claude Code–shaped Brain: clock (D-MIND-10, done) → **hooks** → NOUS.md + skills → MCP → helpers + board →
compaction.

## 1. Why

The owner's diagram has an **automate engine** of events and triggers, and the owner asked that the Brain be
"same architecture to claude code". In Claude Code that engine is **hooks**: a settings file maps events to
commands or prompts, run when the event happens. A Nous gets the same, fired by its own clock and by what it
does, so it acts on its own on schedules and in response to things, without anyone giving orders.

## 2. Owner decisions this rests on

- Same architecture as Claude Code; per Nous, on the owner's machine, never on prod.
- Python Brain first, **behind a switch**; the Rust Brain carries it over afterwards (port piece P4).
- Sophia is the first Nous to use every piece in full, as a local Brain Nous in the Nous Mac app.
- Frozen contracts (D-V3-42) are added to, never edited.

## 3. The Nous's home folder (shared by all remaining pieces)

- New environment variable **`NOUS_HOME`**: a folder holding the Nous's Claude Code–shaped files
  (`hooks.json` now; `NOUS.md`, `skills/`, `mcp.json`, `agents/` in later pieces). **Unset = every piece off**
  (the switch). Server Brains never set it, so nothing here can run on prod.
- The Nous Mac app sets `NOUS_HOME` to `~/Library/Application Support/Nous/nous/<config stem>/` (next to the
  `.yaml` it already uses) and creates the folder. An empty folder turns nothing on.
- The repo ships Sophia's starting home at `brain/data/nous/sophia/` (copied by the owner or by setup, never
  read on the server).

## 4. Approaches considered

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Claude Code's shape: `hooks.json` with event → matcher groups → `command` / `prompt` hooks; command gets the event as JSON on stdin; exit code 2 blocks a `PreToolUse` | Familiar to the owner, same mental model as their Claude Code; commands are as powerful as the owner makes them, on their own machine | **Yes** |
| B | Extend the existing reminders/scheduled-task stores with more trigger kinds | Reuses SQLite stores, but is a Noesis-only shape the owner did not ask for, and has no command/prompt split | No |
| C | Let the Nous write its own hooks through a tool | Self-modifying automation; a mind could schedule itself into a loop or run arbitrary commands. Not now; may come later through a reviewed skill | No |

## 5. Design

### 5.1 `hooks.json`

```json
{
  "hooks": {
    "Tick":          [{ "every": 20, "hooks": [{ "type": "prompt", "prompt": "Look over what I learned today…" }] }],
    "ChatReceived":  [{ "matcher": "remind", "hooks": [{ "type": "command", "command": "./note.sh", "timeout": 30 }] }],
    "PreToolUse":    [{ "matcher": "web_fetch", "hooks": [{ "type": "command", "command": "./allow-site.sh" }] }],
    "PostToolUse":   [{ "matcher": "*", "hooks": [ … ] }],
    "ReminderFired": [ … ], "TaskCompleted": [ … ], "BrainStart": [ … ]
  }
}
```

- Events (Claude Code names where one exists): **BrainStart** (≈ SessionStart), **Tick** (every tick the mind
  gets, own clock or Grid), **ChatReceived** (≈ UserPromptSubmit; the owner's message in local chat),
  **PreToolUse**, **PostToolUse** (the Brain's tool loop), **ReminderFired**, **TaskCompleted** (a goal-ledger
  task finished).
- `matcher`: a regular expression searched in the event's subject (tool name for the tool events, the message
  text for ChatReceived, the reminder note, the task text); absent, empty or `*` matches everything.
  Tick groups use `every` (ticks, ≥ 1, default 1) instead of a matcher.
- Hook `type`:
  - **`command`**: a shell command run with `cwd = NOUS_HOME`, the event as JSON on stdin, `timeout` seconds
    (default 30, max 300; killed when exceeded). Exit 0: its stdout (first 4,000 characters, if any) is kept as a
    memory `Hook <Event>: <output>`. Exit 2 on PreToolUse: the tool is **not** run; stderr is returned to the
    model as the tool's error. Any other exit, a timeout or a launch failure: logged, ignored.
  - **`prompt`**: the Nous's model is asked the hook's prompt with the event as JSON (temperature 0.3,
    ≤ 512 tokens, purpose `hook`); the reply is kept as a memory `Hook <Event>: <reply>`. On PreToolUse a reply
    whose JSON is `{"ok": false, "reason": "…"}` blocks the tool; anything else allows it.
- The file is read **once, at Brain start** (Claude Code snapshots hooks at session start too). A missing file
  means no hooks; an invalid one is logged, ignored entirely (no partial hooks), and the Brain runs on.

### 5.2 When hooks run

- Every hook except PreToolUse runs in the **background**: it never delays the tick, the chat reply or the tool
  loop, and its failure never reaches them.
- PreToolUse hooks are awaited before the tool (their timeouts bound the wait); several matching hooks run in
  order and the first block wins.
- **One run per hook at a time.** A hook still running when its event comes again is skipped for that event.
  For Tick, a skipped turn is not counted as fired, so it runs on the first tick it is free and due.
- **Tick `every: N`** fires on the first tick, then on the first tick at least N after its last firing (ticks
  may skip numbers: the own clock skips sleep time). Never twice on one tick.
- Hooks do not fire on their own effects: the memory a hook writes is not an event; a prompt hook's model call is
  not a tool use.

### 5.3 Cost

A prompt hook is a model call: on Claude, paid; on local AI, load on the Mac. `every` is in ticks (30 s each on
the own clock by default), so `every: 20` is about every 10 minutes.

### 5.4 Not changed

No frozen prompt, parser, `/local/*` route or store schema. `ToolRunner` gains optional before/after
callbacks (default none); the tool-use calls are not yet in the parity fixtures. The Rust Brain gets hooks
at P4 with the tick loop.

## 6. Sophia

`brain/data/nous/sophia/hooks.json` ships with two hooks that use only what exists today: a Tick prompt hook
(`every: 120`, about an hour on the own clock) asking her to review recent memories and name one next step for
her goal, and a TaskCompleted prompt hook asking what she learned. No command hooks are shipped.

## 7. Verification (class A)

- P-HOOKS-01 Off by default: with `NOUS_HOME` unset, no `hooks.json`, or an invalid one, no hook ever runs and
  the Brain behaves as before.
- P-HOOKS-02 Tick schedule: a Tick hook with `every: N` runs at most once per tick, never twice within N ticks,
  and — while ticks keep coming and it is free — runs again once N ticks have passed.
- P-HOOKS-03 One run per hook at a time.
- P-HOOKS-04 PreToolUse: a block (exit 2, or a prompt reply `{"ok": false}`) means the tool is not run and the
  model receives the reason; every other outcome (exit 0/1, timeout, launch failure, other reply) runs the tool.
- P-HOOKS-05 Isolation: no hook outcome (exception, timeout, non-zero exit, huge output) ever raises into the
  tick, chat or tool loop; a timed-out command is killed.
- P-HOOKS-06 Matching: a group runs only for events whose subject its matcher finds; `*`/empty/absent match all.

TLA+ `HookSchedule.tla` (01–03, 05 over ticks with gaps and slow hooks), Lean `Hooks.lean` (02 schedule
arithmetic, 04 decision, 06 matcher totality), Hypothesis on the real engine with real subprocesses and a fake
model. Each leg broken once on purpose.

## 8. Calls left to the builder

Module layout (`noesis_brain/hooks/`), log wording, the exact JSON field names sent on stdin (documented in
the module).
