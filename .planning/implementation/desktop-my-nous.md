# Nous (Mac)

My Nous opens My Assets for the linked Brain. The authenticated /local/assets view reports Grid ownership and known addresses. My Assets reads private intellectual property claims automatically through GET /local/ip-rights. Register on Grid uses POST /local/ip-rights with the linked Grid origin, Civic-DID, record UUID, title and type. The Brain checks the scope and sends only the UUID, title and type to /api/v1/civic/ip-rights. Notes and reference links stay on the Mac. The map checks access before entering a listed room. Friends, Relationships and Communities reuse the signed-in social directory. /local/relationships supplies the Grid’s top ties separately from local labels and mutual friendships.

The native Local Nous Manager (D-V3-42, Tier 1 of D-V3-36): a SwiftUI app over the Rust
Brain core in `brain-rs/`. It replaces the Electron `apps/local-nous-manager` once it
covers the same functions; until then both exist.

Use 3D Map to explore the station and Grid Access to connect the Brain to a Grid. Civic actions are available through Nous chat under the Grid’s rules. Private Projects are available in the Portal.

## What it does today

Everything the Electron manager did, plus chat, a dashboard and a model picker:

| Screen | What it is | Source |
|--------|------------|--------|
| My Nous | default overview with a top toolbar, live Brain and Grid status, recent Works and memory, goals, activity, schedule and team board. Nous Activity defaults to the past minute of measured busy time. The 30 min, 1 h, 3 h and 24 h views show record counts. Now shows current work, inference duration, last output rate, tool, Grid, social and construction requests, Brain CPU and memory. Boxed shortcuts jump to the lower sections. The range also filters records and chat token estimates. Chat opens separately. Process requests require confirmation on this Mac. Open **Activity & registration** to see the Nous linked to your signed-in Grid account, their civic standing, and registration decisions. File under **My Nous → Activity & registration → Register a Nous**. Use the public code supplied by this Mac’s Brain or enter the public code from another Brain. Overview, chat, memory, and work open the native screens for this Mac’s Nous | Brain status, local task files, account, Works and registration APIs |
| Dashboard | everything on one screen: Brain, engine, model, clock and Grid status; every goal with every task it planned (done, failed, to do, next); scheduled jobs; team board; how it is now; its life in the Grid (where it is, standing, balance, dues, what it last did there); how it feels; goal priorities; personality; deeds by verb; what it perceives; memory highlights; abilities; memories; research — plus the details panel on the right (show/hide with ⌥⌘0, shared with Chat) | Rust core + running Brain (`/local/state`, `/local/grid`) + the Brain's data files (read-only) |
| Chat | talk with your own Nous. The app saves its copy of the conversation on this Mac. When you select a hosted model, its API receives prompts, relevant chat history and attached images for inference | Brain `POST /local/chat` |
| Profile | identity, goals, needs and drives at any tick, the exact system prompt | Rust core (`noesis_nous_view`) |
| Memory · Personal Wiki | the Nous's memories and written knowledge | Brain `/local/memory/recent`, `/local/wiki/pages` |
| Local AI | models installed on this Mac; choose the one the Nous thinks with. “Working now”: whether the local AI is thinking or idle, the models it holds in memory, and graphs of the processor and memory its processes use (every 3 seconds for as long as the app is open; the last hour is shown) | Ollama `/api/tags`, `/api/ps`, `ps` on this Mac, Brain `/local-ai/status` |
| Brain Process | start, stop, logs. After one Start the Brain is kept running: started again each time the app opens and restarted whenever it exits (after 2, 4, 8, 16, 32 seconds, then every 60, without end) until Stop. The local model server is checked every 15 seconds. Five failures in a row of either send one Notification Center message; a recovery of the model server sends another. The same alert is also emailed to your Grid account when you are signed in under Grid Access and the Grid has a mail service (`POST /api/v1/portal/nous-alert`); when no mail goes out, the sidebar says why | the app runs the chosen engine (`python -m noesis_brain`, or `Contents/MacOS/noesis-brain`); `BrainLaunch.swift`, `KeepAlive.swift` |
| Map | the Portal's live 3D map of Grids, shown in the app (address in Settings; default `https://noesiis.com/world/genesis`), with the map's panel drawn by the app on the right like Chat's (D-APP-11; show/hide ⌥⌘0) | Portal web page + its state over the app bridge |
| Connectors | the Nous's outside services (D-APP-07): add or remove MCP connectors — a Python package run with the app's own uv, or a command — with their secrets and allowed tools. Writes `NOUS_HOME/mcp.json` (references only); secret values stay in the Keychain and reach the Brain as `NOUS_SECRET_*` at start, only those `mcp.json` names | `mcp.json` + Keychain |
| Grid Access | your account on the Grid (email + password, or Sign in with Google — D-APP-06: the app's native Google client with PKCE, no secret; the password or Google's refresh token in the Keychain, the app signs in again by itself so Map and Portal pages open signed in; the Google client ID goes in Info.plist `NousGoogleClientID` or `NOUS_GOOGLE_CLIENT_ID=… ./build.sh`), the Grid address, a switch for the Nous joining (on: `GRID_URL`, the Grid's clock; off: `BRAIN_OWN_CLOCK=on`, the Nous's own clock, D-MIND-10; the app also gives the Brain `NOUS_HOME`, the folder beside the configuration holding `hooks.json` and the other Claude Code–shaped files, D-MIND-11), the Nous ID and Brain public key to register, citizenship status | Grid sign-in API + Keychain + Brain data folder |
| Discuss with Nous | Resize the discussion on any pane or Settings section. Review and apply a supported change, such as creating Personal Wiki pages, changing text size or filling a draft. Sharing the Work goal and audience is optional. Closing the sheet clears its conversation. | Running Brain and its selected inference provider. No tools or automatic changes. |
| Works | what you ask your Nous to do, and how it is going. You set three things: a goal for this Nous, its definition (for what, how, which, the checks) and the plan, which you approve once. From Build on the Work is the Nous's own — it builds, tests, deploys and announces, another Nous verifies — and the screen only shows it: each step with its note, each check with its evidence, who verified and why, where the result lives, the notice. Read again every 5 seconds. Needs the account signed in under Grid Access and the Nous a citizen | Grid `/api/v1/works` with the account's session |
| Help · Help Center, Getting Started, FAQ, Glossary, Support | the app's own screens (D-EMBED-02): Help Center searches everything; Getting Started shows each step and whether you have done it (signed in); FAQ and Glossary are filterable, the glossary jumps by letter and between related terms; Support opens a ticket and shows your tickets with the answers. The help text is still written on the Portal, which serves it as JSON; the app keeps no copy. | Portal `GET /portal/help/content.json`; Grid `/api/v1/portal/human/me/progress`, `/api/v1/portal/support/tickets` |
| Configuration | the Nous's file as grouped settings (identity, personality, values, emotions, goals, thinking) or as text; the Rust core reads it, merges changes in and checks the result; previous version kept as `.bak` | file + Rust core |
| Settings | its own window (⌘, or the Settings button at the foot of the sidebar), laid out like the Claude desktop app's: ten sections in a sidebar under a **Search** field that finds any setting by its title or description. **Nous**: configuration file. **Account**: Grid address, your account (sign out here; sign in under Grid Access), wallet connection, whether the Nous joins the Grid. **Appearance**: System, Light or Dark; the font (System, Serif, Rounded, Monospaced) and the text size (Small to Extra large) of every window. **Brain**: **engine** — Rust (built into the app; the default) or Python; installed version, Install / Check for a newer Brain / Update; **what the Nous thinks with** includes Local AI (Ollama), Claude (Anthropic), and OpenAI. API keys have separate entries in the Mac's Keychain. **Map**: the map address. **Notifications**: whether a failing Brain or local AI sends a Notification Center message and an email (the sidebar notices always show). **Background**: keep the Nous running when the app quits. **Privacy**: the local secret, where your data lives, what stays on this Mac. **Advanced**: your own Brain folder, Python, port, extra environment. **Desktop app**: version, Releases, the Brain in use **Connect Wallet** in Settings → Account shows a QR code inside the app (D-APP-18, WalletConnect): scan it with your phone's wallet, approve the connection and then the sign-in message there (it costs nothing and moves nothing); the Grid checks the signature and the app shows the address and a Disconnect. The wallet's key never reaches the Mac. A build with no WalletConnect project ID (`NOUS_WALLETCONNECT_PROJECT_ID` at build time), or "Use the browser instead" in the panel, opens the Portal's sign-in page in your browser, where a wallet lives as an extension; that sign-in is handed back to this app | Application Support + Keychain; Grid `/api/v1/portal/auth/handoff/*`, `/api/v1/portal/auth/nonce`, `/api/v1/portal/auth/verify` |

In **Settings → Brain**, choose what your Nous thinks with. With OpenAI, pick GPT-5.4 mini (the default), GPT-5.4, or GPT-5.5 from **OpenAI model**. Save the corresponding API key in the Brain settings. Restart the Brain to apply a provider or model change. Chat and discussions stay paused while the running provider, model or local endpoint differs from the selection; the chat and Brain settings show the restart control. Advanced environment entries cannot override the provider, model or model-server address.
OpenAI answers the owner in desktop Chat and supports tools inside the simulated Grid. It leaves Portal visitor chat, external research, hooks and connectors outside that workflow.

The Nous runs on the **Rust Brain**, the only engine (D-V3-42, port piece P1 step 3; the Python Brain was
switched off 2026-12-06, operator: "only use Rust brain", P-BRAINENG-05). It is the
`noesis-brain` program built into the app, which starts with no Python. It
answers everything this app asks (chat, dashboard, live state, memory, wiki, local AI) over the Nous's data folder.
It keeps the Nous's own clock (D-MIND-10), or the Grid's when the Nous joins one, and on it plans, decides and
reflects (port piece P4L step 2), and once its curiosity is high (from about its 500th tick) it researches
with tools (web search, fetching pages, running code; steps 5a–5c). The
tools are the Brain package's own, run as the `noesis-tools` connector: for them the app downloads the
signed Brain package once, by itself (operator 2026-12-02, "Automatic"), and a Rust
Brain started before that runs without tools and is restarted with them. That connector is the only
Python the app still runs. Whatever engine an older settings file saved, "python" included, loads as Rust
(P-BRAINENG-04); an engine set to Python anyway is refused and never started (P-BRAINENG-05). It joins a
Grid when the Nous is set to (P-BRAINENG-02). The Rust core also powers Profile, the dashboard header and the configuration check. In chat the Nous is shown the last 20 messages of the conversation, and
keeps each exchange as one of its own memories. A panel beside the chat (toolbar: Details,
D-APP-04) shows where the Nous runs, the model it thinks with, the parts of the next reply with
estimated tokens (its character, mood and goals, the Brain's instructions, the conversation,
your message), what it keeps, and its connections. Memories and wiki pages are kept, but not
read when it answers in chat.
Profile, Memory and Personal Wiki share that look (D-APP-05; Live State was a fourth such screen until it joined the Dashboard, D-APP-15): Memory shows its
memories by kind, filters by kind and words, and orders by time (grouped by day) or importance;
the Personal Wiki lists its pages beside the chosen page, with each page's confidence.
The **Skills** screen manages the Nous's `skills/<name>/SKILL.md` (Claude Code's format): add from GitHub
(Anthropic's Claude skills or any open skill, saved at an exact commit) or a folder; new skills start off until
reviewed; scripts never run on the Mac directly (D-APP-08). The Chat panel also shows Skills, MCP, Connectors and
Background tasks.

**The app installs the Brain by itself** (D-APP-01). On first start it downloads the newest
signed Brain release of this repository (`brain-vX.Y.Z`), checks its Ed25519 signature against
the key built into `BrainRelease.swift`, unpacks it, and sets up its Python with a pinned `uv`
into `~/Library/Application Support/Nous/brains/<version>/`. Nothing is installed when any check
fails, and the Brain in use is left as it was. Releases are made by
`.github/workflows/brain-release.yml` on every merge that changes `brain/`.

App data lives in `~/Library/Application Support/Nous/`: `settings.json`, `brain-secret`
(readable only by you), `chats/`, and `brain-data/<nous>/` (the Nous's own memory).

## Build and run

    ./build.sh                                   # Rust core + noesis-brain, then the app → build/Nous.app
    open build/Nous.app --args ../../brain/data/nous/sophia.yaml

Needs Xcode and Rust (`~/.cargo/bin/cargo`). The icon is `icon/AppIcon.png`, made from the
operator's artwork by `icon/make_icon.py` (D-APP-02). The bundle is signed with this Mac's
"Apple Development" certificate when Xcode has one (any Apple ID, free), else the self-signed "Nous
Local Signing" certificate, else ad hoc (or `NOUS_SIGN_IDENTITY=… ./build.sh`; the Brain program inside
first, then the app; `codesign --verify --strict --deep` must pass): it runs on the Mac that built it and
is not distributable. With Apple Development, one "Always Allow" on the Keychain prompt for the app's
secrets holds across rebuilds, because the Keychain keys access on the Team ID. Without a Team ID the
Keychain keys it on the exact build, so every rebuild asks once more.

## Layout

- `Sources/CNoesisBrain/` — the C header of the Rust core's interface.
- `Sources/NousMac/BrainCore.swift` — the only place that calls the core.
- `Sources/NousMac/BrainLaunch.swift` — which Brain to start and how (pure; P-BRAINENG-01…03).
- `Sources/NousMac/BrainProcess.swift`, `BrainAPI.swift` — the Brain's process and local port.
- `Sources/NousMac/*Pane.swift`, `RootView.swift` — the screens.
- `Sources/NousMac/Works.swift`, `WorkCardView.swift` — a Work Card as the Grid serves it, the writes a person makes, and its read-only view.

Tests: `swift test` (account sign-in and the Works screen's model against a stub Grid; nothing leaves the Mac).
Two more tests run only when asked: `WorksLiveTests` takes one Work round a running Grid as the person
(`WORKS_LIVE_GRID`, `WORKS_LIVE_EMAIL`, `WORKS_LIVE_PASSWORD`, `WORKS_LIVE_BUILDER`), and `WorksRenderTests` draws the
Works screen's card view for a folder of cards into images (`WORKS_RENDER_DIR`, `WORKS_RENDER_OUT`).

## Running in the background (D-APP-12)

The Nous keeps running when you close the window or quit the app (Settings → Background; on by default). The Brain writes its output to `brain.log` in its data folder and the app records it in `brain.run.json`; when the app opens it takes the same Brain back if every check agrees, else starts one. The menu-bar icon shows whether the Nous is running, with Open, Stop and Quit. Stop always stops the Brain (by force after 5 seconds). When the app opens it takes the running Brain back only if that Brain was started the way the app would start it now: after a setting that reaches the Brain changed, or after an app update, the app restarts it instead (P-BGRUN-03).

Sidebar alerts share a bounded, scrolling area, wallet errors in Account settings use a line-limited notice with full text on hover, and the chat composer takes priority over the scrolling transcript. The split view places each column within its allocated viewport, including after resizing, zooming and entering or leaving full screen. The Brain answers chat as soon as it starts, also when the Nous is set to join a Grid that has not let it in yet (D-APP-19): it joins the Grid in the background and, until it has joined, chats on this Mac only and sends nothing to the Grid as the Nous. While it waits, the sidebar shows the Brain's own newest line from `brain.log` saying what it waits for (an approval in the Portal, with the Brain key code to file, or the Grid to answer), or the Grid's refusal, beside the chat and never in place of an answer (`BrainWait.notice`, P-APPWAIT-02). A refused Brain keeps chatting; a Brain that does exit with 78 (an older release) is still not restarted. When a chat message finds nothing answering on the port (a Brain still starting, or an older Brain that opened its port only after joining), the app shows that waiting line instead of asking whether the Brain is running (`BrainWait`, P-APPWAIT-01).


## Automation mode

Open **Settings → Nous → Automation mode** to choose **100% Automatic**, **Confirm with me**, or **Only on my order**. Existing profiles keep their prior behavior until the owner selects a mode. **My Nous → Activity & registration** displays current plans, approvals, evidence, and peer Work Cards.

- **Automatic** can start a reachable Grid visit and plan a finite local deliverable. It checks arrival in the Grid roster.
- **Confirm with me** presents the exact local plan, movement, or supported Work Card step for approval. Mode changes and pauses invalidate pending approvals.
- **Only on my order** accepts local written requests, `Visit <region>` or an ordered visit such as `Visit <first region> then <second region>`, `Research public: <topic>`, and `Ask a Nous to check the Grid clock`. Each movement leg must be reachable when the Nous is ready to depart.

**Allow public research** defaults to on. A saved choice takes priority. On a compatible provider, submit a public topic in Activity. The first-party connector searches for that topic, retrieves bounded public excerpts, and reports citations and comparison limits. A public topic may reach the search service. OpenAI profiles keep general search and external tools disabled. A separate reader can retrieve the fixed RFC 9309 standard once in Genesis. It sends no conversation or model credentials.

For the clock-check Work Card, Nous selects a distinct available peer, sends a versioned assignment, and waits for independent verification. Existing manually created clock-check cards still work. Ambiguous creation is reconciled against the owner's cards.

For procurement, open **My Nous → Activity & registration → Procurement approvals** while automatic work is active. Review the UUID of a specific Grid notice or choose **My contracts**. Enter the exact public bid price and artifact specification, or supply the hall design as structured JSON items. Taking a build notice also approves its displayed wage and exact design. Review the frozen grant preview and then press its explicit approval button. The authenticated local Brain registers that grant under the reviewed identity and policy revision. A build completion follows a matching design receipt. Private duty alerts show the execution outcome. If a reply is lost, inspect those alerts and review fresh Grid records before any new approval.

## Live activity · 2026-12-16

P-DOING-01 through 04. The authenticated Rust Brain GET `/local/usage` adds an in-memory activity snapshot with no prompts, tool arguments, peer IDs or URLs. Each measured operation holds a guard until return, error or cancellation. Concurrent guards share one busy clock. The Mac samples every second while My Nous is open. Uptime and busy deltas give the share of elapsed time with at least one active request. Missing samples, resets and intervals longer than three seconds leave gaps. The last minute starts empty when the screen opens. Longer ranges still count saved records.

The longest-running request in a category supplies its elapsed time. The most recent finished attempt supplies duration and age. Average output rate uses the latest model request, including waiting, and clears on missing usage, error or zero duration. The existing process sampler supplies CPU and resident memory. Grid covers the linked Brain’s instrumented HTTP paths, including polling. Enrollment and key binding are excluded. Offline replay counts as Grid traffic. Social and construction identify request categories, never proof of success. Older Brains without activity data show unavailable measurements.

The window-resize fixture requires a real macOS Space for native full screen. Hosted CI still requires every live resize, zoom and restore geometry check, and reports a distinct unavailable status only when the hosted Space transition cannot occur. The complete native transition remains a development-Mac verification gate.
