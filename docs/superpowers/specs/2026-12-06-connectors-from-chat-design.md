# Connectors from chat — design (2026-12-06)

The owner can add or remove a Nous's connectors from chat. This closes the last gap of step 04 of the
chat control plan (D-MIND-16: "Connectors are not changed from chat"). Both Brains behave alike, byte for
byte; the Mac app does the writing, as it does for `my_settings_set` (P-CHATSET-01/02).

## Why this shape

`mcp.json` and the Keychain belong to the app (D-APP-07, P-CONNAPP-01…04). A Brain never holds a secret
value, and a chat transcript is kept as memory, so **no secret value ever passes through chat**: the Nous
names the secret *variables* a connector needs and the owner types the values in the app's own sheet.
The Brain only asks; the owner's exact words confirm; the app applies and restarts the Brain, because
connectors are read at Brain start (P-CONNRUN-01).

| Option | Why not |
|--------|---------|
| The Brain writes `mcp.json` itself | The app owns the file and the Keychain; two writers; the Brain would still need the app for secret values |
| Secret values typed in chat | Kept in the Nous's memory and the chat journal input; against D-MIND-13 |
| One tool with an `action` field | The other own tools are one verb each (`goal_add`, `goal_drop`) |

## The tools (stream turn only, both Brains)

Offered exactly when the turn is a stream (where `my_settings_set` is), after `my_settings_set`, in this
order. Not offered on a plain `POST /local/chat`. `GET /local/tools` lists them with the other stream tools.

### `my_connector_add`

Description (exact):

```
Ask your human to add a connector to an outside service for you: a Python package run with the app's uv, or a command. Name the secrets it needs as variable names only; your human types their values in the app. Nothing changes unless they say yes.
```

Input schema (`_schema` / `schema`, `additionalProperties: false`, required `["name"]`):

| property | schema |
|----------|--------|
| `name` | `{"type": "string", "maxLength": 32}` |
| `package` | `{"type": "string", "maxLength": 100}` |
| `command` | `{"type": "string", "maxLength": 200}` |
| `args` | `{"type": "array", "maxItems": 20, "items": {"type": "string", "maxLength": 200}}` |
| `secrets` | `{"type": "array", "maxItems": 10, "items": {"type": "string", "maxLength": 64}}` |
| `allow` | `{"type": "array", "maxItems": 20, "items": {"type": "string", "maxLength": 64}}` |

Property order in the schema: name, package, command, args, secrets, allow.

Constants (same names in Python `tools/own.py` and Rust `own_tools.rs`):

```
CONNECTOR_NAME        = [a-z0-9][a-z0-9-]{0,31}      (exists in both already)
SECRET_VARIABLE       = [A-Z_][A-Z0-9_]{0,63}
CONNECTOR_PACKAGE_MAX = 100
CONNECTOR_COMMAND_MAX = 200
CONNECTOR_ARGS_MAX    = 20
CONNECTOR_SECRETS_MAX = 10
CONNECTOR_ALLOW_MAX   = 20
CONNECTOR_PATTERN_MAX = 64
```

A "field" below is the existing rule: a `str` whose `strip()` is non-empty and whose raw length (code
points) is at most `max`; the stripped value is kept. "Given" means the key is present and not `null`.

Validation, in this order; the first failure is the refusal (Python `ValueError(text)`, Rust `Err(text)`):

1. `name` is a `str` matching `CONNECTOR_NAME`, else
   `name must be 1-32 lowercase letters, digits or dashes, starting with a letter or digit`
2. `name` is not already a key of `mcpServers` in `NOUS_HOME/mcp.json` (any entry, valid or not), else
   `you already have a connector named {name}`
3. exactly one of `package`, `command` is given, else `give a Python package or a command, not both`
4. the given one is a field: `package` with `CONNECTOR_PACKAGE_MAX`, else
   `package must be a non-blank text of at most 100 characters`; `command` with `CONNECTOR_COMMAND_MAX`,
   else `command must be a non-blank text of at most 200 characters`
5. `args`: if given with `package` → `args go with a command`; if given with `command` it is a list of at
   most `CONNECTOR_ARGS_MAX` items, each a field with `CONNECTOR_COMMAND_MAX` (kept stripped), else
   `args must be at most 20 texts of at most 200 characters`; not given → `[]`
6. `secrets`: not given → `[]`; else a list of at most `CONNECTOR_SECRETS_MAX` `str` items each matching
   `SECRET_VARIABLE`, with no item twice, else
   `secrets must be at most 10 different variable names: capitals, digits and _ only, starting with a capital or _`
7. `allow`: not given → `[]`; else a list of at most `CONNECTOR_ALLOW_MAX` items, each a field with
   `CONNECTOR_PATTERN_MAX` (kept stripped), with no stripped item twice, else
   `allow must be at most 20 different tool-name patterns of at most 64 characters`

The connector names of the file: a new helper `connector_names(home)` in both Brains — the keys of
`mcpServers`, sorted; `[]` without the file, without `mcpServers` being an object, or on any read error.
(`configured_connectors` keeps its meaning: names with a valid name and a command.)

On success nothing changes: the tool calls `propose` with the change and the question, and answers
`Asked. Your human's answer comes in their next message; stop here.` (the same text as `my_settings_set`).

The question (exact):

```
run_said     = "Python package {package}"            when a package
             = "command {command}"                   when a command with no args
             = "command {command} {arg1} {arg2} …"   args joined by one space
secrets_said = ""                                                    no secrets
             = " You type its secret in the app: {s1}."             one secret
             = " You type its secrets in the app: {s1}, {s2}, …."   joined by ", "
allow_said   = ""                                                    no allow
             = " It may use only these tools: {a1}, {a2}, …."      joined by ", "
question     = "Add the connector {name} ({run_said}) for me?{secrets_said}{allow_said} Your Brain restarts to apply it."
```

### `my_connector_remove`

Description (exact):

```
Ask your human to remove one of your connectors (by its name from my_connectors). Its secrets go with it. Nothing changes unless they say yes.
```

Input schema: `{"name": {"type": "string", "maxLength": 32}}`, required `["name"]`.

Validation: `name` is a `str` that is a key of `mcpServers` (`connector_names(home)`), else
`you have no connector with that name`. Then `propose` with the question

```
Remove my connector {name}? Its secrets go with it. Your Brain restarts to apply it.
```

and the same `Asked. …` answer.

## Asking and confirming

The `propose` callback is the existing one in shape: it records the pending change and calls
`ask(question, ["Yes, change it", "No"])`, which ends the turn. One pending slot per Brain: a connector
ask replaces a pending setting and a setting ask replaces a pending connector (Python keeps two fields,
`_pending_setting` and `_pending_connector`, at most one set; Rust `pending_setting` and
`pending_connector` the same). Every chat turn takes both (clears them) first, as today.

The next turn, **if it is a stream and its text is exactly `Yes, change it`** and a connector change is
pending: no model is called, `_last_chat_actions` is `[]`, one event is sent, the exchange is recorded as a
memory exactly as the setting path does (`chat::memory_content` / `My human told me: …`), and the reply is
returned. Any other next turn drops the pending change and runs as usual.

Event, one JSON line on the stream, keys in this order:

```
add:    {"type": "connector", "action": "add", "name": "github", "package": "mcp-server-github", "command": null, "args": [], "secrets": ["GITHUB_TOKEN"], "allow": []}
        (a command: "package": null, "command": "/usr/local/bin/x", "args": ["--stdio"])
remove: {"type": "connector", "action": "remove", "name": "github"}
```

Reply text: `I asked the app to add the connector {name}.` / `I asked the app to remove the connector {name}.`

## The Mac app

`ChatEvent` gains `.connector(ChatConnector.Change)` parsed from a `"connector"` line (`action`, `name`,
`package`, `command`, `args`, `secrets`, `allow`). A pure `ChatConnector.apply(doc, change)` decides:

- **add**: build `Connectors.Connector(name, run: package → .python(package:), else .command(command, args:), secrets: variables → Connectors.Secret(variable, secretName(server: name, variable:)), allow)`. If
  `Connectors.problem(c, existing: Connectors.list(doc).map(\.name))` says why → refused with that text.
  With no secrets → `.written(Connectors.adding(c, to: doc), deleteSecrets: [])`. With secrets →
  `.needsSecrets(c)`: the app opens its Add connector sheet prefilled (name, run, secret variables, allow;
  the value fields empty); the owner types the values and clicks Add, which saves as the pane does today.
- **remove**: the name is not a listed connector → refused `You have no connector named “{name}”.`; else
  `.written(Connectors.removing(name, from: doc), deleteSecrets: Connectors.secretsToDelete(removing: name, from: doc))`.

After `.written` the app writes `mcp.json`, deletes the listed secrets, shows one line in the chat
(`Added the connector {name}.` / `Removed the connector {name}.`) and restarts a running Brain, as
`applyChatSetting` does. A refusal is shown as a `.problem` chat message and changes nothing. Nothing is
written for `.needsSecrets` until the owner finishes the sheet.

## Properties

| ID | Property |
|----|----------|
| P-CHATCONN-01 | A chat can only ask for a connector change: `my_connector_add` and `my_connector_remove` are offered on a stream turn only, take exactly a valid input (above), change nothing themselves and ask the owner; a `connector` event is sent only on a stream turn whose message is exactly “Yes, change it” and whose previous chat turn asked about that very change; it carries the change unchanged, once, with no model call — from both Brains alike. |
| P-CHATCONN-02 | No secret value passes through chat: the tools take secret *variable names* only (`[A-Z_][A-Z0-9_]{0,63}`, each once), refuse anything else, and the event carries exactly those names; the question names them too, never a value. |
| P-CHATCONN-03 | The Mac app applies a confirmed connector change only to a connector its own screen could save (a valid new name, a package or a command; for a removal a listed name); an add with secrets is written only once the owner has typed every value in the app; a removal deletes exactly that connector's own secrets (P-CONNAPP-04); otherwise nothing changes and the app says why. |

Legs: TLA+ `verification/tla/ChatConnector.tla`, Lean `verification/lean/Verification/ChatConnector.lean`,
property tests `brain/test/test_chat_connector_properties.py` (01, 02), `brain-rs/server/tests/chat_connector_properties.rs`
(01, 02), `apps/nous-mac/Tests/NousMacTests/ChatConnectorTests.swift` (03); parity scenario
`off_grid_stream_connector` in `brain/parity/fixtures/grid_chat.json`, replayed by `grid_chat_parity.rs`.
