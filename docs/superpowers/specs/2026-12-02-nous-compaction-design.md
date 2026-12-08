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

## 5. Wiring into the running Brain (2026-12-07)

- **The window.** `NOUS_CONTEXT_TOKENS` (default 32,768; `0` = off; a whole number from 1,024 to 1,048,576;
  anything else is the default and one line saying so, never a failed start). `Router::set_context` puts it on
  every tier: an Ollama model is sent it as `options.num_ctx` on every chat request (plain, with tools, the
  summary call); a Claude model is sent nothing new and compacts to 200,000. Off, no request changes and nothing
  is compacted. Without `num_ctx` Ollama picks a window from the graphics memory (32,768 on the operator's Mac,
  4,096 on a small one) and silently cuts longer prompts.
- **Why 32,768.** The Grid's catalog alone is 144 tools, about 12,900 estimated tokens (measured 2026-12-07),
  before the system prompt, the Nous's own tools and the 2,048-token reply. A smaller default would cut every Grid
  tool chat. A larger catalog eats the room left for history; measure again when it grows.
- **The budget.** `compact()` sees only the turns, so it is given the window less the estimated size of what it
  does not see: the system prompt as sent (home layer included), the tool specs, the pinned task (or the prompt
  around a chat history) and the reply's `max_tokens` (`compact::budget`, never below 0).
- **The tool loop** (`run_tools_with`, every loop: chat turn, research cycle, Work, `use_grid`) compacts its
  messages before each model turn. The first message, the task, is pinned: it stays first and whole, the
  summary goes right after it. A deviation from §3 ("one summary turn, then the kept turns"): with a small local
  model the task's own words (the chat's instructions, the human's message) are worth more than a summary of them.
  Kept messages are the same values, untouched. Ollama numbers the calls of each reply `call_1`, `call_2` … again,
  so `turns_of` makes each id unique by its occurrence before the cut is chosen; read on bare ids, the cut could
  keep a result whose call was summarised (found by the TLA+ model `CompactLoop.tla`).
- **Chat** (plain, with tools, and the no-tools fallback, which reuses the tool chat's compacted history)
  compacts the history the app sends before the prompt is built. The older part becomes one line with no speaker
  (`Role::Earlier`): the summary is the Nous's, not the human's. A reply to another person on the Grid carries no
  history and is not compacted.
- **The summary call** is the Nous's own model (`compact::summarise`, the router's primary tier), temperature 0.3,
  `max_tokens` 3,072 — half the window when that is smaller — and a request that fits the rest of the window (the
  oldest text of the older turns is left out behind `[…]`, the instruction kept). Timeout 120 s; a failure, a
  blank reply or a timeout drops the older turns behind the marker.
- **Helpers** (D-MIND-14, wired 2026-12-07): a helper's work is one `run_tools_with` loop, so it is compacted
  like any other. The estimate stays characters ÷ 4: text in Korean or code can be more tokens than that, and a single
  tool result larger than the window is kept whole (the newest two messages always are).

Properties P-COMPACT-05…10; TLA+ `CompactLoop.tla`, Lean `CompactWired.lean`, property tests
`brain-rs/tests/compact_wired_properties.rs` and `brain-rs/server/tests/compact_wired_properties.rs`.
