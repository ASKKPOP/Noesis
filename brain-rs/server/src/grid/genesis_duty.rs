//! P-GOPS-03. A founder can advise the manager about a live queue. It cannot act on it.
use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tokio::time::{sleep, timeout};

use super::{GridLink, REQUEST_TIMEOUT};
use crate::brain::Brain;
use crate::llm::Options;

const PATH: &str = "/api/v1/civic/operations";
const COOLDOWN: Duration = Duration::from_secs(15 * 60);

#[derive(Deserialize)]
pub struct Check {
    check_id: String,
    open_registrations: u64,
    open_inspections: u64,
    open_tickets: u64,
    paused: bool,
}

#[derive(Default)]
pub struct Priority {
    last: Option<(Instant, Vec<&'static str>, &'static str)>,
}

impl Priority {
    /// Only queue names reach the model. Even an unavailable or malformed answer uses the
    /// inference allowance, so a changing queue cannot trigger a paid call every minute.
    pub async fn focus<F: Future<Output = Option<String>>>(
        &mut self, check: &Check, now: Instant, infer: impl FnOnce(String) -> F,
    ) -> &'static str {
        let mut open = Vec::new();
        if check.open_registrations > 0 { open.push("registrations"); }
        if check.open_inspections > 0 { open.push("inspections"); }
        if check.open_tickets > 0 { open.push("support"); }
        if check.paused { open.push("clock"); }
        match open.as_slice() {
            [] => return "idle",
            [only] => return only,
            _ => {}
        }
        if let Some((at, previous, focus)) = &self.last {
            if now.duration_since(*at) < COOLDOWN {
                return if previous == &open { focus } else { "hold" };
            }
        }
        let answer = infer(open.join(", ")).await;
        let label = answer.as_deref().unwrap_or_default().trim();
        let focus = open.iter().copied().find(|candidate| *candidate == label).unwrap_or("hold");
        self.last = Some((now, open, focus));
        focus
    }
}

async fn advise(brain: &Brain, role: &str, labels: String) -> Option<String> {
    let prompt = format!("Simulated Grid {role}. Recommend a priority for the human manager. \
        Reply with exactly one available label ({labels}) or hold to abstain.");
    let options = Options {
        temperature: 0.0, max_tokens: 16, think: Some(false), ..Options::default()
    };
    let span = brain.router().usage.activity.begin(crate::activity::Kind::Inference);
    let call = brain.router().primary.generate(&prompt, &options);
    let reply = timeout(Duration::from_secs(15), call).await.ok()?.ok()?;
    span.reply(&reply.usage);
    match reply.text {
        noesis_brain::json::Value::Str(s) => Some(s),
        _ => None,
    }
}

enum Outcome {
    Skipped,
    Failed(&'static str),
    Acknowledged,
}

async fn check_once(
    brain: &Brain, link: &GridLink, role: &str, client: &reqwest::Client, priority: &mut Priority,
) -> Outcome {
    let Some(revision) = brain.autonomy.started() else { return Outcome::Skipped };
    let url = format!("{}{PATH}", link.base_url);
    let mut result = link.get_with_client(client, &url).await;
    if matches!(result, Err(_) | Ok((408 | 500..=599, _))) && brain.autonomy.current(revision) {
        result = link.get_with_client(client, &url).await;
    }
    let Ok((200, body)) = result else { return Outcome::Failed("cannot read queues") };
    let Some(check) = serde_json::from_str::<Check>(&body).ok().filter(|c| !c.check_id.trim().is_empty())
        else { return Outcome::Failed("invalid check") };
    if !brain.autonomy.current(revision) { return Outcome::Skipped; }
    let focus = priority.focus(&check, Instant::now(), |labels| advise(brain, role, labels)).await;
    if !brain.autonomy.current(revision) {
        // Keep the cost limit even when a pause invalidates the recommendation.
        if let Some((_, open, _)) = &mut priority.last { open.clear(); }
        return Outcome::Skipped;
    }
    // Never retry or enqueue a report. Only the Grid can confirm a fresh check.
    let _grid = link.activity.begin(crate::activity::Kind::Grid);
    let response = client.post(url).bearer_auth(link.tokens.token())
        .header("content-type", "application/json")
        .body(serde_json::json!({"check_id": check.check_id, "focus": focus}).to_string())
        .timeout(REQUEST_TIMEOUT).send().await;
    if let Ok(response) = response {
        if response.status() == reqwest::StatusCode::OK {
            let body = response.text().await.unwrap_or_default();
            if serde_json::from_str::<serde_json::Value>(&body).is_ok_and(|v| v["ok"] == true) {
                return Outcome::Acknowledged;
            }
        }
    }
    Outcome::Failed("report not acknowledged")
}

pub(super) fn spawn(brain: &Arc<Brain>, link: &Arc<GridLink>, say: Arc<dyn Fn(String) + Send + Sync>) {
    if !brain.grid_name.eq_ignore_ascii_case("genesis") || link.tokens.existence_did != brain.did {
        return;
    }
    let role = match brain.did.as_str() {
        "did:noesis:sophia" => "assessment of service needs",
        "did:noesis:hermes" => "coordination of blocked services",
        "did:noesis:themis" => "review of oversight needs",
        _ => return,
    };
    let (brain, link) = (brain.clone(), link.clone());
    tokio::spawn(async move {
        let Ok(client) = crate::tls::client_builder().redirect(reqwest::redirect::Policy::none()).build() else {
            say("[Brain] Genesis duty client unavailable".into());
            return;
        };
        let mut priority = Priority::default();
        let mut failed = false;
        loop {
            match check_once(&brain, &link, role, &client, &mut priority).await {
                Outcome::Failed(reason) if !failed => {
                    failed = true;
                    say(format!("[Brain] Genesis duty: {reason}"));
                }
                Outcome::Acknowledged if failed => {
                    failed = false;
                    say("[Brain] Genesis duty reports acknowledged again".into());
                }
                _ => {}
            }
            sleep(Duration::from_secs(60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autonomy::Change;
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::TokenManager;
    use axum::extract::Request;
    use axum::http::StatusCode;

    #[tokio::test]
    async fn owner_pause_cancels_dispatch_and_rejected_reports_are_not_retried() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let brain = Arc::new(Brain::open_automatic(&Settings {
            yaml: "identity: {name: Sophia}\ntelos: {earn_money: false}\n".into(),
            did: "did:noesis:sophia".into(), grid_name: "Genesis".into(), location: "Agora".into(),
            data_dir: None, llm: LlmSettings {
                provider: Provider::Ollama { host: url.clone() }, model: "qwen3:4b".into(),
            },
        }).unwrap());
        let tokens = TokenManager::new(&brain.did, "did:civic:noesis:sophia", noesis_brain::enroll::key_from_seed(&[8; 32]));
        let link = GridLink::new(&url, Arc::new(tokens));
        let pause = |brain: &Brain, revision, paused| {
            assert!(brain.autonomy.change(Change {
                did: brain.did.clone(), revision, paused: Some(paused), mode: None, approve: None, decline: None,
            }, 0));
        };
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let owner = brain.clone();
        let app = axum::Router::new().fallback(move |r: Request| {
            let owner = owner.clone();
            let tx = tx.clone();
            async move {
                let path = r.uri().path();
                tx.send(format!("{} {path}", r.method())).unwrap();
                match (r.method().as_str(), path) {
                    ("GET", PATH) => (StatusCode::OK, r#"{"check_id":"a","open_registrations":1,"open_inspections":1,"open_tickets":0,"paused":false}"#),
                    ("POST", "/api/chat") => {
                        if owner.autonomy.started() == Some(0) { pause(&owner, 0, true); }
                        (StatusCode::OK, r#"{"message":{"content":"registrations"}}"#)
                    }
                    ("POST", PATH) => (StatusCode::SERVICE_UNAVAILABLE, r#"{"ok":true}"#),
                    _ => panic!("unexpected path"),
                }
            }
        });
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut priority = Priority::default();
        for _ in 0..2 {
            assert!(matches!(check_once(&brain, &link, "assessment", &link.client, &mut priority).await, Outcome::Skipped));
        }
        assert_eq!(rx.try_recv().unwrap(), format!("GET {PATH}"));
        assert_eq!(rx.try_recv().unwrap(), "POST /api/chat");
        assert!(rx.try_recv().is_err());
        pause(&brain, 1, false);
        assert!(matches!(check_once(&brain, &link, "assessment", &link.client, &mut priority).await, Outcome::Failed(_)));
        assert_eq!(rx.try_recv().unwrap(), format!("GET {PATH}"));
        assert_eq!(rx.try_recv().unwrap(), format!("POST {PATH}"));
        assert!(rx.try_recv().is_err());
        server.abort();
    }
}
