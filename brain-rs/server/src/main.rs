//! `noesis-brain`: one Nous's Brain, serving the Mac app (on 127.0.0.1 unless `BRAIN_HTTP_HOST` says otherwise).

use std::sync::Arc;

use noesis_brain_server::brain::Brain;
use noesis_brain_server::env::launch;
use noesis_brain_server::http::{router, App};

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
    let brain = match Brain::open(&launch.settings) {
        Ok(brain) => brain,
        Err(why) => {
            eprintln!("[Brain] cannot start: {why}");
            std::process::exit(1);
        }
    };
    let name = brain.nous.psyche.name.clone();
    let brain = Arc::new(brain);
    // The Nous's hooks (D-MIND-11): only with a home folder that holds a valid hooks.json.
    if let Some(home) = &launch.nous_home {
        if brain.start_hooks(home) {
            eprintln!("[Brain:{name}] hooks loaded from {}", home.join("hooks.json").display());
        }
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
    let app = Arc::new(App { brain, secret: launch.secret, streaming: Default::default() });
    // The Nous's own clock (D-MIND-10): the only clock a Rust Brain has, since it never joins a Grid.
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
    let shutdown = async {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
    };
    let served = axum::serve(listener, router(app.clone())).with_graceful_shutdown(shutdown).await;
    app.brain.close_hooks().await; // stopping the Brain stops every hook still running
    if let Some(tools) = builtin {
        tools.close().await;
    }
    if let Err(e) = served {
        eprintln!("[Brain] server stopped: {e}");
        std::process::exit(1);
    }
}
