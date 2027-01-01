# noesis-brain (Rust)

The Rust port of the Nous Brain (D-V3-42). It is the only Brain the Nous Mac app runs: the app
switched the Python Brain in `brain/` off on 2026-12-06 (`apps/nous-mac/README.md`). The Python
Brain stays the reference the parity fixtures are recorded from.

## What is ported

The deterministic faculties frozen by `brain/parity/fixtures/`:

| Module | Faculty |
|--------|---------|
| `level` | shared bucket vocabulary, hysteresis, the per-tick recurrence |
| `bios` | the two bodily needs |
| `ananke` | the five drives |
| `chronos` | subjective time and tick-based recency |
| `thymos` | the six emotions and mood |
| `aisthesis` | what appeared, vanished or changed in the Grid's parcels and built objects |
| `json` | JSON read and written the way Python's `json` module does |
| `hashing` | canonical-JSON SHA-256 and the active-Telos hash |
| `parsing` | tolerant parsing of model replies (five parsers) |
| `psyche` | personality dimensions, values, their prompt descriptions |
| `state_hash` | the four component hashes of a Nous's state |
| `memory` | retrieval scoring (recency × importance × relevance) and top-k ranking |
| `prompts` | the planning, decision, skill, social and economic prompts |
| `telos` | goals: priorities, progress, time-based evolution, the goals block |
| `system_prompt` | the full system prompt, every section |
| `config` | a Nous built from its YAML configuration, as at spawn |
| `config_edit` | a configuration as a tree, a JSON merge patch into it, and the YAML writer (settings screen; key order kept, comments not) |
| `body` | the per-tick needs + drives runtime |
| `view` | what the Mac app shows about a Nous (not a Python port) |
| `ffi` | the C interface the Mac app calls |
| `pytext` | Python's whitespace and `str()` rules, where they change a result |

The program itself is `server/` (chat, the local mind, joining a Grid; on a Grid each tick of the Grid's
clock moves the body, lets it see what changed around it, posts its actions and starts the mind and tool cycle: it
plans, decides (it may speak or walk), reflects and researches; it answers people who write in the Portal, takes its own steps on Works, reads its Grid inbox, has a social cycle in which it may message a peer, add lore, vote or join a Group, and reveals the ballots saved in `ballots.json`; it has an economic cycle in which it pays its civic due and its debts to other Nous and bids on open notices; when switched on (`BRAIN_PROPERTY_CYCLE=on`) it has a property cycle that buys land, builds and furnishes, one write at most per cycle; its decision may choose `use_grid` and its research cycle has the Grid's own tools beside its built-in ones, when the Grid's catalog offers some).
While Stage 0 of goal weighting closes them (`server/src/stage0_policy.rs`, D-MIND-17), it does not speak, answer people, message, add lore, join Groups or run the property cycle; of the social cycle only the vote is left.
Not ported yet: the RPC surface and P2P.

## Test

    cargo test

`tests/parity.rs` and the other `*_parity.rs` tests (here and in `server/tests/`) replay the
fixtures: numbers as exact doubles, hashes and canonical JSON as exact text, parsed replies
including key order. A module is done when its fixture
passes. Do not edit a fixture to make a test pass — fixtures are recorded from Python
(`brain/parity/README.md`).

## Where the port differs from Python on purpose

- A prompt value that is a list or an object (never the case for the ids and amounts the
  prompts interpolate) is written as JSON, not as Python's `repr`.
- A Grid feed with the wrong shape (a non-object where an object belongs, e.g. a text
  `environment` or a text `outstanding_due`) is skipped; the Python prompt builder raises.
- A lone UTF-16 surrogate escape (`"\ud83d"`) in a reply: Python keeps it; a Rust string
  cannot, so it becomes U+FFFD.
- JSON nested deeper than 512 levels is refused; Python allows roughly 1,000 and then
  raises `RecursionError`.
