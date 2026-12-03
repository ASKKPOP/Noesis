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
    let app = Arc::new(App { brain: Arc::new(brain), secret: launch.secret });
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
    if let Err(e) = axum::serve(listener, router(app)).with_graceful_shutdown(shutdown).await {
        eprintln!("[Brain] server stopped: {e}");
        std::process::exit(1);
    }
}
