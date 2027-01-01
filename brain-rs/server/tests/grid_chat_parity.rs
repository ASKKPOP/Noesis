//! Chat on a Grid (port piece P3b, D-MIND-16) is the Python Brain's: every scenario of
//! `brain/parity/fixtures/grid_chat.json` — the Rust Brain, on the same scripted server (the model
//! and the Grid), answers every request as Python answered it, sends the model and the Grid exactly
//! what Python sent apart from the desktop chat guidance, and leaves the same memories, goals and reminders.

mod desktop_chat_fixture;
mod stub;

use std::sync::Arc;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use noesis_brain::enroll;
use noesis_brain::identity::nous_did;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::env::llm_settings;
use noesis_brain_server::grid::{GridLink, TokenManager};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use noesis_brain_server::journal::JOURNAL_FILE;
use noesis_brain_server::llm::ToolSpec;
use noesis_brain_server::tool_loop::{FixedTools, ToolSet};
use noesis_brain::json::Value;
use rusqlite::Connection;
use serde_json::{json, Value as J};
use desktop_chat_fixture::desktop_chat_requests;
use stub::{from_json, mask_now, Stub};
use tower::ServiceExt;

fn fixture() -> J {
    let path = format!("{}/../../brain/parity/fixtures/grid_chat.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap()
}

fn request(req: &J) -> Request<Body> {
    let body = req["body"].as_str().unwrap_or("").as_bytes().to_vec();
    Request::builder()
        .method(req["method"].as_str().unwrap())
        .uri(req["path"].as_str().unwrap())
        .header("X-Brain-Secret", req["secret"].as_str().unwrap())
        .header("Content-Type", req["content_type"].as_str().unwrap())
        .header("Content-Length", body.len())
        .body(Body::from(body))
        .unwrap()
}

/// A journal line's time as the fixture writes it, after checking its form (UTC, `isoformat()`).
fn mask_time(line: &str) -> String {
    let rest = line.strip_prefix("{\"time\": \"").expect("time first");
    let (time, tail) = rest.split_once('"').expect("a closed string");
    assert!((time.len() == 25 || time.len() == 32) && time.ends_with("+00:00") && &time[10..11] == "T", "{time}");
    format!("{{\"time\": \"<now>\"{tail}")
}

#[tokio::test]
async fn chat_on_a_grid_is_python_s() {
    noesis_brain_server::stage0_policy::hold_open_for_tests();
    let doc = fixture();
    let secret = doc["secret"].as_str().unwrap();
    let seed_hex = doc["seed_hex"].as_str().unwrap();
    let mut seed = [0u8; 32];
    for (i, b) in seed.iter_mut().enumerate() {
        *b = u8::from_str_radix(&seed_hex[2 * i..2 * i + 2], 16).unwrap();
    }
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let stub = Stub::start(&scenario["script"]).await;
        let env = &scenario["env"];
        let get = |k: &str| env[k].as_str().map(|v| v.replace("{stub}", &stub.url));
        let tmp = tempfile::tempdir().unwrap();
        let settings = Settings {
            yaml: scenario["yaml"].as_str().unwrap().to_string(),
            did: nous_did(scenario["nous_name"].as_str().unwrap(), None).unwrap(),
            grid_name: "genesis".into(),
            location: "Agora Central".into(),
            data_dir: Some(tmp.path().join("brain-data")),
            llm: llm_settings(&get).unwrap(),
        };
        assert_eq!(settings.did, scenario["did"].as_str().unwrap());
        let brain = Arc::new(Brain::open(&settings).unwrap());
        if scenario["research"].is_object() {
            // The built-in research tools, stood in as the Python recording did (owner 2026-12-06).
            let research = &scenario["research"];
            let specs: Vec<ToolSpec> = research["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| ToolSpec { name: t["name"].as_str().unwrap().into(), description: t["description"].as_str().unwrap().into(), input_schema: from_json(&t["input_schema"]) })
                .collect();
            let Value::Object(answers) = from_json(&research["answers"]) else { panic!("answers") };
            let tools: Arc<dyn ToolSet> = Arc::new(FixedTools { specs, answers });
            assert!(brain.tools.set(tools).is_ok());
        }
        if let Some(mcp) = scenario["mcp_json"].as_str() {
            let home = tmp.path().join("home");
            std::fs::create_dir_all(&home).unwrap();
            std::fs::write(home.join("mcp.json"), mcp).unwrap();
            brain.nous_home.set(home).unwrap();
        }
        if scenario["off_grid"].as_bool().unwrap() {
            // Off a Grid (owner 2026-12-04): no link; the tick is the Brain's own.
            brain.lock_mind().last_tick_seen = Some(scenario["tick"].as_i64().unwrap());
        } else {
            let tokens = Arc::new(TokenManager::new(&settings.did, scenario["civic_did"].as_str().unwrap(), enroll::key_from_seed(&seed)));
            let link = Arc::new(GridLink::new(&stub.url, tokens));
            link.tick.store(scenario["tick"].as_i64().unwrap(), std::sync::atomic::Ordering::SeqCst);
            let _ = brain.grid.set(link);
        }
        let app = router(Arc::new(App { brain: brain.clone(), secret: secret.to_string(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
        for req in scenario["requests"].as_array().unwrap() {
            let response = app.clone().oneshot(request(req)).await.unwrap();
            assert_eq!(response.status().as_u16(), req["status"].as_u64().unwrap() as u16, "{name}");
            let body = String::from_utf8(response.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
            assert_eq!(mask_now(&body).replace(&stub.url, "{stub}"), req["response"].as_str().unwrap(), "{name}: the answer");
            checked += 1;
        }
        let sent = J::Array(stub.sent());
        let want = desktop_chat_requests(&scenario["sent"]);
        for (i, (a, b)) in sent.as_array().unwrap().iter().zip(want.as_array().unwrap()).enumerate() {
            assert_eq!(a, b, "{name}: request {i} to the stand-in server");
        }
        assert_eq!(sent.as_array().unwrap().len(), want.as_array().unwrap().len(), "{name}: how many requests");
        let conn = Connection::open(tmp.path().join("brain-data").join("nous.db")).unwrap();
        let mut stmt = conn.prepare("SELECT * FROM memories ORDER BY rowid").unwrap();
        let rows: Vec<J> = stmt
            .query_map([], |r| {
                Ok(json!([r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, f64>(3)?,
                    r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, i64>(6)?, mask_now(&r.get::<_, String>(7)?)]))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(J::Array(rows), scenario["memories"]["rows"], "{name}: the memories kept");
        let goals: Vec<J> = brain.lock_telos().goals.iter().map(|g| json!({"description": g.description, "horizon": g.goal_type.as_str(), "status": g.status.as_str()})).collect();
        assert_eq!(J::Array(goals), scenario["goals"], "{name}: the goals");
        let reminders: Vec<J> = brain.lock_mind().reminders.pending().iter().map(|r| json!({"id": r.id, "note": r.note, "due_tick": r.due_tick})).collect();
        assert_eq!(J::Array(reminders), scenario["reminders"], "{name}: the reminders");
        // the chat's journal, line for line (no file where no tool ran)
        let journal = std::fs::read_to_string(tmp.path().join("brain-data").join(JOURNAL_FILE)).ok().map(|text| {
            assert!(text.ends_with('\n'), "{name}: the journal ends with a newline");
            J::Array(text.lines().map(|l| J::String(mask_time(l))).collect())
        });
        assert_eq!(journal.unwrap_or(J::Null), scenario["journal"], "{name}: the journal");
    }
    assert!(checked >= 8, "only {checked} requests replayed");
}
