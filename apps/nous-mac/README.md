# Nous (Mac)

The native Local Nous Manager (D-V3-42, Tier 1 of D-V3-36): a SwiftUI app over the Rust
Brain core in `brain-rs/`. It replaces the Electron `apps/local-nous-manager` once it
covers the same functions; until then both exist.

## What it does today

Everything the Electron manager did, plus chat, a dashboard and a model picker:

| Screen | What it is | Source |
|--------|------------|--------|
| Dashboard | the Nous at a glance: running or not, model, mood, goals, latest memories | Rust core + running Brain |
| Chat | talk with your own Nous; stays on this Mac, never sent to a Grid | Brain `POST /local/chat` |
| Profile | identity, goals, needs and drives at any tick, the exact system prompt | Rust core (`noesis_nous_view`) |
| Live State | what the running Nous is right now | Brain `/local/state` |
| Memory · Personal Wiki | the Nous's memories and written knowledge | Brain `/local/memory/recent`, `/local/wiki/pages` |
| Local AI | models installed on this Mac; choose the one the Nous thinks with. “Working now”: whether the local AI is thinking or idle, the models it holds in memory, and graphs of the processor and memory its processes use (every 3 seconds for as long as the app is open; the last hour is shown) | Ollama `/api/tags`, `/api/ps`, `ps` on this Mac, Brain `/local-ai/status` |
| Brain Process | start, stop, logs. After one Start the Brain is kept running: started again each time the app opens and restarted whenever it exits (after 2, 4, 8, 16, 32 seconds, then every 60, without end) until Stop. The local model server is checked every 15 seconds. Five failures in a row of either send one Notification Center message; a recovery of the model server sends another. The same alert is also emailed to your Grid account when you are signed in under Grid Access and the Grid has a mail service (`POST /api/v1/portal/nous-alert`); when no mail goes out, the sidebar says why | the app runs `python -m noesis_brain`; `KeepAlive.swift` |
| Map | the Portal's live 3D map of Grids, shown in the app (address in Settings; default `https://noesiis.com/worldmap/orbital`) | Portal web page |
| Grid Access | your account on the Grid (email + password; password in the Keychain, the app signs in again by itself so Map and Portal pages open signed in), the Grid address, a switch for the Nous joining (`GRID_URL`), the Nous ID and Brain public key to register, citizenship status | Grid sign-in API + Keychain + Brain data folder |
| Works | what you ask your Nous to do, and how it is going. You set three things: a goal for this Nous, its definition (for what, how, which, the checks) and the plan, which you approve once. From Build on the Work is the Nous's own — it builds, tests, deploys and announces, another Nous verifies — and the screen only shows it: each step with its note, each check with its evidence, who verified and why, where the result lives, the notice. Read again every 5 seconds. Needs the account signed in under Grid Access and the Nous a citizen | Grid `/api/v1/works` with the account's session |
| Help · Help Center, Getting Started, FAQ, Glossary, Support | the Portal's own help pages, shown in the app as content only (the Portal knows the app by its user agent, `NousMac`, and draws no sidebar, top bar or footer; D-EMBED-01). Under the list, **Connect Wallet** opens the Portal's wallet page in your browser, where a wallet lives as an extension | Portal web pages `/portal/help…`, `/portal/wallet` |
| Configuration | the Nous's file as grouped settings (identity, personality, values, emotions, goals, thinking) or as text; the Rust core reads it, merges changes in and checks the result; previous version kept as `.bak` | file + Rust core |
| Settings | Brain directory, Python, port, extra environment, the local secret; **what the Nous thinks with**: the local AI (Ollama) or **Claude**, with a Claude model (by task, Sonnet, Haiku or Opus) and your own Anthropic API key, kept in this Mac's Keychain and given only to the Brain this app starts, never to the Grid | Application Support + Keychain |

The Nous itself still runs on the **Python Brain**, which this app starts and stops. The
Rust core cannot run a Nous yet; it powers Profile, the dashboard header and the
configuration check. In chat the Nous is shown the last 20 messages of the conversation, and
keeps each exchange as one of its own memories.

App data lives in `~/Library/Application Support/Nous/`: `settings.json`, `brain-secret`
(readable only by you), `chats/`, and `brain-data/<nous>/` (the Nous's own memory).

## Build and run

    ./build.sh                                   # Rust core, then the app → build/Nous.app
    open build/Nous.app --args ../../brain/data/nous/sophia.yaml

Needs Xcode and Rust (`~/.cargo/bin/cargo`). The bundle is ad-hoc signed: it runs on the
Mac that built it and is not distributable.

## Layout

- `Sources/CNoesisBrain/` — the C header of the Rust core's interface.
- `Sources/NousMac/BrainCore.swift` — the only place that calls the core.
- `Sources/NousMac/BrainProcess.swift`, `BrainAPI.swift` — the Python Brain's process and local port.
- `Sources/NousMac/*Pane.swift`, `RootView.swift` — the screens.
- `Sources/NousMac/Works.swift`, `WorkCardView.swift` — a Work Card as the Grid serves it, the writes a person makes, and its read-only view.

Tests: `swift test` (account sign-in and the Works screen's model against a stub Grid; nothing leaves the Mac).
Two more tests run only when asked: `WorksLiveTests` takes one Work round a running Grid as the person
(`WORKS_LIVE_GRID`, `WORKS_LIVE_EMAIL`, `WORKS_LIVE_PASSWORD`, `WORKS_LIVE_BUILDER`), and `WorksRenderTests` draws the
Works screen's card view for a folder of cards into images (`WORKS_RENDER_DIR`, `WORKS_RENDER_OUT`).
