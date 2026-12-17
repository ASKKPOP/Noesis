//! Replays `brain/parity/fixtures/local_http.json` and `sqlite.json` against the Rust
//! Brain: each recorded data folder is rebuilt row for row, each recorded request is sent
//! to the router, and status, Content-Type, `Allow` and the body text must be exactly what
//! the Python Brain answered.

use std::sync::Arc;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use noesis_brain::identity::nous_did;
use noesis_brain_server::brain::{Brain, Settings};
use noesis_brain_server::http::{router, App};
use noesis_brain_server::transcribe::Cohere;
use noesis_brain_server::store::paths;
use rusqlite::types::Value as Sql;
use rusqlite::Connection;
use serde_json::Value as J;
use tower::ServiceExt;

fn fixture(name: &str) -> J {
    let path = format!("{}/../../brain/parity/fixtures/{name}.json", env!("CARGO_MANIFEST_DIR"));
    let doc: J = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(doc["fixture"], name);
    assert_eq!(doc["version"], 1);
    doc
}

fn sql(v: &J) -> Sql {
    match v {
        J::Null => Sql::Null,
        J::Number(n) if n.is_i64() => Sql::Integer(n.as_i64().unwrap()),
        J::Number(n) => Sql::Real(n.as_f64().unwrap()),
        J::String(s) => Sql::Text(s.clone()),
        other => panic!("unexpected stored value {other}"),
    }
}

/// Put the recorded rows back, as the Python stores wrote them.
fn restore(dir: &std::path::Path, data: &J) {
    for (file, tables) in data.as_object().unwrap() {
        let conn = Connection::open(dir.join(file)).unwrap();
        for (table, content) in tables.as_object().unwrap() {
            let columns: Vec<&str> = content["columns"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
            let marks = vec!["?"; columns.len()].join(", ");
            let insert = format!("INSERT INTO {table} ({}) VALUES ({marks})", columns.join(", "));
            for row in content["rows"].as_array().unwrap() {
                let values: Vec<Sql> = row.as_array().unwrap().iter().map(sql).collect();
                conn.execute(&insert, rusqlite::params_from_iter(values)).unwrap();
            }
        }
    }
}

fn settings(scenario: &J, dir: &std::path::Path) -> Settings {
    let env = &scenario["env"];
    let get = |k: &str| env[k].as_str().map(str::to_string);
    let name = scenario["nous_name"].as_str().unwrap();
    let did = nous_did(name, get("NOUS_DID").as_deref()).unwrap();
    assert_eq!(did, scenario["did"].as_str().unwrap(), "the Nous ID");
    Settings {
        yaml: scenario["yaml"].as_str().unwrap().to_string(),
        did,
        grid_name: get("GRID_NAME").unwrap_or_else(|| "genesis".into()),
        location: get("NOUS_REGION").unwrap_or_else(|| "Agora Central".into()),
        data_dir: scenario["data_dir"].as_bool().unwrap().then(|| dir.join("brain-data")),
        llm: Default::default(),
    }
}

#[tokio::test]
async fn every_recorded_request_is_answered_as_python_answered_it() {
    let doc = fixture("local_http");
    let secret = doc["secret"].as_str().unwrap();
    let mut checked = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let settings = settings(scenario, tmp.path());
        let brain = Brain::open(&settings).unwrap_or_else(|e| panic!("{name}: {e}"));
        if let Some(dir) = &settings.data_dir {
            restore(dir, &scenario["data"]);
        }
        let app = router(Arc::new(App { brain: Arc::new(brain), secret: secret.to_string(), streaming: Default::default(), cohere: Cohere::from_env(&|_| None) }));
        for req in scenario["requests"].as_array().unwrap() {
            let query = req["query"].as_str().map(|q| format!("?{q}")).unwrap_or_default();
            let uri = format!("{}{query}", req["path"].as_str().unwrap());
            let mut builder = Request::builder().method(req["method"].as_str().unwrap()).uri(&uri);
            if let Some(given) = req["secret"].as_str() {
                builder = builder.header("X-Brain-Secret", given);
            }
            let response = app.clone().oneshot(builder.body(Body::empty()).unwrap()).await.unwrap();
            let what = format!("{name}: {} {uri} (secret {:?})", req["method"], req["secret"]);
            // The one known difference (brain/parity/README.md): spaces after the secret are
            // not part of the header value for the Rust Brain (RFC 9110), but aiohttp keeps them.
            let given = req["secret"].as_str().unwrap_or("");
            if req["status"] == 401 && given != secret && given.trim_matches([' ', '\t']) == secret {
                assert_eq!(response.status().as_u16(), 200, "{what}: the trailing space is dropped");
                checked += 1;
                continue;
            }
            assert_eq!(response.status().as_u16(), req["status"].as_u64().unwrap() as u16, "{what}");
            let header = |h: &str| response.headers().get(h).map(|v| v.to_str().unwrap().to_string());
            assert_eq!(header("content-type").unwrap_or_default(), req["content_type"].as_str().unwrap(), "{what}");
            assert_eq!(header("allow"), req["allow"].as_str().map(str::to_string), "{what}");
            let body = String::from_utf8(response.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
            assert_eq!(body, req["body"].as_str().unwrap(), "{what}");
            checked += 1;
        }
    }
    assert!(checked >= 77, "only {checked} requests replayed");
}

#[test]
fn a_fresh_data_folder_has_exactly_the_python_schema() {
    let doc = fixture("sqlite");
    let did = doc["did"].as_str().unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("brain-data");
    let settings = Settings { yaml: "{}\n".into(), did: did.into(), grid_name: "genesis".into(), location: "x".into(), data_dir: Some(dir.clone()), llm: Default::default() };
    let _brain = Brain::open(&settings).unwrap();
    let files = paths(&dir, did);
    for (db, path) in doc["databases"].as_array().unwrap().iter().zip(files.iter()) {
        let conn = Connection::open(path).unwrap();
        let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
        assert_eq!(mode, db["journal_mode"].as_str().unwrap(), "{}", db["file"]);
        let mut stmt = conn.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").unwrap();
        let got: Vec<J> = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({"type": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?,
                    "tbl_name": r.get::<_, String>(2)?, "sql": r.get::<_, Option<String>>(3)?}))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(J::Array(got), db["schema"], "{}", db["file"]);
    }
}

#[test]
fn opening_a_folder_twice_changes_no_schema_and_no_row() {
    let doc = fixture("local_http");
    let scenario = doc["scenarios"].as_array().unwrap().iter().find(|s| s["name"] == "june_lived_in").unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let settings = settings(scenario, tmp.path());
    let dir = settings.data_dir.clone().unwrap();
    drop(Brain::open(&settings).unwrap());
    restore(&dir, &scenario["data"]);
    let dump = |dir: &std::path::Path| -> Vec<String> {
        paths(dir, &settings.did)
            .iter()
            .map(|p| {
                let conn = Connection::open(p).unwrap();
                let mut out = Vec::new();
                let mut stmt = conn.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").unwrap();
                let tables: Vec<(String, Option<String>)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(Result::unwrap).collect();
                for (name, sql) in tables {
                    out.push(format!("{name}: {sql:?}"));
                    if sql.as_deref().is_some_and(|s| s.starts_with("CREATE TABLE")) {
                        let mut rows = conn.prepare(&format!("SELECT * FROM \"{name}\"")).unwrap();
                        let n = rows.column_count();
                        let mut all: Vec<String> = rows
                            .query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get_ref(i).unwrap())).collect::<Vec<_>>().join("|")))
                            .unwrap()
                            .map(Result::unwrap)
                            .collect();
                        all.sort(); // shadow tables have no rowid to order by
                        out.extend(all);
                    }
                }
                out.join("\n")
            })
            .collect()
    };
    let before = dump(&dir);
    let brain = Brain::open(&settings).unwrap();
    brain.state().unwrap();
    drop(brain);
    assert_eq!(dump(&dir), before);
}

/// The launch settings read the environment as `create_brain_app_from_env` does; the address is
/// `BRAIN_HTTP_HOST` (stripped) or 127.0.0.1, as `http_host_from_env` (P-BRAINHOST-01).
#[test]
fn launch_reads_the_environment_like_the_python_brain() {
    use noesis_brain_server::env::launch;
    let tmp = tempfile::tempdir().unwrap();
    let config = tmp.path().join("n.yaml");
    std::fs::write(&config, "identity: {name: June}\n").unwrap();
    let base = |extra: &[(&str, &str)]| {
        // the extra settings come first, so they win over the defaults below
        let mut vars: Vec<(String, String)> = extra.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        vars.extend([
            ("BRAIN_HTTP_SECRET".to_string(), " s3cret ".to_string()),
            ("NOUS_CONFIG".to_string(), config.display().to_string()),
            ("NOUS_NAME".to_string(), "june".to_string()),
        ]);
        move |k: &str| vars.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone())
    };
    let l = launch(base(&[])).unwrap();
    assert_eq!((l.host.as_str(), l.port, l.secret.as_str()), ("127.0.0.1", 8090, "s3cret"));
    assert_eq!(l.settings.did, "did:noesis:nous:june");
    assert_eq!((l.settings.grid_name.as_str(), l.settings.location.as_str()), ("genesis", "Agora Central"));
    assert_eq!(launch(base(&[("BRAIN_HTTP_HOST", " 0.0.0.0 ")])).unwrap().host, "0.0.0.0");
    assert_eq!(launch(base(&[("BRAIN_HTTP_HOST", "  ")])).unwrap().host, "127.0.0.1");
    assert_eq!(launch(base(&[("NOUS_DID", "did:noesis:nous:x")])).unwrap().settings.did, "did:noesis:nous:x");
    // Port piece P3a: joining a Grid, checked as validate_grid_url checks it; the key needs a data dir.
    assert!(launch(base(&[("GRID_URL", "https://noesiis.com")])).is_err(), "no BRAIN_DATA_DIR for the key");
    let on = launch(base(&[("GRID_URL", "https://api.noesiis.com/"), ("BRAIN_DATA_DIR", "/tmp/x"), ("BRAIN_OWN_CLOCK", "on")])).unwrap();
    let g = on.grid.expect("on a Grid");
    assert_eq!((g.url.as_str(), g.civic_did), ("https://api.noesiis.com", None));
    assert!(!on.own_clock, "on a Grid the Grid is the only clock");
    assert!(launch(base(&[("GRID_URL", "http://api.noesiis.com"), ("BRAIN_DATA_DIR", "/tmp/x")])).is_err(), "https or wss only");
    assert!(launch(base(&[("GRID_URL", "https://"), ("BRAIN_DATA_DIR", "/tmp/x")])).is_err(), "a host is required");
    assert_eq!(launch(base(&[("GRID_URL", "  ")])).unwrap().grid, None);
    let given = launch(base(&[("GRID_URL", "wss://g.example"), ("BRAIN_DATA_DIR", "/tmp/x"), ("CIVIC_DID", " did:civic:x ")])).unwrap();
    assert_eq!(given.grid.unwrap().civic_did.as_deref(), Some("did:civic:x"));
    assert!(launch(base(&[("BRAIN_HTTP_SECRET", "  ")])).is_err());
    assert!(launch(base(&[("BRAIN_HTTP_PORT", "http")])).is_err());
}

#[tokio::test]
async fn autonomy_http_starts_automatic_and_reopens_pause_and_research() {
    let fixture = fixture("local_http");
    let tmp = tempfile::tempdir().unwrap();
    let mut settings = settings(&fixture["scenarios"][0], tmp.path());
    settings.data_dir = Some(tmp.path().to_path_buf());
    let did = settings.did.clone();
    let open = || router(Arc::new(App {
        brain: Arc::new(Brain::open_automatic(&settings).unwrap()),
        secret: "test-autonomy-secret".into(),
        streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    async fn call(
        app: &axum::Router, method: &str, path: &str, secret: &str, body: J,
    ) -> (u16, J) {
        let request = Request::builder().method(method).uri(path)
            .header("X-Brain-Secret", secret).body(Body::from(body.to_string())).unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(J::Null))
    }
    let app = open();
    let secret = "test-autonomy-secret";
    let path = "/local/autonomy";
    assert_eq!(call(&app, "GET", path, "wrong", J::Null).await.0, 401);
    let (status, before) = call(&app, "GET", path, secret, J::Null).await;
    assert_eq!(status, 200);
    assert_eq!(before["did"], did);
    assert_eq!(before["configured"], true);
    assert_eq!(before["mode"], "automatic");
    assert_eq!(before["revision"], 0);
    let invalid = serde_json::json!({"paused":true,"revision":0,"did":"other"});
    assert_eq!(call(&app, "POST", path, secret, invalid).await.0, 400);
    for mode in ["confirm", "orders"] {
        let change = serde_json::json!({"mode":mode,"revision":0,"did":did});
        assert_eq!(call(&app, "POST", path, secret, change).await.0, 409);
    }
    for key in ["approve", "decline"] {
        let mut change = serde_json::json!({"revision":0,"did":did});
        change[key] = serde_json::json!("legacy-proposal");
        assert_eq!(call(&app, "POST", path, secret, change).await.0, 409);
    }
    let order = serde_json::json!({"goal":"Visit the library","revision":0,"did":did});
    assert_eq!(call(&app, "POST", "/local/autonomy/order", secret, order).await.0, 410);
    let pause = serde_json::json!({"paused":true,"revision":0,"did":did});
    let (status, paused) = call(&app, "POST", path, secret, pause.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(paused["status"], "paused");
    assert_eq!(call(&app, "POST", path, secret, pause).await.0, 409);
    drop(app);
    let app = open();
    let (_, persisted) = call(&app, "GET", path, secret, J::Null).await;
    assert_eq!(persisted["mode"], "automatic");
    assert_eq!(persisted["paused"], true);
    assert_eq!(persisted["revision"], 1);
    let resume = serde_json::json!({"paused":false,"revision":1,"did":did});
    assert_eq!(call(&app, "POST", path, secret, resume).await.0, 200);

    let research = "/local/autonomy/research";
    let topic = "/local/autonomy/research-topic";
    let grant = |enabled, revision| serde_json::json!({ "did": did, "revision": revision, "enabled": enabled });
    let submit = |revision| serde_json::json!({ "did": did, "revision": revision, "topic": "Robots exclusion protocol" });
    assert_eq!(call(&app, "POST", research, "wrong", grant(true, 2)).await.0, 401);
    assert_eq!(call(&app, "POST", research, secret, grant(true, 1)).await.0, 409);
    let (code, enabled) = call(&app, "POST", research, secret, grant(true, 2)).await;
    assert_eq!(code, 200);
    assert_eq!(enabled["public_research"], true);
    assert_eq!(enabled["mode"], "automatic");
    let (code, queued) = call(&app, "POST", topic, secret, submit(3)).await;
    assert_eq!(code, 200);
    assert_eq!(queued["public_topic"], "Robots exclusion protocol");
    assert_eq!(queued["revision"], 4);
    drop(app);
    let app = open();
    let (_, queued) = call(&app, "GET", path, secret, J::Null).await;
    assert_eq!(queued["public_topic"], "Robots exclusion protocol");
    let (code, disabled) = call(&app, "POST", research, secret, grant(false, 4)).await;
    assert_eq!(code, 200);
    assert_eq!(disabled["public_research"], false);
    assert!(disabled["public_topic"].is_null());
    assert_eq!(call(&app, "POST", topic, secret, submit(5)).await.0, 409);
}

// The Mac reads aggregate activity through the existing private usage endpoint.
#[tokio::test]
async fn usage_tracks_the_active_router_and_requires_the_local_secret() {
    use noesis_brain_server::activity::Kind;
    let doc = fixture("local_http");
    let tmp = tempfile::tempdir().unwrap();
    let brain = Arc::new(Brain::open(&settings(&doc["scenarios"][0], tmp.path())).unwrap());
    let app = router(Arc::new(App {
        brain: brain.clone(), secret: "test".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = |secret: &str| Request::builder().uri("/local/usage")
        .header("X-Brain-Secret", secret).body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(request("")).await.unwrap().status(), 401);
    let span = brain.router().usage.activity.begin(Kind::Tools);
    let snapshot = |router: axum::Router| async move {
        let response = router.oneshot(request("test")).await.unwrap();
        assert_eq!(response.status(), 200);
        serde_json::from_slice::<J>(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
    };
    let during = snapshot(app.clone()).await;
    assert_eq!(during["activity"]["tools"]["active"], 1);
    assert_eq!(during["input"], 0);
    drop(span);
    let after = snapshot(app).await;
    assert_eq!(after["activity"]["tools"]["active"], 0);
    assert_eq!(after["activity"]["tools"]["finished"], 1);
    assert!(after["activity"]["inference"]["tokens_per_second"].is_null());
}

mod stub;

#[tokio::test]
async fn assets_require_local_secret_and_scope_to_linked_owner() {
    use noesis_brain::property::civic_did_hash;
    use noesis_brain_server::grid::{GridLink, TokenManager};
    use serde_json::json;
    let doc = fixture("local_http");
    let tmp = tempfile::tempdir().unwrap();
    let brain = Arc::new(Brain::open(&settings(&doc["scenarios"][0], tmp.path())).unwrap());
    let router_for = |secret: &str| router(Arc::new(App {
        brain: brain.clone(), secret: secret.into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = |method: &str, secret: &str| Request::builder().uri("/local/assets?did=other")
        .method(method).header("X-Brain-Secret", secret).body(Body::empty()).unwrap();
    let app = router_for("test");
    assert_eq!(router_for("").oneshot(request("GET", "")).await.unwrap().status(), 401);
    assert_eq!(app.clone().oneshot(request("GET", "wrong")).await.unwrap().status(), 401);
    assert_eq!(app.clone().oneshot(request("POST", "test")).await.unwrap().status(), 405);
    let snapshot = |router: axum::Router| async move {
        let response = router.oneshot(request("GET", "test")).await.unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["cache-control"], "no-store");
        serde_json::from_slice::<J>(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
    };
    assert_eq!(snapshot(app.clone()).await, json!({"joined": false}));
    let me = "did:civic:noesis:ce789501-7417-4476-8e76-26423d885c9e";
    let reply = |body: J| json!([{"body": body.to_string()}]);
    let stub = stub::Stub::start(&json!({
        "GET /api/v1/civic/parcels": reply(json!({"parcels": [
            {"id":"B-01", "owner_civic_did_hash":civic_did_hash(me),"status":"owned","crew_parcel":"B-01-d1",
             "ring":2, "sector":0, "level":1, "structure":{"type":"home","visibility":"allowlist"}},
            {"id":"other", "owner_civic_did_hash":civic_did_hash("other"),"status":"owned","structure":{"type":"shop"}}]})),
        "GET /api/v1/civic/parcels/B-01/interior": reply(json!({"parcel_id":"B-01", "interior":{"areas":[
            {"name":"Library","objects":[{"kind":"desk","class":"mirror","state":"private"}]}]}})),
        "GET /api/v1/orbital/objects": reply(json!({"objects":[{"owner_did":"treasury","builder_did":me,"object_id":"office"}]})),
        "GET /api/v1/economy/shops": reply(json!({"shops":[{"ownerDid":me,"name":"Books"},{"ownerDid":"other","name":"Other"}]})),
        "GET /api/v1/civic/account": reply(json!({"civic_did":me, "balance_wei":"123456789012345678901234"})),
        "GET /api/v1/civic/credit": reply(json!({"civic_did":"other", "credit_balance":"3"})),
        "GET /api/v1/civic/ious": [{"status":503, "body":"{\"owed_to_me\":[]}"}]
    })).await;
    let tokens = TokenManager::new("did:noesis:nous:june", me, ed25519_dalek::SigningKey::from_bytes(&[1; 32]));
    assert!(brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens)))).is_ok());
    let result = snapshot(app).await;
    assert_eq!(result["civic_did"], me);
    assert_eq!(result["parcels"].as_array().unwrap().len(), 1);
    assert_eq!(result["parcels"][0]["crew_parcel"], "B-01-d1");
    assert_eq!(result["parcels"][0]["sector"], 0);
    assert_eq!(result["parcels"][0]["furnishings"], json!([{"area":"Library","kind":"desk","class":"mirror"}]));
    assert_eq!(result["balance_wei"], "123456789012345678901234");
    assert_eq!(result["objects"], json!([]));
    assert_eq!(result["shops"], json!([{"name":"Books"}]));
    assert_eq!(result.get("credit_balance"), Some(&J::Null));
    assert_eq!(result.get("owed_to_me"), Some(&J::Null));
    assert_eq!(stub.sent().len(), 7);
    assert!(stub.sent().iter().all(|r| r["method"] == "GET"));
}

#[tokio::test]
async fn relationships_uses_own_did_and_only_public_edge_fields() {
    use noesis_brain_server::grid::{GridLink, TokenManager};
    use serde_json::json;
    let doc = fixture("local_http");
    let tmp = tempfile::tempdir().unwrap();
    let brain = Arc::new(Brain::open(&settings(&doc["scenarios"][0], tmp.path())).unwrap());
    let app = router(Arc::new(App {
        brain: brain.clone(), secret: "test".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = |secret: &str| Request::builder().uri("/local/relationships?did=other")
        .header("X-Brain-Secret", secret).body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(request("")).await.unwrap().status(), 401);
    let snapshot = |router: axum::Router| async move {
        let response = router.oneshot(request("test")).await.unwrap();
        assert_eq!(response.status(), 200);
        serde_json::from_slice::<J>(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
    };
    assert_eq!(snapshot(app.clone()).await, json!({"joined":false}));
    let edge = json!({"counterparty_did":"peer","warmth_bucket":"warm","recency_tick":3,"edge_hash":"abc"});
    let mut extra = edge.clone();
    extra["valence"] = json!(1);
    let path = format!("GET /api/v1/nous/{}/relationships", brain.did);
    let stub = stub::Stub::start(&json!({(path):[
        {"body":json!({"edges":[extra]}).to_string()},
        {"body":"{\"edges\":[]}"},
        {"status":503,"body":"{\"edges\":[]}"}
    ]})).await;
    let tokens = TokenManager::new(&brain.did, "did:civic:noesis:self", ed25519_dalek::SigningKey::from_bytes(&[1; 32]));
    assert!(brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens)))).is_ok());
    assert_eq!(snapshot(app.clone()).await, json!({"joined":true,"grid_url":stub.url,"civic_did":"did:civic:noesis:self","edges":[edge]}));
    assert_eq!(snapshot(app.clone()).await["edges"],json!([]));
    assert_eq!(snapshot(app).await.get("edges"),Some(&J::Null));
}

#[tokio::test]
async fn ip_rights_match_link_and_send_metadata_only() {
    use noesis_brain_server::grid::{GridLink, TokenManager};
    use serde_json::json;
    let doc = fixture("local_http");
    let tmp = tempfile::tempdir().unwrap();
    let brain = Arc::new(Brain::open(&settings(&doc["scenarios"][0], tmp.path())).unwrap());
    let app = router(Arc::new(App {
        brain: brain.clone(), secret: "test".into(), streaming: Default::default(),
        cohere: Cohere::from_env(&|_| None),
    }));
    let request = |secret: &str, body: Option<J>| Request::builder().uri("/local/ip-rights")
        .method(if body.is_some() { "POST" } else { "GET" })
        .header("X-Brain-Secret", secret)
        .body(Body::from(body.map(|j| j.to_string()).unwrap_or_default())).unwrap();
    let me = "did:civic:noesis:ce789501-7417-4476-8e76-26423d885c9e";
    let right = json!({"id":"f65c791b-cc73-4bef-9720-2133b99f30e2","title":"作品","kind":"Design"});
    let receipt = json!({"civic_did":me,"right":right});
    let list = json!({"civic_did":me,"rights":[right]});
    let stub = stub::Stub::start(&json!({
        "POST /api/v1/civic/ip-rights":[
            {"body":receipt.to_string()},
            {"status":409},
            {"body":json!({"civic_did":me,"right":{}}).to_string()},
            {"status":307,"headers":{"location":"/wrong"}}
        ],
        "GET /api/v1/civic/ip-rights":[
            {"body":list.to_string()},
            {"body":json!({"civic_did":"other","rights":[right]}).to_string()},
            {"status":503}
        ]
    })).await;
    let mut cmd = right.clone();
    cmd["grid_url"] = json!(stub.url);
    cmd["civic_did"] = json!(me);
    for body in [None, Some(cmd.clone())] {
        assert_eq!(app.clone().oneshot(request("wrong", body.clone())).await.unwrap().status(), 401);
        assert_eq!(app.clone().oneshot(request("test", body)).await.unwrap().status(), 503);
    }
    let tokens = TokenManager::new(&brain.did, me, ed25519_dalek::SigningKey::from_bytes(&[1; 32]));
    assert!(brain.grid.set(Arc::new(GridLink::new(&stub.url, Arc::new(tokens)))).is_ok());
    for (key, status) in [("grid_url",403),("civic_did",403),("details",400),("reference",400),("id",400),("kind",400)] {
        let mut bad = cmd.clone();
        bad[key] = json!("wrong");
        assert_eq!(app.clone().oneshot(request("test", Some(bad))).await.unwrap().status(), status);
    }
    assert!(stub.sent().is_empty());
    for (body, mut expected) in [(Some(cmd.clone()), receipt), (None, list)] {
        let response = app.clone().oneshot(request("test", body)).await.unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["cache-control"], "no-store");
        expected["grid_url"] = json!(stub.url);
        assert_eq!(serde_json::from_slice::<J>(&response.into_body().collect().await.unwrap().to_bytes()).unwrap(), expected);
    }
    assert_eq!(serde_json::from_str::<J>(stub.sent()[0]["body"].as_str().unwrap()).unwrap(),right);
    for (body, status) in [(Some(cmd.clone()),409), (Some(cmd.clone()),502), (Some(cmd),502), (None,502), (None,503)] {
        assert_eq!(app.clone().oneshot(request("test", body)).await.unwrap().status(), status);
    }
    assert_eq!(stub.sent().len(), 7);
}
