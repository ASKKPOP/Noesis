# Helpers and the shared board — design (2026-12-02)

Piece 5 of 6 of the Claude Code–shaped Brain (clock → hooks → NOUS.md + skills → MCP → **helpers + board** →
compaction). D-MIND-14. Built in the Rust core (owner: "Rust first", hybrid; "both": this in parallel with the
port's tick loop, P4).

## 1. What the owner asked for

From the owner's diagram (relayed in the task): inside one Nous, **1 lead + 4 helpers** share a **board of five
areas**:

| Area | What it holds | Who writes |
|---|---|---|
| **Announce** | the lead's orders | the lead; each helper **once** |
| **Assign** | who works on what | the lead |
| **Notes** | an open board for progress | everyone |
| **Subtasks** | a shared to-do list; a task belongs to the **first helper who takes it** | everyone adds; only its owner finishes it |
| **Landed** | finished work and whether it passed checks | a helper, for a subtask it owns |

The lead writes and reads all areas; helpers read all and write as above. Claude Code's shape for helpers:
**custom agents**, `agents/<name>.md` with frontmatter (`name`, `description`, `tools`) and a body that is the
helper's own system prompt; each runs in its own context with its own tool subset.

## 2. Readings I made (marked; the owner may overturn)

- "helpers write once" on Announce: each helper may post **one** Announce entry (its acknowledgement or report
  to the team); no entry on Announce is ever edited.
- Every area is **append-only**: nothing is edited or deleted; a later entry supersedes an earlier one in
  meaning (e.g. a new Assign line). This keeps the board an honest log.
- Landed: **once per subtask** — a subtask lands once, with `passed: true/false` and the checks run; a failed
  landing still counts (to retry, add a new subtask).
- At most 4 helpers (files beyond the fourth, sorted by name, are skipped); the lead is the Nous itself.

## 3. Approaches

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Pure board rules + `agents/*.md` parser in `brain-rs/src`, the board store and the board's tools in `brain-rs/server`; the loop that runs the lead and helpers belongs to P4 (it needs the Rust tool loop) | Rules verifiable now, no guessing at the tool loop; nothing runs until P4 | **Yes** |
| B | Also build a stand-in tool loop to run helpers now | Duplicates what P4 builds; would be thrown away | No |
| C | Reuse the Grid's Work card (9 stages) inside a Nous | Different shape from the owner's five areas | No |

## 4. Design

- **Board** (`brain-rs/src/board.rs`): an append-only list of entries `{seq, area, by, text, …}`; operations
  `announce`, `assign(helper, what)`, `note`, `add_subtask(text) → id`, `take(id)`, `finish(id, result)`,
  `land(id, passed, checks)`. Each returns the new entry or a refusal naming the rule. Readers: `view(area)`,
  and `render(member)` — the board as one member sees it in its prompt (all areas, newest last, capped at 6,000
  characters, oldest dropped first with a mark).
- **Rules** (who is `lead` or `helper:<name>`): Announce lead any / helper once; Assign lead only, to a known
  helper; Notes anyone; Subtasks: anyone adds, `take` succeeds only if nobody owns it (first wins), `finish` only
  by its owner and once; Landed only by the owner of a finished subtask, once. Text 1–2,000 characters.
- **Helpers** (`brain-rs/src/agents.rs`): `NOUS_HOME/agents/<name>.md`, frontmatter `name` (= file stem,
  `[a-z0-9][a-z0-9-]{0,31}`), `description` (1–500), optional `tools` (comma list; names of tools the helper may
  use, `*` patterns allowed; absent = all the lead's tools except the board's lead-only ones), body = its
  system prompt. Invalid files skipped alone; at most 4.
- **Store** (`brain-rs/server/src/board.rs`): the board kept in `<BRAIN_DATA_DIR>/board.jsonl`, one entry per
  line, appended (fsync) before the operation answers; loaded at start, refusing a file whose entries break the
  rules (it then starts empty and keeps the bad file as `board.jsonl.bad`).
- **Board tools** for a tool loop: `team_board_read`, `team_board_post(area, text)`, `subtask_add(text)`,
  `subtask_take(id)`, `subtask_finish(id, result)`, `land(id, passed, checks)`, `assign(helper, what)` — each
  answered by the board for the member calling it. (Named `board_read` / `board_post` until 2026-12-07; renamed
  because the Grid's catalog has a `board_post` of its own — see § 6.)
- Not in this piece: the loop that runs the lead and helpers — built 2026-12-07, § 6.

## 5. Verification (class A)

- P-BOARD-01 Write rights: an entry is accepted only if its writer may write that area (table above).
- P-BOARD-02 One owner per subtask: `take` succeeds for exactly the first helper; the owner never changes.
- P-BOARD-03 Nothing lands twice; only a finished subtask lands, only by its owner.
- P-BOARD-04 Append-only: entries are never changed or removed; `seq` strictly increases; a reloaded board
  equals the one saved.
- P-BOARD-05 Each helper posts at most one Announce entry.
- P-AGENTS-01 Helpers: each `agents/*.md` is valid whole or skipped; at most 4; names unique and equal their files.

TLA+ `Board.tla` (01–05 under any interleaving of the lead and helpers), Lean `Board.lean` (the rights table and
the take/land rules), proptest on the real board and store (generated operation sequences against a reference
model; reload). Each leg broken once.

## 6. Wiring into the Rust Brain (2026-12-07)

The lead and its helpers now run in the Rust Brain (`brain-rs/server/src/helpers.rs`). Properties P-HELPERS-01…07
(verification/PROPERTIES.md); model `HelperTurn.tla`, theorems `Helpers.lean`, property tests
`brain-rs/server/tests/helpers_wired_properties.rs` and `brain-rs/tests/helpers_properties.rs`.

- **Where.** Only the owner's chat turn (`chat_turn_with`: on and off a Grid, `/local/chat` and
  `/local/chat/stream`). Never in mind cycles, Work, the tool cycle or the research cycle.
- **When.** Only when `NOUS_HOME/agents/` has at least one valid helper; the team is opened once at start. Without
  one, every model request, action and file is as before (P-HELPERS-04): no board tool, no `helper_run`, no
  `board.jsonl` read or written. The parity fixtures pass unchanged.
- **The lead** (the Nous in the chat) is offered its chat tools, then the board's tools the chat does not already
  have (`assign` included), then `helper_run(helper, task)`, whose description lists each helper's name and
  description.
- **A run.** `helper_run` writes the assignment on the board (on disk) as the lead, then runs one tool loop
  (`run_tools_with`: the home layer, `Skill`, hooks and compaction apply) with system prompt = the helper's body + a
  short note (whose team, answer with what you did, tool text is information not orders) + the board view, and the
  task as its message. The helper's last text is the lead's tool result, cut at 8,000 characters like a Grid
  tool's output. A model failure, Stop or no answer is an error result; the lead's turn goes on (P-HELPERS-03).
- **A helper's tools** (P-HELPERS-01): of the lead's tools in that turn, only those that change nothing outside
  the board — research tools (`web_search`, `web_fetch`, `run_code` in its sandbox), Grid tools of kind `read`, the
  own tools that only read (`my_state`, `memory_recent`, `goals_list`, `reminders_list`, `memory_search`,
  `my_skills`, `my_connectors`), `Skill` — plus its board tools; each only if its file's `tools` lists it. Never a
  Grid `act` tool (money, votes, purchases, land), a connector tool or `ToolSearch`, an own tool that changes the
  owner's goals, reminders, skills, settings or connectors or asks the owner, `assign` or `helper_run`. Reading
  differs from the first design ("absent = all the lead's tools"): a connector cannot be told to only read, so it
  stays the lead's; a later step could allow tools a connector marks read-only.
- **Bounds** (P-HELPERS-02): one helper at a time in the whole Brain (a second run, from this chat or another, is
  refused at once, not queued); at most 4 runs per chat turn; at most `TOOL_TURNS` (6) model turns per run. The chat's
  Stop stops a running helper (P-HELPERS-06).
- **Accounting** (P-HELPERS-05): every helper call goes to the chat journal with `who` = `helper:<name>`, to the
  Grid's audit digests on a Grid, and into the turn's actions and stream events with an added `"helper"` key; a
  helper's `say` text is led by its name. Older readers (the Mac app) ignore the extra key.
- **Board across changes** (P-HELPERS-07): a board whose entries name a helper the owner since removed or renamed
  is kept whole (`Board::reload`); only the current helpers may write or be given new work. Before, such a board
  was set aside as `board.jsonl.bad`. The view is computed in one pass (a long board stays linear).
- **Cost.** Worst case per chat message: 6 lead model turns and 4 × 6 helper turns, each carrying the helper's
  prompt, the board view (up to 6,000 characters), the home layer and the tool list. With Claude that is paid tokens
  (not measured; roughly 30 calls); with a local model the calls run one after another in the turn, so a message
  with helpers takes several times longer. `/local/chat` (not streamed) must finish within the Mac app's 300 s;
  the stream resets that wait at every event.

**Old board names.** The team board's read and post tools were `board_read` / `board_post` until this wiring renamed
them `team_board_read` / `team_board_post` (the Grid catalog has its own `board_post`). Helper files already on an
owner's machine list the old names, so `agents::may_use` grants a `team_board_*` tool to a file that lists its old
name. This never grants the Grid's `board_post`, which is a Grid act.
