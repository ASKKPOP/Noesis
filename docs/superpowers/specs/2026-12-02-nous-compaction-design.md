# Compaction of long context — design (2026-12-02)

Piece 6 of 6 of the Claude Code–shaped Brain (clock → hooks → NOUS.md + skills → MCP → helpers + board →
**compaction**). D-MIND-15. Built in the Rust core (owner: "Rust first").

## 1. What Claude Code does, and the Nous's version

Claude Code keeps an "autocompact buffer": when a conversation nears the model's context window, the older part
is replaced by a summary written by the model, and the recent part is kept word for word. A Nous has the same
problem in every long conversation it holds with a model: a tool loop that searches and reads (MCP, web), a
helper working a subtask, a long chat with its owner.

## 2. Approaches

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Summarise the older turns with the Nous's own model when the estimate passes 80 % of the window; keep the most recent turns whole; if summarising fails, drop the oldest whole turns instead | Claude Code's behaviour; the summary costs one model call (paid on Claude, local load on local AI) | **Yes** |
| B | Only drop the oldest turns (no summary) | No model call, but the conversation forgets what it decided | Fallback only |
| C | Summarise into the memory stream and restart the conversation | Loses the thread within one task | No |

## 3. Design

- A conversation is a list of turns (user / assistant), each with its text and the tool-call ids it opens
  (`tool_use`) or answers (`tool_result`). Size is estimated as characters ÷ 4 (the Mac app's rule).
- **When:** only when the estimate exceeds 80 % of the model's window (`window` given by the caller per model).
- **What is kept:** the system prompt is never touched. The newest turns are kept whole, as many as fit in 40 % of
  the window, at least the last 2. A cut never falls between a `tool_use` and the `tool_result` that answers it:
  the cut moves to the nearest point that splits no pair — later first (keeping fewer turns, still at least 2),
  else earlier.
- **What replaces the rest:** one user turn, `[Summary of the earlier conversation]\n<summary>`, the summary
  written by the model from the older turns (prompt fixed in `compact.rs`, ≤ 2,000 tokens asked).
- **If the summary fails** (error, timeout, empty): the older turns are dropped and replaced by
  `[Earlier conversation dropped: N turns]`. The older turns are always removed; a conversation never fails
  because of compaction.
- Compaction is never applied twice in one step; a summary turn from an earlier compaction is an ordinary
  older turn the next time.

## 4. Verification (class A over a growing conversation)

- P-COMPACT-01 Nothing changes while the estimate is at or under 80 % of the window.
- P-COMPACT-02 After compaction the kept turns are the newest ones, unchanged, in order; at least 2; they take at
  most 40 % of the window unless the last 2 turns, or a tool call they answer, need more; the summary is cut at
  8,000 characters.
- P-COMPACT-03 No `tool_use` is ever separated from its `tool_result`, now or later: a cut falls only where every
  call opened before it is already answered before it (found by the TLA+ model: a call still open when the older
  turns were summarised would have left its later answer pointing at nothing).
- P-COMPACT-04 If summarising fails, the result is the same cut with the drop marker: compaction never fails.

TLA+ `Compact.tla` (a conversation that grows and is compacted again and again), Lean `Compact.lean` (the cut
point), proptest on the real code with generated conversations and a model that answers, fails or times out.
Each leg broken once.
