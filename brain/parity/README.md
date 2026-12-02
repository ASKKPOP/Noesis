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
| `parsing.json` | tolerant parsing of model replies: 37 raw replies × the five parsers (decision, social, task list, skill, economic) |
| `local_http.json` | the Mac app's read routes (`/local/state`, `/local/memory/recent`, `/local/wiki/pages`) for seven Nous and data folders: every request's status, Content-Type, `Allow` and exact body text, and each data folder as the raw rows the Python stores wrote (port piece P1) |
| `sqlite.json` | the schema (`sqlite_master` text) and journal mode of the four databases the read routes open, as the Python Brain creates them; how a stored timestamp reads back (`fromisoformat(t).isoformat()`) |
| `pyyaml.json` | how the Brain's configuration reader (PyYAML `safe_load`, YAML 1.1) resolves 106 plain scalars and five documents (quoting, repeated keys, anchors, non-text keys) |

## Rules

- Replay: `.venv/bin/pytest test/test_parity_fixtures.py` (part of the normal Brain suite).
- Replay against the Rust port: `cd ../brain-rs && cargo test` (both crates: the library and
  `server/`, the Brain as a program).
- The Rust program against the Python Brain, live: build it (`cd ../brain-rs && cargo build
  --release --bin noesis-brain`), then `NOESIS_BRAIN_RS_BIN=../brain-rs/target/release/noesis-brain
  .venv/bin/pytest test/test_local_http_properties.py` (generated requests, rows and
  configurations; byte-identical answers, P-LOCALRS-06).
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

## Known differences (the Rust Brain, on purpose)

- **Stored timestamps in forms no Brain writes.** The Rust Brain reads what `isoformat()` and
  SQLite's `datetime('now')` write, a bare date and `Z`. Python's `fromisoformat` also reads
  `T09:30`, `+0530`, any separator character, week dates and 7+ fraction digits, and since 3.14
  `T24:00`; its grammar differs between versions. A row in one of those forms fails the request
  (500) on the Rust Brain. Pinned by `test_known_difference_other_timestamp_forms`.
- **Spaces after the secret.** Spaces and tabs around a header value are not part of it (RFC 9110)
  and hyper drops them; aiohttp keeps trailing ones, so the Python Brain refuses `secret␠`
  (recorded in `local_http.json`) where the Rust Brain accepts it.
- **Non-text identity values** (`archetype: 010`) are kept as text by the Rust Brain; Python keeps
  the number and writes it into `/local/state` as one.
- **Where it listens.** The Rust program listens on 127.0.0.1 only; the Python Brain listens on
  every interface (0.0.0.0). The Mac app talks to its Brain on this Mac.
- **The camera** (bridge `supervision`) is never available on the Rust Brain: it has no OpenCV.
- The routes of later pieces (`/local/chat`, `/local-ai/*`, `/cognitive-snapshot/…`, `/skills/…`)
  answer `501` after the same routing and secret checks.

## Not covered yet

The goal ledger, the LLM loops (planner, decision, reflection), chat and the model clients,
memory writes, the RPC and wire surface, and P2P. Those need recorded request/response fixtures;
the order they are ported in is `docs/superpowers/specs/2026-12-02-rust-brain-port-plan.md`.
