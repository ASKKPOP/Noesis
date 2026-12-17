use super::*;
use crate::brain::now_isoformat;
use noesis_brain::json::get;
use noesis_brain::property::own_parcel;

fn save_index(
    db: &Connection,
    current: bool,
    title: &str,
    place: &str,
    refs: &[String],
) -> rusqlite::Result<bool> {
    if !current || refs.is_empty() {
        return Ok(false);
    }
    let body = format!("First survey of Genesis\n{place}\n\nPublic Library reading list\n{}\n\nCheck each source before relying on it. Sharing requires agreement with a friend.", refs.join("\n"));
    Ok(db.execute(
        "INSERT INTO wiki_pages(title,category,content,source,updated_at,created_at)
        VALUES (?1,'place',?2,'genesis-survey',?3,?3) ON CONFLICT(title) DO NOTHING",
        params![title, body, now_isoformat()],
    )? == 1)
}

fn resource(row: &Value) -> Option<String> {
    let Value::Object(fields) = row else {
        return None;
    };
    let (Value::Str(id), Value::Str(title)) = (get(fields, "entry_id")?, get(fields, "title")?)
    else {
        return None;
    };
    if id.is_empty() || id.len() > 80 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    if !matches!(get(fields, "status"), None | Some(Value::Str(_)))
        || matches!(get(fields,"status"),Some(Value::Str(s)) if s!="published")
    {
        return None;
    }
    // Keep contributor prose out of the private workspace. Only carry an identifier and a topic.
    let title = title.to_lowercase();
    let topic = if title.contains("batter") {
        "Battery sources"
    } else if title.contains("region") || title.contains("map") {
        "Grid geography"
    } else if title.contains("research") {
        "Research"
    } else {
        return None;
    };
    Some(format!("{topic} — /api/v1/library/entries/{id}"))
}

impl Brain {
    pub(super) async fn index_genesis(&self, tick: i64, revision: u64) -> rusqlite::Result<()> {
        if self.grid_name != "genesis" || !self.idle_turn_available(revision, false) {
            return Ok(());
        }
        let Some(link) = self.grid.get() else {
            return Ok(());
        };
        let did = link.tokens.civic_did();
        let title = format!(
            "Genesis workspace · {}",
            &noesis_brain::property::civic_did_hash(did)[..16]
        );
        let place = {
            let mut mind = self.lock_mind();
            if mind.last_survey_tick.is_some_and(|last| {
                tick >= last && tick.saturating_sub(last) < crate::tick::SIGHT_EVERY
            }) {
                return Ok(());
            }
            mind.last_survey_tick = Some(tick);
            let Some((parcels, _)) = &mind.sight else {
                return Ok(());
            };
            if parcels.is_empty() {
                return Ok(());
            }
            match own_parcel(parcels, did)
                .as_ref()
                .and_then(|p| get(p, "id").cloned())
            {
                Some(Value::Str(id)) if crate::property::is_parcel_id(&id) => format!(
                    "Owned parcel at survey time — {id}. Check its entry policy before using it."
                ),
                _ => "No owned parcel confirmed. This private index does not grant land rights."
                    .into(),
            }
        };
        if self.with_memory(|db| {
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM wiki_pages WHERE title=?1)",
                [&title],
                |r| r.get::<_, bool>(0),
            )
        })? {
            return Ok(());
        }
        let rows = link.fetch_list("/api/v1/library/entries", "entries").await;
        let refs: Vec<_> = rows.iter().filter_map(resource).take(5).collect();
        if self.with_memory(|db| {
            save_index(
                db,
                self.idle_turn_available(revision, false),
                &title,
                &place,
                &refs,
            )
        })? {
            self.remember(
                &format!(
                    "Genesis workspace · saved {} Library references in my private wiki. {place}",
                    refs.len()
                ),
                tick,
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-FIRSTDESK-01
        #[test]
        fn keep_first_evidence(seq in prop::collection::vec((any::<bool>(),any::<bool>()),1..10)) {
            let db = Connection::open_in_memory().unwrap();
            db.execute_batch("CREATE TABLE wiki_pages(title TEXT UNIQUE, category TEXT, content TEXT, source TEXT, created_at TEXT, updated_at TEXT)").unwrap();
            let mut saved=false;
            for (current,found) in seq {
                let refs=if found {vec!["/api/v1/library/entries/a".into()]} else {vec![]};
                prop_assert_eq!(save_index(&db,current,"Desk","room",&refs).unwrap(),current && found && !saved);
                saved |= current && found;
            }
        }
    }
    #[test]
    fn keep_the_original_index() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE wiki_pages(title TEXT UNIQUE, category TEXT, content TEXT, source TEXT, created_at TEXT, updated_at TEXT)").unwrap();
        let refs = vec!["/api/v1/library/entries/first".to_owned()];
        assert!(!save_index(&db, false, "Desk", "room", &refs).unwrap());
        assert!(!save_index(&db, true, "Desk", "room", &[]).unwrap());
        assert!(save_index(&db, true, "Desk", "room", &refs).unwrap());
        assert!(!save_index(&db, true, "Desk", "changed", &refs).unwrap());
        let body: String = db
            .query_row("SELECT content FROM wiki_pages", [], |r| r.get(0))
            .unwrap();
        assert!(body.contains("room") && body.contains(&refs[0]) && !body.contains("changed"));
    }
    use crate::brain::{LlmSettings, Provider, Settings};
    use crate::grid::{GridLink, TokenManager};
    use axum::{routing::get, Router};
    use serde_json::json;
    use std::sync::atomic::AtomicUsize;
    use std::sync::{atomic::Ordering, Arc};
    const ME: &str = "did:civic:genesis:0001";

    #[tokio::test]
    async fn first_index_after_busy_tick_survives_restart() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let calls = Arc::new(AtomicUsize::new(0));
        let writes = calls.clone();
        let router = Router::new()
        .route("/api/v1/civic/parcels",get(||async {
            json!({"parcels":[{"id":"genesis:x:1","zone_kind":"business","status":"owned","condition":"maintained","owner_civic_did_hash":noesis_brain::property::civic_did_hash(ME),"structure":{"type":"venue"}}]}).to_string()
        }))
        .route("/api/v1/library/entries",get(move ||{
            let writes=writes.clone();
            async move {
                writes.fetch_add(1,Ordering::SeqCst);
                json!({"entries":[{"entry_id":"genesis-battery-sources-2026-12-13","title":"Battery data untrusted","status":"published"},{"entry_id":"../private","title":"Battery"},{"entry_id":"secret","title":"Battery","status":"draft"}]}).to_string()
            }
        }));
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        for _ in 0..2 {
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

            for _ in 0..2 {
                brain.refresh_world_sight(brain.grid.get().unwrap()).await;
            }
            brain.index_genesis(2, rev + 1).await.unwrap();
            brain.index_genesis(3, rev).await.unwrap();
            let body: String = brain.with_memory(|db| {
                db.query_row(
                    "SELECT content FROM wiki_pages WHERE source='genesis-survey'",
                    [],
                    |r| r.get(0),
                )
                .unwrap()
            });
            assert!(
                body.contains("genesis:x:1") && body.contains("genesis-battery-sources-2026-12-13")
            );
            assert!(
                !body.contains("untrusted")
                    && !body.contains("../private")
                    && !body.contains("secret")
            );
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
        server.abort();
    }
}
