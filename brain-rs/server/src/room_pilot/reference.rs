use super::*;
use sha2::{Digest, Sha256};

const ENTRY: &str = "genesis-battery-sources-2026-12-13";
const RETRY: Duration = Duration::from_secs(60);

pub(super) fn reference_enabled(allowed: bool, setting: Option<&std::ffi::OsStr>) -> bool {
    allowed && setting.is_none_or(|s| s == "on")
}

fn can_exchange(
    config: &Config,
    enabled: bool,
    current: bool,
    visit: Option<&Visit>,
    now: u64,
) -> bool {
    enabled
        && config.enabled
        && !config.paused
        && config.share_avatar
        && can_dispatch_friendship(current, visit, now)
}

fn exchange_note(friend: &str) -> String {
    let hash = format!("{:x}", Sha256::digest(friend.as_bytes()));
    format!("Genesis friends exchanged the published Library reference /api/v1/library/entries/{ENTRY} (receipt {:.16}).",hash)
}

fn confirmed(reply: &Value, greeting_id: &str) -> bool {
    reply["state"] == "exchanged"
        && reply["entry_id"] == ENTRY
        && reply["greeting_id"] == greeting_id
}

fn exchange_key<'a>(friend: &'a Friendship, visitors: &[Visitor]) -> Option<&'a str> {
    let greeting = friend.greeting.as_ref()?;
    (friend.state == FriendshipState::Friends
        && !friend.id.is_empty()
        && friend
            .contact
            .as_ref()
            .is_some_and(|c| c.grid == CONTACT_GRID && c.civic_did == friend.peer)
        && visitors.iter().any(|v| v.civic_did == friend.peer)
        && greeting.state == GreetingState::Acknowledged
        && !greeting.id.is_empty())
    .then_some(&greeting.id)
}

impl Brain {
    pub(super) async fn exchange_reference(
        &self,
        runtime: &mut Runtime,
        pilot: &Pilot,
        revision: u64,
        enabled: bool,
    ) -> Result<(), &'static str> {
        let Some(link) = self.grid.get() else {
            return Ok(());
        };
        let current = || {
            self.grid_name == CONTACT_GRID
                && can_exchange(
                    &pilot.config,
                    enabled,
                    self.autonomy.current(revision),
                    runtime.visit.as_ref(),
                    now_ms(),
                )
        };
        if !current()
            || runtime
                .last_exchange
                .is_some_and(|last| last.elapsed() < RETRY)
        {
            return Ok(());
        }
        let eligible: Vec<_> = runtime
            .friendships
            .iter()
            .filter_map(|friend| exchange_key(friend, &runtime.visitors).map(|id| (friend, id)))
            .collect();
        if eligible.is_empty() {
            return Ok(());
        }
        runtime.last_exchange = Some(Instant::now());
        let (friend, id) = eligible[runtime.exchange_cursor % eligible.len()];
        runtime.exchange_cursor = runtime.exchange_cursor.wrapping_add(1);
        let path = format!("/api/v1/library/entries/{ENTRY}");
        let note = exchange_note(&friend.id);
        let saved = self.with_memory(|db| {
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM memories WHERE source_did=?1 AND memory_type='event' AND content=?2)",
                params![self.did, note],
                |r| r.get::<_, bool>(0),
            )
        }).map_err(|_| "Cannot read exchange history")?;
        if saved {
            return Ok(());
        }
        let Some((200, text)) = link.get_explorer_text(&path).await else {
            return Ok(());
        };
        let Ok(data) = serde_json::from_str::<Value>(&text) else {
            return Ok(());
        };
        if data["entry"]["entry_id"] != ENTRY
            || data["entry"]["status"] != "published"
            || !current()
        {
            return Ok(());
        }
        let body = json!({
            "action":"exchange_reference", "id":friend.id, "version":friend.version,
            "greeting_id":id, "entry_id":ENTRY
        });
        let reply: Value = self.pilot_post(pilot, FRIENDS_PATH, body).await?;
        if current() && confirmed(&reply, id) {
            self.with_memory(|db| save_social_event(db, &self.did, link.tick(), &note))
                .map_err(|_| "Cannot store the exchange receipt")?;
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        routing::{get, post},
        Router,
    };
    use std::sync::Mutex;

    use proptest::prelude::*;

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-HABITAT-02. Advance through changed policy, missing evidence and new visits.
        #[test]
        fn habitat_shared_reference(sequence in prop::collection::vec((0..4u8,0..13u8,any::<bool>()),1..13)) {
            let db=crate::store::memory_only().unwrap();
            let peer = "did:civic:noesis:other";
            let visible = [Visitor { civic_did:peer.into(), avatar:1 }];
            let mut saved=false;
            for (setting, fault, changed) in sequence {
                let value=[None,Some("on"),Some("off"),Some("invalid")][setting as usize];
                let visit=Visit {
                    room:if fault==1 {"Other"} else {ROOM}.into(),receipt_id:"arrival".into(),
                    lease_epoch:1,expires_at_ms:if fault==2 {1} else {2},sharing_active:fault!=3,
                };
                let mut config=super::super::tests::config();
                config.enabled=fault!=4;
                config.paused=fault==5;
                config.share_avatar=fault!=6;
                let friend=Friendship {
                    id:"friend".into(),version:1,peer:peer.into(),
                    state:match fault {7=>FriendshipState::Expired,8=>FriendshipState::Removed,_=>FriendshipState::Friends},
                    direction:Direction::Received,
                    contact:Some(ContactCard { civic_did:peer.into(),grid:CONTACT_GRID.into() }),
                    greeting:Some(Greeting {id:if changed {"new"} else {"first"}.into(),direction:Direction::Sent,
                        state:if fault==9 {GreetingState::Offered} else {GreetingState::Acknowledged} }),
                };
                let enabled=reference_enabled(fault!=10,value.map(std::ffi::OsStr::new));
                let active=can_exchange(&config,enabled,fault!=11,Some(&visit),1);
                let offered=active && exchange_key(&friend,if fault==12 {&[]} else {&visible}).is_some();
                prop_assert_eq!(offered,setting<2 && fault==0);
                if offered {
                    let written=save_social_event(&db,"local",1,&exchange_note(&friend.id)).unwrap();
                    prop_assert_eq!(written,usize::from(!saved));
                    saved=true;
                }
            }
        }

        // P-REFSHARE-01
        #[test]
        fn only_matching_exchanges_count(sequence in prop::collection::vec(0..9u8, 1..12)) {
            let db = crate::store::memory_only().unwrap();
            let peer = "did:civic:noesis:other";
            let visible = [Visitor {civic_did:peer.into(),avatar:1}];
            let mut saved = false;
            for fault in sequence {
                let friend = Friendship {
                    id:"friend".into(), version:3, peer:peer.into(),
                    state:if fault == 1 {FriendshipState::Removed} else {FriendshipState::Friends},
                    direction:Direction::Received,
                    contact:Some(ContactCard { civic_did:peer.into(),grid:if fault == 2 {"elsewhere"} else {CONTACT_GRID}.into() }),
                    greeting:Some(Greeting { id:"greet".into(),direction:Direction::Sent,
                        state:if fault == 3 {GreetingState::Offered} else {GreetingState::Acknowledged} }),
                };
                let reply = json!({
                    "state":if fault == 5 {"waiting"} else {"exchanged"},
                    "greeting_id":if fault == 6 {"different"} else {"greet"},
                    "entry_id":if fault == 7 {"other"} else {ENTRY}
                });
                let eligible = exchange_key(&friend,if fault==4 {&[]} else {&visible});
                let confirmed = eligible.is_some_and(|id|confirmed(&reply,id));
                prop_assert_eq!(confirmed, fault==0 || fault==8);
                if confirmed {
                    let changes = save_social_event(&db,"local",1,ENTRY).unwrap();
                    prop_assert_eq!(changes,usize::from(!saved));
                    saved=true;
                }
            }
        }
    }

    #[tokio::test]
    async fn bilateral_reference_confirmation_only_once() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(Mutex::new(Vec::new()));
        let log = calls.clone();
        let routes = Router::new()
            .route("/api/v1/library/entries/genesis-battery-sources-2026-12-13", get(|headers: axum::http::HeaderMap| async move {
                assert!(headers.contains_key("authorization"));
                json!({"entry":{"entry_id":"genesis-battery-sources-2026-12-13","status":"published"}}).to_string()
            }))
            .route(FRIENDS_PATH, post(move |headers: axum::http::HeaderMap, body: String| async move {
                let body: Value = serde_json::from_str(&body).unwrap();
                assert!(headers.contains_key("authorization"));
                if body == json!({"action":"list"}) {
                    let rotated = log.lock().unwrap().len() >= 3;
                    return json!({"friendships":[{
                        "id":"friend","version":3,"peer":super::super::tests::PEER,
                        "state":"friends","direction":"sent",
                        "contact":{"civic_did":super::super::tests::PEER,"grid":"genesis"},
                        "greeting":{"id":if rotated {"next"} else {"greet"},"direction":"sent","state":"acknowledged"}
                    }]}).to_string();
                }
                assert_eq!(body, json!({"action":"exchange_reference","id":"friend","version":3,"greeting_id":"greet","entry_id":"genesis-battery-sources-2026-12-13"}));
                let mut history = log.lock().unwrap();
                history.push(body);
                match history.len() {
                    1 => json!({"state":"waiting"}),
                    2 => json!({"state":"exchanged","greeting_id":"other","entry_id":"genesis-battery-sources-2026-12-13"}),
                    _ => json!({"state":"exchanged","greeting_id":"greet","entry_id":"genesis-battery-sources-2026-12-13"}),
                }.to_string()
            }));
        let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let pilot = Pilot {
            grid: url.clone(),
            civic_did: super::super::tests::CIVIC.into(),
            config: super::super::tests::config(),
            action_key: "key".into(),
        };
        let peer = super::super::tests::PEER;
        let fixture = || Runtime {
            visit: Some(Visit {
                room: ROOM.into(),
                receipt_id: "receipt".into(),
                lease_epoch: 2,
                expires_at_ms: now_ms() + 60000,
                sharing_active: true,
            }),
            visitors: vec![Visitor {
                civic_did: peer.into(),
                avatar: 1,
            }],
            friendships: vec![Friendship {
                id: "friend".into(),
                version: 3,
                peer: peer.into(),
                state: FriendshipState::Friends,
                direction: Direction::Sent,
                greeting: Some(Greeting {
                    id: "greet".into(),
                    direction: Direction::Sent,
                    state: GreetingState::Acknowledged,
                }),
                contact: Some(ContactCard {
                    civic_did: peer.into(),
                    grid: CONTACT_GRID.into(),
                }),
            }],
            ..Default::default()
        };
        for (index, expected) in [0, 0, 1, 1].into_iter().enumerate() {
            let brain = super::super::tests::open(dir.path(), &url);
            let rev = brain.autonomy.started().unwrap();
            let mut runtime = fixture();
            brain
                .exchange_reference(&mut runtime, &pilot, rev, false)
                .await
                .unwrap();
            brain
                .exchange_reference(&mut runtime, &pilot, rev + 1, true)
                .await
                .unwrap();
            for _ in 0..2 {
                brain
                    .room_friendship_step(&mut runtime, &pilot, Some(rev), true)
                    .await
                    .unwrap();
            }
            assert_eq!(calls.lock().unwrap().len(), (index + 1).min(3));
            let count = brain.with_memory(|db| db.query_row("SELECT count(*) FROM memories WHERE content LIKE '%genesis-battery-sources-2026-12-13%'", [], |r|r.get::<_,i64>(0)).unwrap());
            assert_eq!(count, expected);
        }
        server.abort();
    }
}
