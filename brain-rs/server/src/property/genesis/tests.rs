use super::*;
use crate::brain::{LlmSettings, Provider, Settings};
use crate::grid::TokenManager;
use axum::{
    routing::{get, post},
    Router,
};
use serde_json::json;
use std::sync::atomic::AtomicUsize;
const ME: &str = "did:civic:genesis:0001";

#[tokio::test]
async fn first_space_posts_once_even_after_reopening() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let host = format!("http://{}", listener.local_addr().unwrap());
    let calls = Arc::new(AtomicUsize::new(0));
    let writes = calls.clone();
    let router = Router::new()
        .route("/api/v1/civic/parcels",get(||async {
            json!({"parcels":[{"id":"genesis:x:1","zone_kind":"business","status":"owned","condition":"maintained","owner_civic_did_hash":noesis_brain::property::civic_did_hash(ME),"structure":{"type":"venue"}}]}).to_string()
        }))
        .route("/api/v1/civic/parcels/genesis:x:1/interior",get(||async {r#"{"interior":{"areas":[]}}"#}))
        .route("/api/v1/civic/account",get(|| async {r#"{"balance_wei":"1000"}"#}))
        .route("/api/v1/civic/ious",get(|| async {r#"{"i_owe":[]}"#}))
        .route("/api/chat",post(||async {
            json!({"message":{"content":r#"{"action":"furnish","area":"study","kind":"work_desk","reason":"write"}"#}}).to_string()
        }))
        .route("/api/v1/civic/parcels/genesis:x:1/interior/extend",post(move ||{
            let writes=writes.clone();
            async move {writes.fetch_add(1,Ordering::SeqCst);r#"{"extended":true,"parcel_id":"genesis:x:1"}"#}
        }));
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    for pass in 0..2 {
        let brain = Brain::open_automatic(&Settings {
            yaml: "identity: {name: Writer}".into(),
            did: "did:noesis:nous:writer".into(),
            grid_name: "genesis".into(),
            location: "Here".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama { host: host.clone() },
                model: "qwen3:4b".into(),
            },
        })
        .unwrap();
        let key = noesis_brain::enroll::key_from_seed(&[7; 32]);
        let tokens = Arc::new(TokenManager::new(&brain.did, ME, key));
        assert!(brain
            .grid
            .set(Arc::new(GridLink::new(&host, tokens)))
            .is_ok());
        let rev = brain.autonomy.started().unwrap();
        brain.property_enabled.store(false, Ordering::SeqCst);
        assert!(!brain.genesis_space_step(1, rev).await);
        brain.property_enabled.store(true, Ordering::SeqCst);
        assert!(!brain.genesis_space_step(2, rev + 1).await);
        assert_eq!(brain.genesis_space_step(3, rev).await, pass == 0);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }
    server.abort();
}

use proptest::prelude::*;
proptest! {
    #![proptest_config(ProptestConfig::with_cases(10_000))]
    // P-FIRSTSPACE-01. Replay the same claim after failed and ambiguous dispatches.
    #[test]
    fn space_claim_sequences(steps in prop::collection::vec((0..3usize,any::<bool>(),any::<bool>()),1..9)) {
        let conn=Connection::open_in_memory().unwrap();
        let mut sent=[false;3];
        for (i,authorized,valid) in steps {
            let stage=["land","build","furnish"][i];
            let parcel=if valid {"genesis:x:1"}else{"../p"};
            prop_assert_eq!(claimed(&conn,ME,stage).unwrap(),sent[i]);
            let expected=authorized && valid && !sent[i];
            prop_assert_eq!(claim(&conn,ME,stage,parcel,authorized),expected);
            sent[i]|=expected;
        }
    }

    // P-FIRSTSPACE-01. Ownership wins over an affordable offer, even with renamed zones.
    #[test]
    fn first_home_offer(price in 1i64..1_000_000,delta in -2i64..3,home in any::<bool>(),owns in any::<bool>()) {
        let balance=Big::parse(&(price+price/10+delta).max(0).to_string()).unwrap();
        let offer=json!({"id":"lot","zone":"arbitrary","zone_kind":if home {"home"} else {"civic"},"status":"available","owner_civic_did_hash":null,"price_wei":price.to_string()});
        let mut rows=vec![json::parse(&offer.to_string()).unwrap()];
        if owns {
            rows.push(json::parse(&json!({"id":"space","zone_kind":"business","status":"owned","condition":"maintained","owner_civic_did_hash":civic_did_hash(ME),"structure":{"type":"venue"}}).to_string()).unwrap());
        }
        let stage=stage_for(&rows,ME,&balance);
        let expected=if owns {Some("furnish")} else if home && delta>=0 {Some("land")} else {None};
        prop_assert_eq!(stage.as_ref().map(|s|s.name.as_str()),expected);
    }
}

#[test]
fn repeated_furnish_claim_is_refused_even_without_a_prior_check() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(SETUP).unwrap();
    assert!(claim(&conn, ME, "furnish", "genesis:x:1", true));
    assert!(!claim(&conn, ME, "furnish", "genesis:x:1", true));
}
