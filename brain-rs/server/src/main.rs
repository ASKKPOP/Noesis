//! `noesis-brain`: one Nous's Brain, serving the Mac app (on 127.0.0.1 unless `BRAIN_HTTP_HOST` says otherwise).

use std::sync::Arc;

use noesis_brain_server::brain::Brain;
use noesis_brain_server::env::launch;
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;

#[tokio::main]
async fn main() {
    let launch = match launch(|name| std::env::var(name).ok()) {
        Ok(launch) => launch,
        Err(why) => {
            eprintln!("[Brain] {why}");
            // Exit 1, as the Python Brain does on a bad setting. (78 meant "the Grid refused this Nous" to the
            // Mac app, BrainExit.swift; since D-APP-19 a refusal ends joining only and the Brain keeps chatting.)
            std::process::exit(1);
        }
    };
    // D-APP-19 ("Nous is local AI engine, always must be chat with user"): the Brain opens as it does with no
    // Grid, on the launch's own models, and answers chat at once; joining the Grid (port piece P3a) runs in
    // the background below and attaches the Grid when it completes.
    let mut brain = match Brain::open_automatic(&launch.settings) {
        Ok(brain) => brain,
        Err(why) => {
            eprintln!("[Brain] cannot start: {why}");
            std::process::exit(1);
        }
    };
    let name = brain.nous.psyche.name.clone();
    // The context window (D-MIND-15): sent to a local model as `num_ctx`; long conversations are compacted to it.
    if let Some(bad) = &launch.context_bad {
        eprintln!("[Brain:{name}] NOUS_CONTEXT_TOKENS={bad:?} is not a whole number from {} to {}: using {}",
            noesis_brain::compact::CONTEXT_TOKENS_MIN, noesis_brain::compact::CONTEXT_TOKENS_MAX, noesis_brain::compact::DEFAULT_CONTEXT_TOKENS);
    }
    brain.llm.set_context(launch.context_tokens);
    match brain.llm.window() {
        Some(window) => eprintln!("[Brain:{name}] context window {window} tokens; long conversations are compacted"),
        None => eprintln!("[Brain:{name}] context window off (NOUS_CONTEXT_TOKENS=0): nothing is compacted"),
    }
    let brain = Arc::new(brain);
    // The Nous's hooks (D-MIND-11): only with a home folder that holds a valid hooks.json.
    if let Some(home) = &launch.nous_home {
        let _ = brain.nous_home.set(home.clone());
        // NOUS.md and the skill files (D-MIND-12), read once now; a change is read at the next start.
        let found = noesis_brain_server::home::load_home(Some(home));
        if !found.is_empty() {
            let md = if noesis_brain::pytext::strip(&found.nous_md).is_empty() { "no NOUS.md" } else { "NOUS.md" };
            eprintln!("[Brain:{name}] home: {md}, {} skill(s) from {}", found.skills.len(), home.display());
        }
        let _ = brain.home.set(found);
        // The helpers (D-MIND-14), read once now: only with a valid agents/*.md; their board is board.jsonl.
        if let Some(team) = noesis_brain_server::board::Team::open_with_helpers(home, launch.settings.data_dir.as_deref()) {
            let names: Vec<String> = team.helpers().iter().map(|a| a.name.clone()).collect();
            eprintln!("[Brain:{name}] helpers: {} (the owner's chat can run them; board of {} entries)", names.join(", "), team.board().entries().len());
            let _ = brain.team.set(std::sync::Mutex::new(team));
        }
        if brain.start_hooks(home) {
            eprintln!("[Brain:{name}] hooks loaded from {}", home.join("hooks.json").display());
        }
    }
    // The owner's connectors (D-MIND-13): started in the background, serving waits for none.
    let connectors = if brain.allows_external_extensions() {
        launch.nous_home.as_ref().and_then(|home| {
            noesis_brain_server::connectors::Connectors::start(
                home,
                launch.settings.data_dir.as_deref(),
                launch.uv.clone(),
                &|name| std::env::var(name).ok(),
                noesis_brain_server::mcp::Timeouts::default(),
            )
        })
    } else {
        None
    };
    if let Some(c) = &connectors {
        eprintln!("[Brain:{name}] starting connectors: {}", c.names().join(", "));
        let _ = brain.connectors.set(c.clone());
    }
    // The built-in research tools (P4L step 5c): a separate process the app names in NOUS_TOOLS.
    let mut builtin = None;
    if let Some(server) = launch.tools.clone() {
        let home = launch.nous_home.clone().or_else(|| launch.settings.data_dir.clone()).unwrap_or_else(std::env::temp_dir);
        match noesis_brain_server::builtin_tools::BuiltinTools::start(server, &home, launch.settings.data_dir.as_deref(), launch.uv.clone()).await {
            Some(tools) => {
                let tools = Arc::new(tools);
                eprintln!("[Brain:{name}] tools: {}", tools.specs_names().join(", "));
                let set: Arc<dyn noesis_brain_server::tool_loop::ToolSet> = tools.clone();
                let _ = brain.tools.set(set);
                builtin = Some(tools);
            }
            None => eprintln!("[Brain:{name}] the tools connector did not start: no tool cycle"),
        }
    }
    let app = Arc::new(App { brain, secret: launch.secret.clone(), streaming: Default::default(), cohere: Cohere::from_env(&|n| std::env::var(n).ok()) });
    // The Nous's own clock (D-MIND-10), off a Grid only (on a Grid the Grid is the only clock).
    if launch.own_clock {
        let period = launch.clock_period;
        eprintln!("[Brain:{name}] own clock on: a tick every {period} s");
        tokio::spawn(noesis_brain_server::clock::run(app.clone(), launch.settings.data_dir.clone(), period));
    }
    let listener = match tokio::net::TcpListener::bind((launch.host.as_str(), launch.port)).await {
        Ok(listener) => listener,
        Err(e) => {
            eprintln!("[Brain] cannot listen on {}:{}: {e}", launch.host, launch.port);
            std::process::exit(1);
        }
    };
    eprintln!("[Brain:{name}] Rust Brain listening on {}:{}", launch.host, launch.port);
    // On a Grid: joining in the background (D-APP-19); once joined, presence, and the Grid's clock. Each new
    // tick runs the body, posts what it did and starts the mind's due steps, answers waiting people, takes its
    // steps on Works and reads the inbox (port piece P4 PRs 1 and 3–6), reveals committed ballots (PR 7a) and
    // runs the social cycle (PR 7b) and the economic cycle (PR 8a). Not yet (PR 8c): the property cycle (its
    // rules are ported, PR 8b). A refusal ends joining only: the Brain keeps answering chat (P-CHATFIRST-03).
    if launch.grid.is_some() {
        let say: Arc<dyn Fn(String) + Send + Sync> = Arc::new(|line: String| eprintln!("{line}"));
        let poll = std::time::Duration::from_secs(noesis_brain::enroll::APPROVAL_POLL_SECONDS);
        noesis_brain_server::grid::spawn_join(app.brain.clone(), launch.clone(), std::env::var("LLM_MODEL").ok(), poll, say);
    }
    let shutdown = async {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
    };
    let served = axum::serve(listener, router(app.clone())).with_graceful_shutdown(shutdown).await;
    app.brain.close_hooks().await; // stopping the Brain stops every hook still running
    if let Some(tools) = builtin {
        tools.close().await;
    }
    if let Some(c) = connectors {
        c.close().await;
    }
    if let Err(e) = served {
        eprintln!("[Brain] server stopped: {e}");
        std::process::exit(1);
    }
}
