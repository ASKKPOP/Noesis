# The tool cycle in the Rust Brain — plan (P4L step 5)

**Status:** planned 2026-12-02, under the operator's standing order "keep going until my other order".
Follows `2026-12-02-rust-local-nous-plan.md` (steps 1–4 built) and the MCP design
(`2026-12-02-nous-mcp-design.md`, D-MIND-13).

## 1. Why

A Python Nous on its own clock starts a **tool cycle** once its curiosity drive reaches 0.6 — about
its 500th tick (curiosity starts at 0.5 and rises 0.0002 a tick) — and then every 50 ticks: it
researches its top goal with `web_search`, `web_fetch` and `run_code` (Docker only) for up to 6
model turns, and keeps `Researched (<topic>): <answer>` as a memory. The Rust Brain has no tool cycle,
so from that tick on the two engines part. This is the one reason Python is still the default engine
(decision 3 of the local-Nous plan).

## 2. Owner decisions this follows

- Hybrid (2026-12-02): "deep core engin use Rust, integration, API, any connective use Python". The
  loop, the gate and the model calls are Rust; the tools are Python, run as an MCP server process
  through the Mac app's own checksum-pinned `uv`. Never embedded Python, never PyO3.
- "Approve, start step 1" (PR 187, decision 2): the tool cycle stays Python, as MCP connectors.
- "same architecture to claude code": built-in tools are listed to the model; connector tools the
  owner adds are deferred behind `ToolSearch`.

## 3. Design

- **A first-party connector, `noesis-tools`**: an MCP server (stdio) in the Brain's Python package,
  exposing the existing `web_search`, `web_fetch` and (with Docker) `run_code` handlers unchanged —
  the same `ToolSpec` names, descriptions and input schemas, the same outputs. It is the Python
  Brain's own registry served over MCP, so a tool's behaviour is the same on both engines.
- **The Rust Brain starts it like any connector** (`server/src/mcp.rs`), from the Brain's release
  through `NOUS_UV`; with no `uv` (a Rust Brain started by hand) it has no tools and no tool cycle,
  as Python has none when its tools fail to build.
- **Built-in, not deferred**: `noesis-tools`' tools are listed to the model under their plain names
  (`web_search`, …), as Python lists them; owner-added connectors stay deferred behind `ToolSearch`
  (D-MIND-13). So a Rust tool cycle sends the model the same request a Python one sends.
- **The tool loop** (`ToolRunner`): up to 6 model turns; each turn `generate_with_tools`; tool calls
  run in order through the hooks (PreToolUse may block, PostToolUse fires) and the MCP gate; the
  final text becomes the memory, cut to 1,000 characters. Off the Grid nothing is posted.
- **The trigger** as Python's: a tool-capable model, 50 ticks since the last cycle, curiosity ≥ 0.6,
  the rest gate, in Python's place in the tick (before the planner and decision).

## 4. Steps

**5a. Tool use on the wire.** `generate_with_tools` in the Rust Ollama and Claude clients and the
router (tool specs in, text and tool calls out), recorded from Python's adapters with the stub model
server: fixture `llm_tools.json` (requests byte for byte; replies with zero, one and several tool
calls; malformed calls; errors). Properties: what is sent and how each reply is read.

*Built 2026-12-02.* `generate_with_tools` in `brain-rs/server/src/llm.rs` (Ollama, Claude, router;
`to_ollama_messages`, `read_ollama_tools`, `read_claude_tools`); fixture `llm_tools.json` (25 cases)
replays exactly; P-TOOLWIRE-01…04 (Lean `ToolWire.lean`, proptest, a live differential through
`noesis-brain-replay`'s `tools` mode).

**5b. The loop and the trigger.** `ToolRunner` and `_run_tool_cycle` in Rust over an abstract tool
set, pinned by `ticks_tools.json`: a Nous past curiosity 0.6 with a scripted model and scripted
tools (identical answers on both engines), tick by tick. Hooks PreToolUse/PostToolUse wired in.
Properties: at most 6 model turns; a blocked tool never runs; one cycle at a time; the trigger.

*Built 2026-12-02.* `brain-rs/server/src/tool_loop.rs`: `ToolSet` (the tools a Nous may use),
`run_tools` (the loop, with PreToolUse/PostToolUse) and the cycle, started first among the mind's
steps after the rest gate. Fixture `ticks_tools.json` (5 Nous × 560 ticks); P-TOOLLOOP-01…04 (TLA+
`ToolCycle.tla`, Lean `ToolCycle.lean`, proptest, a live differential with stand-in tools through the
replay program). Not "one cycle at a time": Python has no such guard (only the 50-tick cooldown), so
neither has Rust.

**5c. `noesis-tools` as an MCP server** in the Brain's Python package, run by the Rust Brain through
`NOUS_UV`; the differential test runs both Brains with real `web_fetch` against a local page and
`run_code` when Docker is present. Then decision 3 (Rust as the default engine) can be put to the
operator with no known behavioural difference left for a local Nous.

*Operator decision 2026-12-02:* **Automatic** — the app sets the tools up by itself for every Nous on
the Rust engine, downloading the signed Brain package once (over "only when I add it on the Connectors
screen").

*Built 2026-12-02.* `brain/src/noesis_brain/connectors/tools_server.py` (stdio JSON-RPC, standard
library and the Brain's own registry); `brain-rs/server/src/builtin_tools.rs` (`NOUS_TOOLS`, the
connector's tools under their plain names through the MCP hub's gate and journal); the app installs the
Brain package for either engine and gives the Rust Brain `NOUS_TOOLS`, restarting it once installed.
P-TOOLCONN-01…03 (Lean `ToolConn.lean`, proptest with the echo connector, a live differential with the
real tools offline) and P-BRAINENG-01 restated. The release that carries `connectors/` is made by CI
when this merges (`brain-release.yml`); a Brain installed before it has no connector, so the Rust Brain
logs "the tools connector did not start" and runs without tools until the app updates the Brain.

## 5. Verification

Class A (behaviour over time: a cycle spans model turns and ticks; tools are an outside effect).
TLA+ (the loop's turns, blocking hooks, one cycle at a time, down servers), Lean (the trigger, the
turn bound, the memory cut), proptest on the real code, the live Python-vs-Rust differential.
