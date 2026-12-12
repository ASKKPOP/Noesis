use std::sync::{Arc, Mutex};

use axum::{
    extract::State,
    routing::{get, post},
    Router,
};
use proptest::prelude::*;
use serde_json::{json as j, Value as Json};

use super::*;
use crate::{
    autonomy::{Change, Mode},
    brain::Settings,
    grid::TokenManager,
};

const GRID: &str = "https://grid.test";
const OWNER: &str = "did:civic:noesis:owner";
const BUILDER: &str = "did:civic:noesis:builder";
const OWNER_EXISTENCE: &str = "did:noesis:nous:owner";
const BUILDER_EXISTENCE: &str = "did:noesis:nous:builder";
const CARD: &str = "11111111-1111-1111-1111-111111111111";

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1000))]
    // P-NAUTO-05: reopen and reconcile without a second create claim.
    #[test]
    fn claim_survives_process_restart(epoch in 0i64..100_000, repeats in 1usize..5) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test-ledger.sqlite");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(TABLE).unwrap();
        draft(&conn, GRID, OWNER, epoch, 10, BUILDER).unwrap();
        prop_assert!(transition(&conn, GRID, OWNER, epoch, "draft", "dispatched", None).unwrap());
        drop(conn);

        let conn = Connection::open(&path).unwrap();
        for _ in 0..repeats {
            draft(&conn, GRID, OWNER, epoch, 11, "did:civic:noesis:wrong").unwrap();
            let invitation = next_invitation(&conn, GRID, OWNER, epoch).unwrap().unwrap();
            prop_assert_eq!(invitation.builder, BUILDER);
            prop_assert_eq!(invitation.state, "dispatched");
            prop_assert!(!transition(&conn, GRID, OWNER, epoch, "draft", "dispatched", None).unwrap());
        }
        prop_assert!(transition(&conn, GRID, OWNER, epoch, "dispatched", "linked", Some(CARD)).unwrap());
        prop_assert!(!transition(&conn, GRID, OWNER, epoch, "draft", "dispatched", None).unwrap());
    }

    // P-NAUTO-06: only an awake distinct Nous with a matching active credential is eligible.
    #[test]
    fn peers_match_public_presence_and_registry(
        awake: bool, own: bool, active: bool, nous: bool, matches: bool, alias: bool,
        suffix in "[a-z]{1,20}",
    ) {
        let peer = if own { OWNER.to_string() } else { format!("did:civic:noesis:candidate-{suffix}") };
        let existence = if alias { OWNER_EXISTENCE.into() } else if nous { format!("did:noesis:nous:{suffix}-peer") } else { format!("did:noesis:human:{suffix}") };
        let row = j!({"status":if active {"active"} else {"revoked"},"credential":{"credentialSubject":{
            "id":if matches {peer.as_str()} else {"did:civic:noesis:other"}, "existenceDid":existence
        }}});
        let Value::Object(record) = json::parse(&row.to_string()).unwrap() else { panic!() };
        let presence = Value::Object(vec![pair("civic_did", text(&peer)), pair("presence_status", text(if awake {"awake"} else {"asleep"}))]);
        let chosen = awake_candidates(vec![presence], OWNER).iter().any(|candidate| eligible_subject(&record, candidate, OWNER_EXISTENCE));
        prop_assert_eq!(chosen, awake && !own && active && matches && nous && !alias);
    }
}

struct Fixture {
    epoch: Mutex<i64>,
    builder_awake: Mutex<bool>,
    card: Mutex<Json>,
    posts: Mutex<Vec<(String, Json)>>,
}

async fn fixture() -> (Arc<Fixture>, String) {
    async fn work_write(
        uri: axum::http::Uri,
        State(fixture): State<Arc<Fixture>>,
        body: String,
    ) -> (axum::http::StatusCode, String) {
        let path = uri.path().to_string();
        let payload: Json = serde_json::from_str(&body).unwrap();
        fixture
            .posts
            .lock()
            .unwrap()
            .push((path.clone(), payload.clone()));
        if path == WORKS {
            *fixture.card.lock().unwrap() = j!({
                "work_id": CARD, "owner": OWNER, "builder": payload["builder"], "goal": payload["goal"],
                "stage":"goal", "version":1, "plan":[], "checks":[]
            });
            // The Grid saved the card but the client never received a usable acknowledgement.
            return (axum::http::StatusCode::SERVICE_UNAVAILABLE, "{}".into());
        }
        let mut card = fixture.card.lock().unwrap();
        assert_eq!(payload["version"], card["version"]);
        card["version"] = j!(card["version"].as_u64().unwrap() + 1);
        match path.rsplit('/').next().unwrap() {
            "define" => {
                for field in ["for_what", "how", "which", "checks"] {
                    card[field] = payload[field].clone();
                }
                card["stage"] = j!("plan");
            }
            "plan" => card["plan"] = payload["steps"].clone(),
            "approve" => card["stage"] = j!("build"),
            _ => panic!("unexpected request {path}"),
        }
        (
            axum::http::StatusCode::OK,
            j!({"work": card.clone()}).to_string(),
        )
    }

    let fixture = Arc::new(Fixture {
        epoch: Mutex::new(1),
        builder_awake: Mutex::new(true),
        card: Mutex::new(Json::Null),
        posts: Mutex::new(vec![]),
    });
    let app = Router::new()
        .route(CLOCK, get(|State(fixture): State<Arc<Fixture>>| async move { j!({"epoch":*fixture.epoch.lock().unwrap(),"tick":100}).to_string() }))
        .route(PRESENCE, get(|State(fixture): State<Arc<Fixture>>| async move { j!({"nous":[
            {"civic_did":OWNER,"presence_status":"awake"},
            {"civic_did":BUILDER,"presence_status": if *fixture.builder_awake.lock().unwrap() { "awake" } else { "asleep" }},
            {"civic_did":"did:civic:noesis:sleeping","presence_status":"asleep"}
        ]}).to_string() }))
        .route("/api/v1/registry/civic-did/{did}", get(|axum::extract::Path(did): axum::extract::Path<String>| async move {
            assert_eq!(did, BUILDER);
            j!({"status":"active","credential":{"credentialSubject":{"id":BUILDER,"existenceDid":BUILDER_EXISTENCE}}}).to_string()
        }))
        .route(WORKS, get(|State(fixture): State<Arc<Fixture>>| async move {
            j!({"works":[fixture.card.lock().unwrap().clone()]}).to_string()
        }).post(work_write))
        .route("/api/v1/works/{id}", get(|State(fixture): State<Arc<Fixture>>| async move {
            j!({"work":fixture.card.lock().unwrap().clone()}).to_string()
        }))
        .route("/api/v1/works/{id}/{*step}", post(work_write))
        .with_state(fixture.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (fixture, url)
}

fn open(dir: &std::path::Path, url: &str) -> Brain {
    let brain = Brain::open(&Settings {
        yaml: "identity: {name: Peer owner}".into(),
        did: OWNER_EXISTENCE.into(),
        grid_name: "genesis".into(),
        location: "Entrance".into(),
        data_dir: Some(dir.to_owned()),
        llm: Default::default(),
    })
    .unwrap();
    let tokens = Arc::new(TokenManager::new(
        OWNER_EXISTENCE,
        OWNER,
        noesis_brain::enroll::key_from_seed(&[7; 32]),
    ));
    assert!(brain.grid.set(Arc::new(GridLink::new(url, tokens))).is_ok());
    brain
}

fn choose(brain: &Brain, revision: u64, mode: Option<Mode>, approve: Option<String>) {
    let request: Change = serde_json::from_value(j!({
        "did": OWNER_EXISTENCE, "revision": revision, "mode": mode, "approve": approve,
    }))
    .unwrap();
    assert!(brain.autonomy.change(request, 100));
}

async fn act(brain: &Brain, tick: i64) {
    brain
        .configured_invitation_step(
            brain.grid.get().unwrap(),
            tick,
            brain.autonomy.planning().unwrap(),
        )
        .await;
}

#[tokio::test]
async fn idle_epoch_changed_then_invite_resumes_on_ambiguous_response() {
    let dir = tempfile::tempdir().unwrap();
    let (fake, url) = fixture().await;
    let mut brain = open(dir.path(), &url);
    choose(&brain, 0, Some(Mode::Confirm), None);
    act(&brain, 100).await;
    assert!(fake.posts.lock().unwrap().is_empty());
    assert!(brain.peer_autonomy_activity().is_none());

    *fake.epoch.lock().unwrap() = 2;
    act(&brain, 100).await;
    assert!(fake.posts.lock().unwrap().is_empty());
    let snapshot = brain
        .autonomy
        .snapshot(OWNER_EXISTENCE, 100, None, None)
        .unwrap();
    let proposal = &snapshot["proposal"];
    assert!(proposal["summary"].as_str().unwrap().contains(BUILDER));
    choose(
        &brain,
        1,
        None,
        Some(proposal["id"].as_str().unwrap().into()),
    );
    act(&brain, 101).await;
    assert_eq!(
        brain.peer_autonomy_activity().unwrap()["status"],
        "dispatched"
    );
    assert_eq!(fake.posts.lock().unwrap().len(), 1);

    drop(brain);
    brain = open(dir.path(), &url);
    act(&brain, 102).await;
    assert_eq!(brain.peer_autonomy_activity().unwrap()["card_id"], CARD);
    assert_eq!(fake.posts.lock().unwrap().len(), 1);
    choose(&brain, 1, Some(Mode::Automatic), None);

    {
        let mut card = fake.card.lock().unwrap();
        card["stage"] = j!("define");
        card["version"] = j!(2);
    }
    for tick in 103..106 {
        act(&brain, tick).await;
    }
    assert_eq!(fake.card.lock().unwrap()["stage"], "build");
    let posts: Vec<_> = fake
        .posts
        .lock()
        .unwrap()
        .iter()
        .map(|(path, _)| path.clone())
        .collect();
    assert_eq!(
        posts,
        [
            WORKS.to_string(),
            format!("{WORKS}/{CARD}/define"),
            format!("{WORKS}/{CARD}/plan"),
            format!("{WORKS}/{CARD}/plan/approve"),
        ]
    );

    {
        let mut card = fake.card.lock().unwrap();
        card["stage"] = j!("done");
        card["verified"] = j!({"by":"did:civic:noesis:verifier"});
    }
    act(&brain, 106).await;
    assert_eq!(brain.peer_autonomy_activity().unwrap()["status"], "done");
    assert_eq!(fake.posts.lock().unwrap().len(), 4);
}

#[tokio::test]
async fn approved_invitation_does_not_dispatch_when_same_peer_sleeps() {
    let dir = tempfile::tempdir().unwrap();
    let (fake, url) = fixture().await;
    let brain = open(dir.path(), &url);
    choose(&brain, 0, Some(Mode::Confirm), None);
    act(&brain, 100).await;
    *fake.epoch.lock().unwrap() = 2;
    act(&brain, 100).await;
    let snapshot = brain
        .autonomy
        .snapshot(OWNER_EXISTENCE, 100, None, None)
        .unwrap();
    let proposal = snapshot["proposal"]["id"].as_str().unwrap();
    choose(&brain, 1, None, Some(proposal.into()));
    *fake.builder_awake.lock().unwrap() = false;
    act(&brain, 101).await;
    assert_eq!(
        brain.peer_autonomy_activity().unwrap()["status"],
        "superseded"
    );
    assert!(fake.posts.lock().unwrap().is_empty());
    *fake.builder_awake.lock().unwrap() = true;
    act(&brain, 102).await;
    assert!(fake.posts.lock().unwrap().is_empty());
}
