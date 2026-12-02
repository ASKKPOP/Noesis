# NOUS.md and skills — design (2026-12-02)

Piece 3 of 6 of the Claude Code–shaped Brain (clock → hooks → **NOUS.md + skills** → MCP → helpers + board →
compaction). Owner decisions as for hooks (D-MIND-11): Claude Code's architecture, per Nous on the owner's
machine, behind the `NOUS_HOME` switch, frozen prompts added to and never edited.

**Built in the Rust core** (owner 2026-12-02: "Rust first", hybrid; "rebuild in Rust" for this piece): the
pure rules in `brain-rs/src/skills.rs`, the file reading and the `Skill` tool in `brain-rs/server/src/home.rs`.
There is no Python version, so this spec is the contract (no parity fixture); the Rust tick loop and chat turn
(port piece P4) call it. Where this document says "handler" read "the Rust Brain's prompt assembly".

## 1. What Claude Code does, and the Nous's version

| Claude Code | Nous |
|---|---|
| `CLAUDE.md` memory files, read at session start, put into the system prompt | `NOUS_HOME/NOUS.md`, read at Brain start, appended to every system prompt the Brain builds |
| `skills/<name>/SKILL.md` with frontmatter `name`, `description`; only those two are in context; the body is loaded when the model invokes the `Skill` tool | `NOUS_HOME/skills/<name>/SKILL.md`, same frontmatter; the list (name + description) is appended to every system prompt; the body enters a conversation only when the model calls the `Skill` tool in the Brain's tool loop |

## 2. Approaches

| | How | Trade-off | Chosen |
|-|-----|-----------|--------|
| A | Append a "home" layer after the frozen system prompt at each call site (`_with_home`); `Skill` tool in the tool-loop registry | Frozen builder and fixtures untouched (owner: add, don't edit); bodies load only in tool loops, where Claude Code loads them too | **Yes** |
| B | Add parameters to `build_system_prompt` | Edits a frozen contract; both Brains + fixture re-record | No (owner) |
| C | Put skill bodies into the decision/chat prompts | Breaks "body loaded on use"; context grows with every skill | No |

## 3. Design

- **The home layer.** `HomeContext` is read once at Brain start from `NOUS_HOME`: the `NOUS.md` text and the
  skills found. `BrainHandler._with_home(prompt)` returns `prompt` unchanged when there is no home context (so
  every recorded prompt stays byte-identical), else `prompt + "\n\n" + sections` in this order:
  1. `## Your NOUS.md (notes your owner keeps for you)` + the file, capped at 8,000 characters (a cut is marked
     `[… NOUS.md cut at 8,000 characters]`).
  2. `## Skills you can use` + one line per skill `- <name>: <description>`, sorted by name, then the line
     `Use one by calling the Skill tool with its name when you have tools; its instructions load then.`
  Applied to every system prompt the handler builds: chat, decision, economic, property, social, work, the
  research tool loop.
- **Skill files.** `skills/<name>/SKILL.md` starts with a `---` frontmatter block holding `name` (must equal the
  folder name; `[a-z0-9][a-z0-9-]{0,63}`) and `description` (1–500 characters, one line). A file that does not
  parse, a name that differs from its folder, or a duplicate is skipped and logged; the others still load. At
  most 100 skills; a body may be up to 20,000 characters (longer is cut, marked).
- **The `Skill` tool.** Registered in the tool loop's registry when the home has at least one skill:
  `Skill({"name": "<name>"})` returns that skill's body (the text after the frontmatter) plus a list of the other
  files in its folder. Unknown name → a tool error naming the available skills. It reads only from the skills
  found at start, never a path the model gives (no traversal, no symlink out of the home: resolved path must lie
  inside `NOUS_HOME/skills/<name>/`).
- **Not changed:** the frozen builders, parsers, routes, stores; the SQLite skills (learned skills) keep working
  as they do and are a different thing from these owner-written skill files.

## 4. Sophia

`brain/data/nous/sophia/NOUS.md` (who she is to her owner, how to work: careful, cite sources, write the wiki)
and two skills: `skills/research-notes/SKILL.md` (how to research a question with web_search/web_fetch and keep
notes) and `skills/weekly-review/SKILL.md` (how to review her goals and memories).

## 5. Verification (class A: the tool loop over time; the rest is pure)

- P-NOUSMD-01 Without a home (no `NOUS_HOME`, or no `NOUS.md` and no valid skill) every system prompt is
  byte-identical to the frozen builder's.
- P-NOUSMD-02 With a home, a system prompt is exactly the frozen prompt followed by the sections in the fixed
  order; `NOUS.md` is cut at 8,000 characters; the skill list holds exactly the valid skills' names and
  descriptions, sorted, and never a body.
- P-SKILLFILE-01 Loading never raises: each file is valid (kept whole) or skipped alone; names are unique and
  equal their folders; at most 100.
- P-SKILLFILE-02 A skill's body reaches the model only as the result of a `Skill` call naming it, and only that
  skill's body; an unknown name returns an error and no body.
- P-SKILLFILE-03 The `Skill` tool never reads outside `NOUS_HOME/skills/<name>/` (traversal, absolute paths,
  symlinks out are refused).

TLA+ `SkillLoad.tla`: bodies in a conversation over a sequence of tool calls (02); Lean `NousHome.lean`: the
prompt composition (NOUSMD-01/02) and name validity (SKILLFILE-01/03); Hypothesis on the real loader, handler and
ToolRunner with generated folders (including symlinks and `..`). Each leg broken once.
