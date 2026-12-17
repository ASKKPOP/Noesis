use super::*;
use noesis_brain::property::{interior_summary, own_parcel};
use rusqlite::{params, Connection};
use serde_json::{json, Value as J};

fn save(db: &Connection, current: bool, title: &str, content: &str) -> rusqlite::Result<bool> {
    if !current || content.is_empty() {
        return Ok(false);
    }
    let now = crate::brain::now_isoformat();
    Ok(db.execute("INSERT INTO wiki_pages(title,category,content,source,updated_at,created_at)
        VALUES (?1,'research',?2,'genesis-evidence',?3,?3)
        ON CONFLICT(title) DO UPDATE SET content=excluded.content,version=version+1,updated_at=excluded.updated_at
        WHERE source='genesis-evidence' AND content<>excluded.content",params![title,content,now])?==1)
}

impl Brain {
    pub(crate) fn index_readings(&self, revision: u64, tick: i64) {
        let readings = self.genesis_readings();
        if readings.is_empty() {
            return;
        }
        let mut body=String::from("Crossref abstracts • bibliographic leads, not independent confirmation. Compare scale and test conditions before using these findings.\n");
        for r in readings {
            let kind = if r.battery {
                "Battery research"
            } else {
                "Study space"
            };
            body.push_str(&format!(
                "\n{kind} · {}\n{}\n{}\nExcerpt — {}\nRetrieved {} · response SHA-256 {}\n",
                r.topic, r.title, r.url, r.quote, r.fetched_at, r.body_sha256
            ));
        }
        if self
            .with_memory(|db| {
                save(
                    db,
                    WorkMode::ConfiguredAutomatic(revision).active(self),
                    "Genesis · recent research sources",
                    &body,
                )
            })
            .unwrap_or(false)
        {
            self.remember(
                "Updated the private Genesis research index with new Crossref evidence.",
                tick,
            );
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Task {
    Space,
    Battery,
}

fn survey(c: &J, me: &str) -> Option<Task> {
    if me.is_empty()
        || c["stage"] != "plan"
        || c["builder"] != me
        || c["owner_kind"] != "person"
        || c["owner"] == me
        || c["answer"]["accepted"] != true
        || c["plan_approved"] != false
    {
        return None;
    }
    let plan = c["plan"].as_array()?;
    if !plan.iter().all(|s| s["done"] == false)
        || !plan.first()?["do"]
            .as_str()?
            .to_lowercase()
            .contains("clock")
        || !plan.get(1)?["do"].as_str()?.to_lowercase().contains("zone")
    {
        return None;
    }
    let goal = c["goal"].as_str()?.to_lowercase();
    if !goal.contains("research") {
        return None;
    }
    if goal.contains("batteries") || goal.contains("battery") {
        Some(Task::Battery)
    } else if goal.contains("space") && goal.contains("build") {
        Some(Task::Space)
    } else {
        None
    }
}

async fn evidence(task: Task, link: &GridLink) -> Option<(String, Vec<&'static str>)> {
    match task {
        Task::Space => {
            let rows = link.fetch_list("/api/v1/civic/parcels", "parcels").await;
            let parcel = own_parcel(&rows, link.tokens.civic_did())?;
            let Value::Str(id) = get(&parcel, "id")? else {
                return None;
            };
            let tree = link.fetch_interior(id).await?;
            let desk = interior_summary(Some(&tree))
                .iter()
                .any(|(_, items)| items.iter().any(|i| i == "work_desk"));
            Some((format!("Owned research site {id}\nWork desk observed in the Grid interior: {desk}.\nUse the study area to compare Library records. Keep private notes out of shared visits."),vec![
                "Inspect the owned interior and identify existing study furniture. Reuse any work desk already present.",
                "Check the study area for a usable desk and record the confirmed furniture inventory without duplicate placement.",
                "Link the research reading list to the workspace and check access to the published Library records.",
                "Check for an acknowledged exchange of a public reference with a consenting friend. Record any missing confirmation."
            ]))
        }
        Task::Battery => {
            let entry = "genesis-battery-sources-2026-12-13";
            let (200, raw) = link
                .get_explorer_text(&format!("/api/v1/library/entries/{entry}"))
                .await?
            else {
                return None;
            };
            let page: J = serde_json::from_str(&raw).ok()?;
            let source = &page["entry"];
            if source["entry_id"] != entry || source["status"] != "published" {
                return None;
            }
            let body = source["body"].as_str()?;
            let comparisons: Vec<_> = body
                .lines()
                .filter(|s| {
                    s.starts_with("Primary study:")
                        || s.starts_with("Comparator:")
                        || s.starts_with("Limits:")
                        || s.starts_with("Open question:")
                        || s.starts_with("Independent comparator:")
                })
                .collect();
            if comparisons.len() < 4 {
                return None;
            }
            Some((format!("Library comparison record · {entry}\n{}\n\nOpen gaps — check separator safety, cost per usable capacity and AI discovery evidence independently. Do not infer pack-level results from laboratory cells.",comparisons.join("\n")),vec![
                "Open the published Genesis Library packet genesis-battery-sources-2026-12-13 and identify primary studies, comparators and unresolved questions.",
                "Compare solid-state and alternative cells with lithium-ion baselines at matched scale. Separate cost, safety, charge rate, lifetime and energy density.",
                "Evaluate electrode and separator evidence and distinguish measured safety outcomes from design claims.",
                "Check whether AI discovery candidates were validated experimentally and list missing evidence.",
                "Deliver a cited comparison with units, conditions, scale, limitations and open questions for each technology."
            ]))
        }
    }
}

pub(super) async fn prepare(
    brain: &Brain,
    link: &GridLink,
    card: &Value,
    tick: i64,
    revision: u64,
) -> bool {
    let current = || WorkMode::ConfiguredAutomatic(revision).active(brain);
    if brain.grid_name != "genesis" || !current() {
        return false;
    }
    let Ok(c) = serde_json::from_str::<J>(&json::dumps_python(card)) else {
        return false;
    };
    let Some(task) = survey(&c, link.tokens.civic_did()) else {
        return false;
    };
    let (Some(id), Some(v)) = (c["work_id"].as_str(), c["version"].as_i64()) else {
        return false;
    };
    if !is_work_id(id)
        || !(1..9_007_199_254_740_991).contains(&v)
        || !(0..9_007_199_254_740_000).contains(&tick)
    {
        return false;
    }
    let prior = format!("Grid confirmed Work {id} plan at version {v}.");
    if !brain.with_memory(|db|db.query_row("SELECT EXISTS(SELECT 1 FROM memories WHERE source_did=?1 AND content=?2 AND memory_type='event')",params![brain.did,prior],|r|r.get::<_,bool>(0))).unwrap_or(false){return false}
    let Some((body, steps)) = evidence(task, link).await else {
        return false;
    };
    let title = format!("Genesis · {task:?} evidence · {id}");
    if brain
        .with_memory(|db| save(db, current(), &title, &body))
        .is_err()
    {
        return false;
    }
    let items: Vec<_> = steps
        .iter()
        .enumerate()
        .map(|(i, text)| json!({"do":text,"by_tick":tick+120*(i as i64+1)}))
        .collect();
    let Some(Value::Object(data)) = json::parse(&json!({"version":v,"steps":items}).to_string())
    else {
        return false;
    };
    let Some(caller) = joined_caller(link) else {
        return false;
    };
    if !current() {
        return false;
    }
    if post_route(&caller, id, "plan", data, true).await {
        brain.remember(&format!("Grid confirmed revised Work {id} plan at version {}. Evidence saved for owner review.",v+1),tick);
        brain.lock_mind().work_waits.follow_up = true;
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-ACTPLAN-01
        #[test]
        fn survey_only(a in any::<bool>(),b in any::<bool>(),d in any::<bool>(),clock in any::<bool>(),space in any::<bool>()){
            let card=json!({"stage":"plan","owner_kind":"person","owner":"p","builder":if b{"me"}else{"them"},"plan_approved":a,"answer":{"accepted":true},"goal":if space{"Build my space for research"}else{"Battery research"},"plan":[{"done":d,"do":if clock{"clock"}else{"user plan"}},{"done":false,"do":"zones"}]});
            prop_assert_eq!(survey(&card,"me"),(b&&!a&&!d&&clock).then_some(if space{Task::Space}else{Task::Battery}));
        }
        // P-ACTPLAN-02
        #[test]
        fn page_changes(ours in any::<bool>(),seq in prop::collection::vec((any::<bool>(),0..4u8),1..12)){
            let db=Connection::open_in_memory().unwrap();
            db.execute_batch("CREATE TABLE wiki_pages(title TEXT UNIQUE,category,content,source,updated_at,created_at,version INTEGER DEFAULT 1)").unwrap();
            if !ours {db.execute_batch("INSERT INTO wiki_pages(title,source) VALUES ('page','owner')").unwrap();}
            let mut last=None;
            for (current,item) in seq{
                let changed=save(&db,current,"page",&item.to_string()).unwrap();
                prop_assert_eq!(changed,current&&ours&&last!=Some(item));
                if changed{last=Some(item)}
            }
        }
    }
}
