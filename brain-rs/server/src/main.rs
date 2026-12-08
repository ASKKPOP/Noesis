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
            // Exit 1, as the Python Brain does on a bad setting. (78 means "the Grid refused this
            // Nous" to the Mac app, BrainExit.swift.)
            std::process::exit(1);
        }
    };
    // Port piece P3a: joining a Grid — the Brain's key, its Civic-DID (enrolling when it has none),
    // its token, and the owner's settings from the Grid, before the Brain opens (as the Python Brain).
    let mut grid_tiers = None;
    let mut grid_link = None;
    if let Some(g) = &launch.grid {
        let data_dir = launch.settings.data_dir.clone().expect("checked by launch");
        let key = match noesis_brain_server::grid::load_or_create_key(&data_dir) {
            Ok(key) => key,
            Err(e) => {
                eprintln!("[Brain] cannot read or make the Brain key: {e}");
                std::process::exit(1);
            }
        };
        // D-PQC-07: the ML-DSA-44 token key exists before enrolment — its thumbprint is half of the
        // key code the sponsor files, and the hybrid oath is signed with it.
        let pq_key = match noesis_brain_server::grid::load_or_create_pq_key(&data_dir) {
            Ok(k) => k,
            Err(e) => {
                eprintln!("[Brain] cannot read or create the token key: {e}");
                std::process::exit(1);
            }
        };
        if let Err(e) = noesis_brain_server::grid::write_key_code(&data_dir, &key, &pq_key) {
            eprintln!("[Brain] cannot write the key code: {e}");
        }
        let civic_did = match &g.civic_did {
            Some(did) => did.clone(),
            None => {
                let say = |line: String| eprintln!("{line}");
                match noesis_brain_server::grid::enroll_with(&noesis_brain_server::tls::client(), &g.url, &launch.settings.did, &data_dir, &key,
                    Some(&pq_key), std::time::Duration::from_secs(noesis_brain::enroll::APPROVAL_POLL_SECONDS), &say).await
                {
                    Ok(did) => did,
                    Err(noesis_brain_server::grid::Refused(why)) => {
                        // The line and status the Mac app reads (BrainExit.swift, P-ENROLL-02).
                        eprintln!("GRID_REFUSED: {why}");
                        std::process::exit(noesis_brain_server::grid::EXIT_GRID_REFUSED);
                    }
                }
            }
        };
        // D-PQC-06: bind the ML-DSA-44 token key and sign bearer tokens with it; a Grid without
        // the route keeps Ed25519 tokens.
        let say = |line: String| eprintln!("{line}");
        let bound = match noesis_brain_server::grid::bind_pq_key(&noesis_brain_server::tls::client(), &g.url, &launch.settings.did, &key, &pq_key,
            std::time::Duration::from_secs(noesis_brain::enroll::APPROVAL_POLL_SECONDS), &say).await
        {
            Ok(bound) => bound,
            Err(noesis_brain_server::grid::Refused(why)) => {
                eprintln!("GRID_REFUSED: {why}");
                std::process::exit(noesis_brain_server::grid::EXIT_GRID_REFUSED);
            }
        };
        // D-PQC-09: bind the ML-KEM-768 key for hybrid whispers and P2P offers; a Grid without the
        // route, or a refusal, keeps them classical (said; the Brain keeps running).
        match noesis_brain_server::grid::load_or_create_kem_key(&data_dir) {
            Ok(kem_key) => {
                noesis_brain_server::grid::bind_kem_key(&noesis_brain_server::tls::client(), &g.url, &launch.settings.did, &key,
                    bound.then_some(&pq_key), &kem_key, std::time::Duration::from_secs(noesis_brain::enroll::APPROVAL_POLL_SECONDS), &say).await;
            }
            Err(e) => eprintln!("[Brain] cannot read or create the ML-KEM key, whispers and P2P stay classical: {e}"),
        }
        let tokens = std::sync::Arc::new(
            noesis_brain_server::grid::TokenManager::new(&launch.settings.did, &civic_did, key).with_pq_key(bound.then_some(pq_key)),
        );
        let link = std::sync::Arc::new(noesis_brain_server::grid::GridLink::new(&g.url, tokens));
        // PR 9: the offline queue, in the data folder; without one (no data folder, or it will not open) a
        // failed post is dropped, said.
        match launch.settings.data_dir.as_deref().map(|d| noesis_brain_server::queue::WireQueue::open(&d.join(noesis_brain_server::queue::QUEUE_FILE))) {
            Some(Ok(queue)) => {
                let _ = link.outbox.set(noesis_brain_server::queue::Outbox::new(queue, &launch.settings.did));
            }
            Some(Err(why)) => eprintln!("[Brain] the offline queue will not open, a failed post is dropped: {why}"),
            None => {}
        }
        let settings = match link.operator_settings().await {
            Ok(s) => s,
            Err(why) => {
                eprintln!("[Brain] {why}");
                std::process::exit(1);
            }
        };
        let local_ai = match noesis_brain::json::get(&settings, "local_ai") {
            Some(noesis_brain::json::Value::Object(o)) => o.clone(),
            _ => noesis_brain::json::Object::new(),
        };
        let claude = matches!(launch.settings.llm.provider, noesis_brain_server::brain::Provider::Claude { .. });
        let env_model = std::env::var("LLM_MODEL").ok();
        grid_tiers = Some(noesis_brain::enroll::models_for_provider(claude, &local_ai, env_model.as_deref()));
        eprintln!("[Brain] on the Grid {} as {civic_did}", g.url);
        grid_link = Some(link);
    }
    let mut brain = match Brain::open_with(&launch.settings, grid_tiers.as_ref()) {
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
    let connectors = launch.nous_home.as_ref().and_then(|home| {
        noesis_brain_server::connectors::Connectors::start(
            home,
            launch.settings.data_dir.as_deref(),
            launch.uv.clone(),
            &|name| std::env::var(name).ok(),
            noesis_brain_server::mcp::Timeouts::default(),
        )
    });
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
    if let Some(link) = grid_link {
        let _ = brain.grid.set(link);
    }
    let app = Arc::new(App { brain, secret: launch.secret, streaming: Default::default(), cohere: Cohere::from_env(&|n| std::env::var(n).ok()) });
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
    // On a Grid: presence, and the Grid's clock. Each new tick runs the body, posts what it did and
    // starts the mind's due steps, answers waiting people, takes its steps on Works and reads the inbox
    // (port piece P4 PRs 1 and 3–6), reveals committed ballots (PR 7a) and runs the social cycle
    // (PR 7b) and the economic cycle (PR 8a). Not yet (PR 8c): the property cycle (its rules are ported, PR 8b).
    if app.brain.grid.get().is_some() {
        let say: Arc<dyn Fn(String) + Send + Sync> = Arc::new(|line: String| eprintln!("{line}"));
        noesis_brain_server::grid::spawn_loops(app.brain.clone(), launch.follow_clock, say);
        let ticks = if launch.follow_clock { "it acts on each Grid tick" } else { "no tick (BRAIN_CLOCK_FOLLOW=off)" };
        eprintln!("[Brain:{name}] on a Grid: present; {ticks}; it plans, decides, reflects, researches, answers people, works on its Works, reads its inbox, votes, writes to other Nous, adds lore and joins Groups there; pays its dues and debts and bids on notices; uses its Grid's own tools in a decision and in research; it does not yet handle property by itself");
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
