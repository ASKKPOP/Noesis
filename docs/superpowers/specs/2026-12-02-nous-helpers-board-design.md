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
- **Board tools** for a tool loop: `board_read`, `board_post(area, text)`, `subtask_add(text)`,
  `subtask_take(id)`, `subtask_finish(id, result)`, `land(id, passed, checks)`, `assign(helper, what)` — each
  answered by the board for the member calling it.
- Not in this piece: the loop that runs the lead and helpers (P4: each helper is a tool loop with its own system
  prompt = NOUS layer + its agent body + the board view, and its tool subset).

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
