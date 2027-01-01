# Brain parity fixtures

Step R0 of the Rust Brain port (D-V3-42): the contract freeze.

`fixtures/*.json` record what the Python Brain's deterministic faculties compute. They
are language-neutral. A Rust module is correct when it reproduces every case exactly.

| File | Contract it freezes |
|------|---------------------|
| `bios.json` | need constants, hysteresis bucketing, three 8,000-tick need trajectories (values, levels, every crossing, starvation) |
| `ananke.json` | drive constants, bucketing, three 8,000-tick drive trajectories; pins that the update is seed-independent |
| `chronos.json` | subjective-time multiplier table, tick-based recency and its scaled score |
| `hashing.json` | active-Telos hash; canonical-JSON SHA-256 (sorted keys, no whitespace, raw UTF-8) |
| `thymos.json` | emotion feel / decay / trigger matching at low, medium and high intensity |
| `psyche.json` | personality levels, their numbers and prompt descriptions, values line |
| `state_hash.json` | the four component hashes (psyche, thymos, telos, memory stream) for four Nous states |
| `retrieval.json` | memory importance / relevance / full score (216 cases) and the handler's top-k ranking |
| `prompts.json` | the planning, decision, skill-distill, social and economic prompts, character for character (20 calls) |
| `telos.json` | goal handling: configured priorities, progress and completion, time-based evolution, top-priority order, the goals block, the Telos hash after each step |
| `system_prompt.json` | the full system prompt for twelve Nous states, covering every section |
| `spawn.json` | a Nous built from its YAML configuration: the three shipped configurations and four edge cases |
| `body.json` | the per-tick needs + drives runtime in the handler's order, 8,000 ticks, with and without needs lifting drives |
| `parsing.json` | tolerant parsing of model replies: 39 raw replies × the five parsers (decision, social, task list, skill, economic) |
| `local_http.json` | the Mac app's read routes (`/local/state`, `/local/memory/recent`, `/local/wiki/pages`) for seven Nous and data folders: every request's status, Content-Type, `Allow` and exact body text, and each data folder as the raw rows the Python stores wrote (port piece P1) |
| `sqlite.json` | the schema (`sqlite_master` text) and journal mode of the four databases the read routes open, as the Python Brain creates them; how a stored timestamp reads back (`fromisoformat(t).isoformat()`) |
| `hooks.json` | a Nous's hooks (D-MIND-11): 600 `hooks.json` texts → valid or not and what they hold, 224 matcher × subject results, 300 Tick schedules with gaps and busy hooks, PreToolUse decisions for command outcomes and prompt replies, the JSON a command reads on stdin, the memory a hook leaves |
| `pyyaml.json` | how the Brain's configuration reader (PyYAML `safe_load`, YAML 1.1) resolves 106 plain scalars and five documents (quoting, repeated keys, anchors, non-text keys) |
| `llm_wire.json` | the model clients on the wire (port piece P1 step 2): for 45 Ollama, 60 Claude and 6 router cases, what is sent to the model server (method, path, `content-type` / `accept` / `x-api-key` / `anthropic-version`, the exact body bytes) and how each scripted reply or failure is read — a text, the `LLMError` message, or the exception that escapes. Claude cases include the SDK's retries and `x-should-retry`, the `temperature` refusal, error bodies as `repr()`, and 39 shapes of a 2xx body the SDK does not validate |
| `ticks_quiet.json` | a local Nous's tick with the model unreachable (port piece P4L step 1), for four Nous and data folders over 23 ticks with gaps: after every tick the `/local/state` answer, the four state hashes, the drive and need values, the pending reminders and every row of the memory, task-queue, synopsis and lore tables |
| `own_clock.json` | the own clock (`own_clock.py`, D-MIND-10): the switch, `BRAIN_OWN_CLOCK_SECONDS`, when a tick is due, how `clock.json` is read (21 files, damaged ones included) and written, the wait between looks, and four whole runs with an injected wall clock |
| `ticks_mind.json` | a local Nous's mind on its own clock (port piece P4L step 2) with a scripted model server, for five Nous (Ollama and Claude, with and without a data folder, the model down then up) over 244 ticks: after every tick (its background steps finished) every request the model server was sent, byte for byte, the `/local/state` answer, the four state hashes, and the rows of the memories table and the goal ledger. Covers the rest gate, the planner refilling a dry ledger (and its 200-tick cooldown), every decision (work a task, finish it, fail it at the third attempt, speak, rest, move, an unreadable reply) and reflections (with and without `WIKI_UPDATE:`, empty, failed on both models). A memory's wall-clock time is written `<now>`; in the reflection prompt, `[<now>]` to the minute |
| `llm_tools.json` | tool use on the wire (port piece P4L step 5a): `generate_with_tools` of the Ollama client (14 cases: zero, one and several tool calls, arguments as objects, JSON text and garbage, the loop's second turn with `tool_use` / `tool_result` blocks, odd message shapes, errors), the Claude client (6: text and `tool_use` blocks, a retry after 529, a 400) and the router (5): what is sent, byte for byte, and how each reply or failure reads |
| `hooks_wired.json` | a Nous's hooks wired into the Brain (port piece P4L step 4): four Nous with a home folder's `hooks.json` (command hooks that print their event or fail, prompt hooks asking a scripted model, an invalid file), reminders and a decision that finishes a task, over 32 steps: after the hooks start and after every tick or chat, every request the model was sent, `/local/state`, the four state hashes and the memory rows |
| `ticks_tools.json` | the tool cycle on a Nous's own clock (port piece P4L step 5b): five Nous ticked 1–560 (curiosity reaches 0.6 at about tick 500), stand-in tools with fixed answers, scripted tool-loop turns: a cycle ending in text, an unknown and a failing tool, a PreToolUse hook that blocks a call and a PostToolUse hook that sees each result, a cycle cut off after six turns, the same on Claude; at eleven recorded ticks the requests, `/local/state`, the four state hashes and the memories, and what the PostToolUse hook wrote |
| `ticks_grid_body.json` | a Nous on a Grid with the model unreachable (port piece P4 PR 1): a scripted Grid answers the clock (repeats, bad answers, restarts) and refuses some posts; every batch posted to `/api/v1/brain/actions` byte for byte, the wait after each look, and the state, hashes, drives, reminders and rows left; a second run of 2,400 ticks pinned by a SHA-256 of all bodies; `world_seen` and `world_floor` (PR 2): 15 readings of the parcel and object feeds over 300 ticks (changes, odd values, failed reads), which feeds each look read, and the memories, mood and `aisthesis` state they leave |
| `ticks_grid_mind.json` | a Nous on a Grid with a scripted model server (port piece P4 PR 3): the planner, decisions (speak, move to a listed place, moves refused, odd region and roster feeds), reflections, the model down then up, and tool cycles (calls mirrored, also when the model then fails, none without calls): every `speak`, `move` and `tool_used` batch posted, every model request, the state and memories. The cycles not ported are switched off in the recorder and the Nous API catalog answers 404 |
| `ticks_grid_talk.json` | a Nous on a Grid with people writing in the Portal (port piece P4 PR 4): waiting, answered and odd threads, unreadable inboxes, blank and failed model replies, refused posts, the model down then up, nobody waiting: the inbox reads, availability probes, model requests, replies posted, marker, state and memories per tick. The tool cycle and the cycles not ported are switched off in the recorder; each tick waits for its cycle |
| `ticks_grid_inbox.json` | a Nous on a Grid reading its inbox (port piece P4 PR 5): private words, notices, rows that are dropped, ids that are not ids, claims that do not take, more than ten rows, unreadable inboxes, lore sent, asked for and evicted: the reads, claims, actions posted, model requests, marker, state, memories and lore per tick; and tables of what a row is and how base64 is read, on generated input. The tool cycle and the cycles not ported are switched off in the recorder |
| `property_logic.json` | the pure part of a Nous's property cycle (port piece P4, PR 8b): the candidate parcels, the stage, the decision prompt, what a decision may send and the schema gate `build_civic_land_action`, on 420 generated parcel feeds, 110 hand-made stages and 500 model answers |
| `work_logic.json` | a Nous's part in a Work (port piece P4, PR 6a): the step, version, next plan step, next check, card brief and prompt for 500 generated cards, and the body sent for 1,500 generated model answers (or nothing) |
| `ticks_grid_work.json` | a Nous on a Grid working on its Works (port piece P4, PR 6b): every step, refused writes and the wait after them, odd cards, ids and answers, and a model that is down and comes back; the requests to the Grid and to the model, and the memories left |
| `ticks_grid_reveal.json` | a Nous on a Grid holding committed ballots (port piece P4, PR 7a): the ballot file read and rewritten, damaged files and entries, every answer to the proposals read and to a reveal, the ten-tick cadence and a Grid restart |
| `ticks_grid_social.json` | a Nous on a Grid in its social cycle (port piece P4, PR 7b): the reads, the prompt, each act (message, lore, vote with its commit hash, join) and each refusal, odd feeds, a model that is down, and the cooldown |
| `ticks_grid_economic.json` | a Nous on a Grid in its economic cycle (port piece P4, PR 8a): the reads (dues, notices, debts, account, Grids), the prompt, each act (pay a due, pay a debt, bid) and each refusal, build jobs (a notice naming a parcel: never put to the model for a bid, P-ECON-06; offered for taking only with no live job, at most three, a take tried once, P-ECON-08; a held active job worked on through the Grid's tools before deciding, P-ECON-09), a debt left alone after a refusal, odd feeds, amounts beyond 64 bits, a model that is down, and the cooldown. A reflection's answer is held `reflection_held_s` (as in `ticks_grid_mind.json`), so the count of refusals is reset after the economic cycle's own refusal of the same tick in both Brains; without the hold the two tasks race, and the Rust Brain's threads ended them in either order (CI, 2026-12-07) |
| `economic_log.json` | the log line for an economic reply the cycle could not read (P-ECON-07): 310 hand-made and generated replies (Unicode spaces, the separators 0x1C–0x1F, controls, quotes, long text) and the exact line |
| `wire_queue.json` | the offline action queue (port piece P4, PR 9): idempotency keys, the SQLite queue at small caps and at the real 10,000 cap (oldest evicted first, kept across a reopen), and posts answered 2xx, 3xx, 4xx, 5xx or not at all with the replay through the batch route |
| `ticks_grid_property.json` | a Nous on a Grid in its property cycle (port piece P4, PR 8c): land, build and furnish, a balance too low, odd feeds, cooldown and a restart, lessons in memory, a model that is down then up or silent, a refused and a lost write |
| `ticks_grid_tools.json` | a Nous on a Grid using the Grid's tools in its cycles (port piece P4, PR 3b): the Nous API catalog read, the `use_grid` option offered only when the catalog offers tools, a decision that chooses it (a refused call, a call through the wire, an unknown tool, a model that fails after a call, no call at all), the research cycle with the built-in tools first and a Grid tool of the same name not offered, and a Grid whose catalog is missing or empty |
| `local_chat.json` | `POST /local/chat` and `/local-ai/*` through the real HTTP server with a scripted model server behind it, for six Nous (Ollama and Claude, with and without a data folder, a base path, models from `LLM_MODEL` or the configuration): every answer (69 requests), including the Qwen3 one-retry limit for a blank turn, every request the Brain sent the model, and the memories kept. A memory's wall-clock time is written `<now>` |

## Rules

- Replay: `.venv/bin/pytest test/test_parity_fixtures.py` (part of the normal Brain suite).
- Replay against the Rust port: `cd ../brain-rs && cargo test` (both crates: the library and
  `server/`, the Brain as a program).
- The Rust program against the Python Brain, live: build it (`cd ../brain-rs && cargo build
  --release --bin noesis-brain`), then `NOESIS_BRAIN_RS_BIN=../brain-rs/target/release/noesis-brain
  .venv/bin/pytest test/test_local_http_properties.py` (generated requests, rows,
  configurations and chat turns against one scripted model server; byte-identical answers,
  model requests, mood and memories within the contract below (P-LOCALRS-06, P-LOCALCHAT-06); and with
  `NOESIS_BRAIN_RS_REPLAY_BIN=../brain-rs/target/release/noesis-brain-replay`,
  `test/test_quiet_tick_properties.py` (generated Nous, data folders and tick sequences; the same
  state and hashes after every tick and the same rows after the last — P-QUIETTICK-03).
- Re-record: `.venv/bin/python -m scripts.record_parity_fixtures`. This is a contract
  change — only when the Python behaviour changed on purpose; review the diff.
- Numbers are IEEE-754 doubles written in shortest round-trip decimal form. Compare
  parsed values, not text — except `canonical_json`, where the text itself is hashed.

## Known porting hazards these fixtures expose

- `decay_factor` is `exp(-1/500)` computed once. A port must produce the same double;
  if the platform `exp` differs in the last bit, embed the recorded constant.
- Canonical JSON uses Python's float text: `1e-07`, `1e+21`, `2.0`, `-0.0`. Rust's
  default formatting (`1e-7`, `1e21`) hashes differently — see the `floats` case.
- Non-ASCII is hashed as raw UTF-8, not `\u` escapes.
- Trigger matching lower-cases with Python's `str.lower()`.
- Model replies are parsed two different ways: the general parsers take the text from the
  first `{` to the last `}`; the economic parser scans for the first balanced object.
  They disagree on replies holding two objects — see `two_objects_shared_action`.
- Python's JSON reader accepts `NaN` and duplicate keys (last wins); strict readers do not.

- The read routes' fixtures are recorded through the real aiohttp server, so they hold aiohttp's
  own answers too: `404: Not Found`, `405: Method Not Allowed` with `Allow: GET,HEAD`, the 500
  text, and how yarl decodes a query (`+` is a space; a `%XX` that is not part of valid UTF-8
  stays as written, in upper case; only `&` separates parameters).
- `limit` is read with Python's `int()`: any Unicode decimal digit, any Unicode space around it,
  single underscores between digits (`1_0` is 10, `٣` is 3).
- The configuration is YAML 1.1 as PyYAML reads it: `no`, `off` are false, `010` is 8, `1e3` is
  text, `1:30` is 90. YAML 1.2 readers (yaml-rust2's own loader) disagree, so the Rust reader
  builds documents from parser events (`brain-rs/src/pyyaml.rs`). Fixed 2026-12-02: before, the
  Rust core read `earn_money: no` as true.
- An offset's fields are not range-checked by `fromisoformat` (`+05:60` is `+06:00`), and an
  offset of zero seconds is UTC even with microseconds (`+00:00:00.5` reads back as `+00:00`).
- The quiet tick's lore search keeps a word only when Python's `str.isalnum()` does: letters and
  numbers by Unicode general category. Rust's `char::is_alphanumeric` also takes combining vowel
  signs and circled letters, so "सितारे" would be searched differently (found by the differential
  test, seed 5). Most goal lists hold a word like `[short_term]`-style text that FTS5 cannot read,
  and then the search finds nothing, in both.
- A scheduled task whose payload is not JSON stops every due task while it waits (Python reads all
  due rows first); a `reminder` task with no `due_tick` fires in the same tick.
- The model clients' error texts reach the app (the chat's 503 answer), so they are Python's:
  httpx's `Client error '404 Not Found' for url '…'\nFor more information check: …` with the
  reason phrase the server itself sent (aiohttp says `I'm a Teapot`, hyper `I'm a teapot`), and
  the SDK's `Error code: 400 - {repr of the parsed body}` (`True`, `None`, `inf`, quotes chosen
  as `repr` chooses them), or the body text alone when it is not JSON.
- The router asks a model whether it is up before asking it to answer: for Ollama `GET
  /api/tags` (only 200 counts), for Claude a one-token Messages call. So a chat with no model up
  ends `Last error: None`, and a Claude chat costs an extra small call per tier tried.
- The SDK does not validate a 2xx body: `content[0].text` is whatever is there (a number, `null`
  for a text block without text), a known non-text block first (`thinking`, `tool_use`, …) fails
  the request (500), a falsy `content` gives an empty reply. Since 2026-12-03 (P-CLAUDETEXT-01) `generate` joins every text block in order, as `generate_with_tools` does, instead of reading block 0 — a model that thinks first put a thinking block there and every reply failed; `llm_wire.json` was re-recorded for that. `llm_wire.json` records 39 shapes.
- The Anthropic SDK writes the body keys in its own order (`max_tokens`, `messages`, `model`,
  `stop_sequences`, `system`, `temperature`), compact and with non-ASCII as itself; httpx writes
  Ollama's in insertion order the same way. A failed chat does not settle the mood (Python's
  `decay()` comes after the model call), and an empty reply settles it but keeps no memory.

## Known differences (the Rust Brain, on purpose)

- **Hook matchers** are Rust `regex` patterns. A pattern only Python's `re` accepts (look-around,
  back-references) makes the Rust Brain refuse the whole `hooks.json`, as any bad matcher does; `$` matches
  only at the very end (Python's also matches before a final newline). The fixture keeps to the shared part.

- **Stored timestamps in forms no Brain writes.** The Rust Brain reads what `isoformat()` and
  SQLite's `datetime('now')` write, a bare date and `Z`. Python's `fromisoformat` also reads
  `T09:30`, `+0530`, any separator character, week dates and 7+ fraction digits, and since 3.14
  `T24:00`; its grammar differs between versions. A row in one of those forms fails the request
  (500) on the Rust Brain. Pinned by `test_known_difference_other_timestamp_forms`.
- **Images in the chat (D-APP-17, 2026-12-09).** The Rust Brain reads a chat request's `images` (checked,
  P-CHATIMG-01) and reads a body larger than 1 MiB when the request is sent to `…?images=1`; the Python Brain
  ignores the field and the query. A request without the field and the query is answered alike by both, and
  the model request without image data matches the corresponding request (P-CHATIMG-02). The Rust Brain also asks a local
  model server `POST /api/show` once for a message with images (P-CHATIMG-03).
- **Desktop chat guidance (D-APP-21, 2026-12-11).** The Rust Brain asks for enough detail to answer the
  question and supports inline diagrams. Replay and differential tests apply that user prompt suffix
  and the tool recap to the recorded Python request. They verify the rest of the request, the responses,
  and the saved state against Python.
- **Spaces after the secret.** Spaces and tabs around a header value are not part of it (RFC 9110)
  and hyper drops them; aiohttp keeps trailing ones, so the Python Brain refuses `secret␠`
  (recorded in `local_http.json`) where the Rust Brain accepts it.
- **Non-text identity values** (`archetype: 010`) are kept as text by the Rust Brain; Python keeps
  the number and writes it into `/local/state` as one.
- **The camera** (bridge `supervision`) is never available on the Rust Brain: it has no OpenCV.
- The routes of later pieces (`/cognitive-snapshot/…`, `/skills/…`, both for a Nous on a Grid)
  answer `501` after the same routing and secret checks.
- **A chat text with a lone UTF-16 surrogate** (`"\ud800"` in the JSON): Python keeps it and
  then fails at the model call (500 on Ollama, a 503 naming the encoding error on Claude); the
  Rust Brain reads it as U+FFFD and answers. No app can send one (Swift strings are Unicode).
- **A chat body in another charset** (`Content-Type: …; charset=latin-1`): aiohttp decodes with
  it, the Rust Brain reads UTF-8 only. The Mac app sends UTF-8 JSON with no charset.
- **The size in a 413 answer.** aiohttp reports how much it had read when the body passed 1 MiB,
  which depends on how the body arrived; the Rust Brain reports the declared length. The status
  and the rest of the text are the same.
- **Transport failures other than a refused connection** (a timeout, a name that does not
  resolve, a dropped connection) keep their meaning but not httpx's exact words; a refused
  connection reads `All connection attempts failed`, as in Python, and is recorded.
- **Characters Python does not print in a Claude error body** are escaped by the Rust `repr`
  from a fixed list (controls, separators, format and private-use characters); Python reads
  unassigned code points from its Unicode database and escapes those too.
- **Not sent:** the SDK's telemetry headers (`x-stainless-*`, its `user-agent`) and httpx's
  `user-agent` / `accept-encoding`. The model servers do not read them.
- **Not read:** a `Retry-After` given as an HTTP date (the Rust Brain falls back to the SDK's
  backoff); the retry delays carry jitter in both and are never compared.
- **The tool cycle's tools.** The Rust Brain runs the tool cycle as Python does (P4L step 5b,
  `ticks_tools.json`); its tools are the Brain package's own, served by the `noesis-tools` connector
  (the owner's hybrid decision: tools stay Python, as MCP connectors), which the app sets up by
  itself (step 5c). Until the app has installed a Brain package that carries the connector, a Rust
  Nous has no tools and starts no tool cycle where a Python Nous starts one from about its 500th tick
  (its curiosity starts at 0.5 and rises 0.0002 a tick). A tool answer over 20,000 characters is cut
  by the connector client; the tools' own limits stay at 8,000.
- **When a tick's hooks start.** The Rust Brain starts the hooks a tick fires (Tick, ReminderFired)
  once the tick body is done; Python starts them at once, but they cannot run until the tick
  yields. The order of what they read and write is the same (`hooks_wired.json`).
- **The notebook bridge in the synopsis** (an operator-granted folder of documents) is not read
  by the Rust Brain (the bridge is piece P7); condition reminders, set only through the Grid-side
  RPC, do not exist in it.
- **Unicode version of the lore search:** the Rust Brain reads Unicode 16.0, as Python 3.14 (what
  the app installs); Python 3.12 (CI) reads 15.0, so only letters added in 16.0 differ.
- **NOUS.md and skill files** (D-MIND-12) are used only by the Rust Brain, since 2026-12-07. With a home
  that holds a NOUS.md with text or a valid skill, every system prompt it sends (the conversation cycle's
  replies to other people on the Grid excepted) ends with the home layer, and every tool loop offers the
  `Skill` tool first when there is a skill (also in `GET /local/tools`, kind `own`); the Python Brain sends
  neither. Without such a home both Brains send the same bytes. A cycle on a Grid mirrors a `Skill` call to the
  audit chain as a digest, as every call it makes.
- **The context window and compaction** (D-MIND-15) are used only by the Rust Brain, since 2026-12-07.
  `NOUS_CONTEXT_TOKENS` (default 32,768; `0` = off) is sent to Ollama as `options.num_ctx` on every chat
  request, and a tool loop or a chat history over 80 % of what is left of the window is compacted: the older
  part becomes one summary written by the Nous's own model (or a drop marker), which the Python Brain never
  sends. A Claude model is sent nothing new. With `NOUS_CONTEXT_TOKENS=0` both Brains send the same bytes;
  the differential tests launch the Rust Brain with it (`test_local_http_properties.py`), and the replay
  binary builds the Brain with no window.
- **Helpers in the owner's chat** (D-MIND-14) run only in the Rust Brain, since 2026-12-07 (P-HELPERS-01…07). With
  a home whose `agents/` holds a valid helper, a chat turn also offers the board's tools (`team_board_read`,
  `team_board_post`, `subtask_*`, `land`, `assign`) and `helper_run` (also in `GET /local/tools`, kind `own`),
  writes `BRAIN_DATA_DIR/board.jsonl`, sends each helper's own model requests, journals a helper's calls with
  `who` = `helper:<name>` and adds a `"helper"` key to its actions and stream events; the Python Brain does
  none of this. Without a valid helper both Brains send the same bytes and the board file is never touched.
- **`LLM_PROVIDER=hermes`** stops the Rust Brain at start (that provider stays on Python);
  `ANTHROPIC_BASE_URL` set to an empty value is used as given by Python and refused by Rust.
- **Wave-H1 Python Brain security narrowings (`P-LOREGUARD-01..02`, `P-WIREURL-01`, 2026-12-13).** In Python, `__lore_response:` now records `received_tick = max(0, tick)` (instead of `0`), enforces `MAX_LORE_PER_CONTRIBUTOR = 5` in `LoreStore.add`, and filters `_INJECTION_RE`; `contribute_lore` hashes `f"{clean_title}\n{body}"` (`clean_title = title.strip()[:80] or "Untitled"`) so `__lore_request` → `__lore_response` round-trips verify; and `GridWireClient.reveal_ballot` validates `proposal_id` via `_encode_path_segment` (refusing `ODD_ID` path/query delimiters). `ticks_grid_inbox.json` and `ticks_grid_social.json` remain pinned to the pre-Wave-H1 Rust port baseline while `test_parity_fixtures.py` checks every unaffected scenario and top-level table for exact equality. The Stage 0 ballot acknowledgment update ports path validation to Rust and records `ticks_grid_reveal.json` again; the reveal fixture now checks exact parity across both runtimes.

## Not covered yet

The own clock, the quiet tick and the mind are covered (`own_clock.json`, `ticks_quiet.json`,
`ticks_mind.json`), and so are the hooks wired into the Brain (`hooks_wired.json`: BrainStart,
Tick, ReminderFired, TaskCompleted and ChatReceived where Python fires them). The hooks' pre/post
tool callbacks wait for the tool cycle. NOUS.md and skill files (D-MIND-12)
exist only in Rust (`brain-rs/src/skills.rs`, `server/src/home.rs`, wired into every prompt and tool loop
since 2026-12-07, see Known differences); their spec is the contract, so there is no fixture. MCP connectors (D-MIND-13) and the team board (D-MIND-14) likewise exist only in
Rust (`brain-rs/src/mcp.rs`, `server/src/mcp.rs`; `src/board.rs`, `src/agents.rs`, `server/src/board.rs`,
`server/src/helpers.rs`, the helpers wired into the chat since 2026-12-07, see Known differences), and so does
compaction (D-MIND-15, `src/compact.rs`, `server/src/compact.rs`, wired into the tool loop and chat since
2026-12-07, see Known differences).

**Connectors run only in the Rust Brain** (`server/src/connectors.rs`, P-CONNRUN-01…05). With none in
`NOUS_HOME/mcp.json` both Brains offer and answer the same, byte for byte. With some, the Rust Brain also
offers `ToolSearch` and what it finds (kind `connector`), adds a note about them to the system prompt, adds
`connectors` to `GET /local/tools`, and `my_connectors` says which are running; Python says none is.

The tool cycle and the other LLM loops of a Nous on a Grid (economic, property, social, work,
conversation), the model clients' tool-use calls (`generate_with_tools`) and the OpenAI-compatible client, memory writes other than the chat's and the
local mind's, the RPC and wire surface, and P2P. Those need recorded request/response fixtures;
the order they are ported in is `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md`.
- `grid_relay.json` (D-MIND-16): the Nous API relay — the request built for a tool call (path parameters URL-quoted as `quote(safe="")`, GET query sorted by key, a `wire_action` wrapped as `{tick, actions:[…]}`) and how an answer is read (2xx cut at 8,000 characters; anything else a refusal in canonical JSON, `sort_keys` and `","`/`":"`). 400 requests and 300 answers from a fixed seed.
- `POST /local/chat/stream` and `POST /local/chat/stop` (D-MIND-16): the same checks and 400/401 answers as `/local/chat`; a turn in which the model calls no tool is `{"type": "reply", "text": …}` then `{"type": "done"}`, one `json.dumps` object per line (`application/x-ndjson; charset=utf-8`); a model failure is `{"type": "error", "text": "The model could not answer: …"}`, any other failure `"The Brain could not finish."` (no exception name, which Rust cannot give). `stop` answers `{"stopping": <a stream is running>}`. Compared in `test_local_http_properties.py`.
- `GET /local/grid` (Live State, 2026-12-04): the secret like the read routes, `GET`/`HEAD` only. Off a Grid `{"joined": false}`; on a Grid, in this order, `joined`, `grid_url`, `civic_did`, `tick` (null before the Grid's clock is heard), `account` (`GET /api/v1/civic/account` with the Nous's own token: the object on a 2xx, else null), `dues` and `standing` (`GET /api/v1/civic/dues`: its `dues` list and `standing` string, else null each), and `recent_actions` — the chat acts of every turn that had Grid tools, `(log + new)[-20:]` (`CHAT_ACTION_LOG`); a turn off a Grid, or without a usable catalog, adds nothing. Off the Grid it is compared in `test_local_http_properties.py`; on a Grid in `fixtures/grid_chat.json` (P-LIVESTATE-02).
- `float_repr.json`: Python's `repr` of 5,395 doubles (every power of two, many exact ties at the shortest length). The Rust Brain writes the nearest shortest-length decimal when it reads back (Python's ties-to-even), else Rust's shortest string (at a power of two the nearest tie may not read back) — P-FLOATREPR-01.
- `enrollment.json` (port piece P2): the Brain's public key from its seed, the Civic-DID request and the token registration exactly as Python sends them (captured from its own code with an httpx mock transport), the bearer JWT at a fixed clock (header `{"alg":"EdDSA","kid":<RFC 7638 thumbprint>,"typ":"JWT"}` since D-PQC-02 — the oath JWS carries the same header; algorithm names live only in `crypto/suite.py` / `brain-rs/src/suite.rs` — payload `iss, sub, iat, exp, scope` in that order), rotation, and how each Grid answer is classified. Ed25519 is deterministic, so every signature is exact.
- `pq_token.json` (D-PQC-06, post-quantum plan P2 step 3b): the ML-DSA-44 bearer-token key of a 32-byte seed — its JWK `{kty:"AKP",alg:"ML-DSA-44",pub}` and kid (RFC 7638 thumbprint of `{alg,kty,pub}`), the bind text `{purpose,brain_did,pq_public_key_jwk,issued_at}`, the register-pq request as Python sends it (captured with an httpx mock transport), the bearer JWT at a fixed clock (header `{"alg":"ML-DSA-44","kid":…,"typ":"JWT"}`), and how each Grid answer to register-pq is classified. ML-DSA signatures are hedged (randomised), so the Rust test (`brain-rs/tests/pq_token_parity.rs`, feature `pq`) compares everything but the ML-DSA signatures byte for byte and *verifies* Python's signatures and its own; the Grid test (`grid/test/api/brain-token-pq.test.ts`) replays Python's request and token.
- `pq_oath.json` (D-PQC-07, post-quantum plan P2 step 4): the Brain key code the sponsor files — the Ed25519 `x`, a dot, the ML-DSA-44 key's RFC 7638 thumbprint (87 characters; written to `brain-key-code` for the app) — the hybrid oath text `{purpose:"noesis-civic-oath-v2",existence_did,civic_oath,pq_public_key_jwk}`, and the Civic-DID request as Python sends it (httpx mock transport), with the ML-DSA key (`pq_public_key_jwk`, `oath_signature`, `oath_signature_pq`, beside the Ed25519 oath every Grid checks) and without it. The Rust test (`brain-rs/tests/pq_oath_parity.rs`, feature `pq`) compares everything but the ML-DSA signature byte for byte and verifies Python's and its own; the Grid test (`grid/test/api/civic-oath-pq.property.test.ts`) files each key code and replays both requests.
- `hybrid_kem.json` (D-PQC-09, post-quantum plan P3): hybrid X25519 + ML-KEM-768 key agreement for whispers and P2P offers. Per party: the 64-byte ML-KEM seed (`brain-kem.key`), its JWK `{kty:"AKP",alg:"ML-KEM-768",pub}`, kid and the SHA-256 of the public key, encapsulations from fixed randomness, an Ed25519 seed and the X25519 key pair. Per message: the encapsulation used (`ss_m`, `ct_m`) and the sealed blob (`NWv2` whisper: magic ‖ ct_m ‖ sealed; `NPv2` P2P: magic ‖ epk ‖ ct_m ‖ sealed) — reproduced byte for byte by `grid/src/whisper/hybrid.ts` and `brain-rs/src/hybrid.rs`. Also blobs that must not open (each tampered field, the wrong key, one half alone, a low-order X25519 point), malformed JWKs, the register-kem bind text and request (ML-DSA signatures verified, not reproduced: ML-DSA is hedged), the answer table, and `made_by_grid` / `made_by_rust`: blobs those two sealed with their own randomness, which Python opens (and each opens the other's). Re-recorded with `brain/scripts/record_parity_fixtures.py`; recorded encapsulations and signatures are kept while they still check out, so a re-record is byte-identical.
- `grid_models.json` (port piece P3a): the models a Brain joining a Grid runs — the Grid's choice (`models_for_provider`) and the tiers `create_brain_app` builds from it and the Nous's `llm.models` — for every combination of provider, Grid Local AI settings, `LLM_MODEL` and config models (96 cases).
- On a Grid (port piece P4 PR 1): the Rust Brain drops a tick's batch when the post fails; Python queues it on a transport error or a 5xx and sends it again (piece PR 9). Rust waits up to 30 s for the answer, Python 10 s. Python waits 2 s before the first tick; Rust does not. Python also runs the conversation, peer-inbox, work, social, reveal, economic and property cycles on a Grid; Rust runs the planner, decision, reflection and tool cycles there (PR 3) and the conversation cycle (PR 4) the peer-inbox cycle (PR 5) the work cycle (PR 6b), the reveal cycle (PR 7a), the social cycle (PR 7b) and the economic cycle (PR 8a), and none of the others yet. PR 8a differences: a bid price is taken only in ASCII digits, as the Grid does (Python used to send "１" or "²" and the Grid refused it, or the cycle failed); both Brains run one economic cycle at a time; with the model down the Rust Brain, like Python's router, asks its second model too. A debt whose payment was refused waits 500 ticks in both, and a Brain restart forgets the wait and the notices it bid on. PR 7b differences: the Rust Brain offers no skill to teach (skills never run in a stock Python Brain either, D4); both Brains take a vote only for a proposal id that is text, as the Grid issues them. In both, one social cycle runs at a time and a vote the Grid did not take stays held, so that proposal is not voted again. PR 6b differences: without its built-in tools (no uv) the Rust Brain builds and tests nothing, while Python’s prompt is only ever run with them; no Grid tools inside a cycle (PR 3b). In both Brains the tool calls made while building or testing a Work are not mirrored to the Grid. PR 5: the claim and action bodies are byte for byte Python's; Rust has no peer skill filter or hot ties (no stock Python Brain has them either) and polls no lore (Python's poll never runs). PR 3 differences: Rust reads no Nous API catalog in a cycle, so it offers no `use_grid` and no Grid tools (PR 3b), and a Rust cycle on a Grid is not offered the owner’s connectors (Python has none). World sight (PR 2): same readings, memories and mood; a redirected feed is followed by the Rust client and refused by Python's; Python adds a "world around you" block to its system prompt, Rust does not yet.
- `grid_chat.json` (port piece P3b; off-Grid scenarios 2026-12-04): `local_chat` on a Grid (and, in the scenarios marked `off_grid`, with no Grid link: own tools only, nothing asked of a Grid) through the real HTTP route, one scripted server standing in for the model and the Grid (catalog + routes): every request both received, each answer (`reply` + `actions`), and the memories, goals and reminders left. Python's wire client refuses an http Grid URL; the recorder patches that check off for the stand-in only. Each scenario also records the chat's tool-call journal (`journal`: the lines of `chat-journal.jsonl`, the time written `<now>`; null when no tool ran) — the exact text, as Python's `json.dumps` writes it (P-CHATJRNL-01..03). On a Grid the turn's calls that sent a request to a Grid tool are then posted once to `POST /api/v1/brain/actions` as `tool_used` actions (name, output digest, is_error), also when the model then fails (P-CHATMIRROR-01); the Rust Brain keeps no offline queue for a failed post, the Python Brain does. A stream turn also offers `plan_set`, whose list is a `{"type": "plan", "steps": [{"text", "state"}]}` line (P-CHATPLAN-01/02); both Brains add the same recap and step-list sentences to the system prompt. Own tools also include `memory_search`, `my_skills`, `my_skill_learn` (the `skills` table) and `my_connectors` (names from `NOUS_HOME/mcp.json`) (P-CHATLIB-01..03). A stream turn also offers `my_settings_set` (`provider`, `model`, `join_grid`): it only asks the owner; the next turn, if its text is exactly `Yes, change it` on a stream, answers with a `{"type": "setting", "setting", "value"}` line and calls no model (scenario `off_grid_stream_setting`, P-CHATSET-01). The same tool takes `connector_on` / `connector_off` with a connector's name (P-CONNSET-01); an `mcp.json` entry with a `disabled` other than `false` is off in both Brains’ `my_connectors` and is never started by the Rust Brain (P-CONNSET-02). `GET /local/tools` answers `{"model_tools", "grid", "tools": [{"name", "kind", "description"}]}` — exactly what a stream turn offers (scenarios `tools_list_*`, P-CHATTOOLS-01/02). The Rust Brain's model clients all use tools, so its `model_tools` is always true. Scenario `no_tools_model` (2026-12-05): a model that Ollama says has no tools gets a plain chat with `CHAT_NO_TOOLS_NOTE` under it (note alone for an empty answer); another 400 stays an error. The decision vocabulary (`parsing.json`) includes `use_grid`; only the Python Brain offers it: the Rust Brain’s decision does not offer it yet (PR 3b) and ignores the action. Since 2026-12-06 a stream turn also offers `my_connector_add` and `my_connector_remove`: they only ask the owner (the question names the connector, what runs and the secret *variable names* the owner will type in the app; never a value); the next turn, if its text is exactly `Yes, change it` on a stream, answers with a `{"type": "connector", "action", "name", "package", "command", "args", "secrets", "allow"}` line (`{"type": "connector", "action": "remove", "name"}` for a removal) and calls no model (scenario `off_grid_stream_connector`, P-CHATCONN-01/02). `GET /local/tools` answers `{"model_tools", "grid", "tools": [{"name", "kind", "description"}]}` — exactly what a stream turn offers (scenarios `tools_list_*`, P-CHATTOOLS-01/02). The Rust Brain's model clients all use tools, so its `model_tools` is always true. Scenario `no_tools_model` (2026-12-05): a model that Ollama says has no tools gets a plain chat with `CHAT_NO_TOOLS_NOTE` under it (note alone for an empty answer); another 400 stays an error. The decision vocabulary (`parsing.json`) includes `use_grid`; only the Python Brain offers it: the Rust Brain’s decision does not offer it yet (PR 3b) and ignores the action.
