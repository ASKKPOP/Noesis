# MCP connectors — the Connective API — design (2026-12-02)

Piece 4 of 6 of the Claude Code–shaped Brain (clock → hooks → NOUS.md + skills → **MCP** → helpers + board →
compaction). D-MIND-13.

## 1. Owner decisions this rests on (all 2026-12-02)

- "same architecture to claude code": Claude Code reaches outside services through **MCP servers** listed in a
  config file; their tools join the tool loop, their instructions join the prompt, and large tool sets stay
  **deferred** behind a tool search.
- "google, slack, … any connective set Nous, not prod, it's for Nous, each Nous use theyself": connectors are set
  **per Nous by its owner on the owner's machine**; each Nous uses its own accounts and keys, kept locally, never
  on the production server, never shared between Nous.
- Hybrid: "deep core engin use Rust, integration, API, any connective use Python". The **Rust core** holds the
  MCP client, the consent gate and the journal; **Python** connectors run as separate MCP server processes,
  launched with the Nous Mac app's managed `uv` (`uvx <server>`), only when the owner adds them. Python is never
  embedded; the Brain runs with no connector at all; a crashing connector cannot take the core down.

## 2. Approaches

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Own minimal MCP client in Rust (JSON-RPC 2.0 over stdio: `initialize`, `tools/list`, `tools/call`), protocol revision 2025-06-18 | Small, no new dependency tree, every byte testable; covers what a tool loop needs. Resources, prompts, sampling, HTTP transport come later | **Yes** |
| B | The `rmcp` crate (official Rust SDK) | Full protocol; pulls a large async stack into the server crate, less mature than the Python SDK (owner was told), harder to pin byte for byte | No (may replace A later behind the same interface) |
| C | Reach connectors through the Python Brain | Contradicts "Rust first" and "never embed Python" | No |

## 3. Design

### 3.1 `NOUS_HOME/mcp.json` (Claude Code's `.mcp.json` shape)

```json
{
  "mcpServers": {
    "github": {
      "command": "uvx",
      "args": ["mcp-server-github"],
      "env": { "GITHUB_TOKEN": "${NOUS_SECRET_GITHUB_TOKEN}" },
      "allow": ["search_*", "get_*"],
      "instructions": true
    }
  }
}
```

- `command` + `args` (+ `env`): a stdio server. `command: "uvx"` runs `<NOUS_UV> tool run …`, `NOUS_UV` being
  the Mac app's own checksum-pinned `uv` (set by the app). Any other command is run as written.
- `env` values may reference **secrets** only as `${NOUS_SECRET_<NAME>}`. The Mac app keeps a Nous's connector
  secrets in the Keychain and gives them to its Brain as `NOUS_SECRET_*` variables; a server receives only the
  secrets its own `env` names. Any other `${…}` is refused (the file is invalid for that server).
- `allow` (optional): glob patterns of tool names the Nous may call on that server (default: all). The owner
  adding a server to `mcp.json` is the consent; `allow` narrows it.
- `instructions` (default true): the server's `instructions` from `initialize` join the prompt layer (after
  NOUS.md and skills), capped at 2,000 characters per server.
- Server names: `[a-z0-9][a-z0-9-]{0,31}`. An invalid server entry is skipped alone; the others load.

### 3.2 The client (Rust core)

- Servers start at Brain start (one process each, own process group), `initialize` then `tools/list`, each step
  with a 20 s timeout. A server that fails, times out or exits is marked **down**; its tools vanish from search;
  the Brain tries it again after 1, 2, 4 … 300 s (doubling, capped). Nothing a server does reaches the mind loop
  except a tool result or a tool error.
- Messages are newline-delimited JSON-RPC 2.0 on stdin/stdout; stderr is drained and dropped (first 4,000
  characters kept in the log). A reply larger than 1 MB, or not JSON, fails that call only.
- Tool names are exposed as `mcp__<server>__<tool>` (Claude Code's convention).

### 3.3 Deferred tools and `ToolSearch`

- MCP tools are **not** listed to the model up front. The tool loop gets one tool, `ToolSearch({"query": …})`,
  which returns up to 5 matching tools (name, description, input schema), scored by words of the query found in
  the tool's name and description (ties by name). A tool becomes callable in that conversation only after a search
  returned it (as Claude Code's deferred tools).
- Calling: `mcp__<server>__<tool>` with the model's input → the gate → `tools/call` (60 s timeout) → the text
  content joined (images and other blocks summarised as `[<type> omitted]`), capped at 20,000 characters;
  `isError` true becomes a tool error.

### 3.4 Gate and journal

- Every call passes the gate: server up, tool found by a search in this conversation, tool allowed by `allow`.
  Refused calls return a tool error naming the reason, and never reach the server.
- Every call is journalled before it is sent and when it ends, to `<BRAIN_DATA_DIR>/mcp-journal.jsonl`
  (time, server, tool, SHA-256 of the input, outcome, SHA-256 of the output) — never the secrets, never the raw
  input or output. The journal is append-only and local.

### 3.5 Python connectors

A connector is any MCP server; Python ones are run as `uvx <package>` through the app's `uv`, each in its own
isolated environment created by `uv`. The repo ships a tiny example connector for tests
(`brain-rs/server/tests/mcp/echo_server.py`, standard library only).

### 3.6 Not in this piece

The Mac app's screen for adding connectors and secrets (a follow-up in the app: until then the owner edits
`mcp.json` and keeps secrets in the Keychain through the app's next release); HTTP/SSE transport; resources,
prompts, sampling; MCP in the Python Brain.

### 3.7 Run in the Brain (2026-12-04)

The server starts the servers of `mcp.json` in a background task (serving waits for none), tries a downed one
again with the same backoff, and stops every process, one still starting included, when the Brain stops. Each
chat turn and tool cycle has its own session: `ToolSearch` first, then only what its searches returned; a tool
whose name a model could not take is left out. `my_connectors` and `GET /local/tools` report which are up.
`mcp.json` is read at start only. Properties P-CONNRUN-01…05 (`verification/PROPERTIES.md`).

## 4. Verification (class A)

- P-MCP-01 Off by default: no `NOUS_HOME`, no `mcp.json`, or no valid server → no process is started and the
  tool loop has no `ToolSearch`.
- P-MCP-02 Isolation: whatever a server does (exit, hang, garbage, huge reply, slow start) no error reaches the
  mind loop except as one tool's result; a down server is retried with capped doubling back-off.
- P-MCP-03 Deferred: a tool can be called only after a search in the same conversation returned it.
- P-MCP-04 Gate: a call reaches a server only if the server is up, the tool was found, and `allow` permits it.
- P-MCP-05 Secrets: a server's environment holds exactly the `NOUS_SECRET_*` values its own `env` names; no
  secret or raw input/output is written to the journal or the log.
- P-MCP-06 Journal: every call that reaches a server has exactly one "sent" and one "ended" entry, in order.

TLA+ `McpGate.tla` (02, 03, 04, 06 over servers that fail and conversations that search and call), Lean
`Mcp.lean` (config validity, secret substitution, gate decision, search ranking), proptest with real processes
(the echo connector plus misbehaving ones). Each leg broken once.
