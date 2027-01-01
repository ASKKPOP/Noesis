//! P-AUTOSKILL-01. Learn the sequence of saved operations, never the draft prose.
use crate::{mind::notebook_task, store};
use rusqlite::{params, Connection};
const NAME: &str = "notebook_review";

pub(crate) fn acquire(db: &Connection, did: &str, goal: &str, revision: i64) {
    if learn(db, did, goal, revision).is_err() {
        eprintln!("Notebook workflow could not be saved. The note is intact.");
    }
}

fn learn(db: &Connection, did: &str, goal: &str, revision: i64) -> store::Result<()> {
    let tx = db.unchecked_transaction()?;

    // The marker outlives removal of the procedure. A later note must not undo deletion.
    tx.execute_batch("CREATE TABLE IF NOT EXISTS learned_workflows(
        did TEXT NOT NULL, name TEXT NOT NULL, first_id INTEGER NOT NULL, second_id INTEGER NOT NULL,
        PRIMARY KEY(did,name))")?;
    if tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM learned_workflows WHERE did=?1 AND name=?2)
        OR EXISTS(SELECT 1 FROM skills WHERE name=?2 COLLATE NOCASE)",
        params![did, NAME],
        |r| r.get::<_, bool>(0),
    )? || store::skill_count(&tx)? >= super::SKILLS_MAX
    {
        return Ok(());
    }
    let saves = {
        let mut q = tx.prepare(
            "SELECT MAX(r.memory_id),r.tick FROM activity_note_receipts r
            JOIN memories m ON m.id=r.memory_id AND m.source_did=r.did AND m.tick=r.tick
            WHERE r.did=? AND r.goal_id=? AND r.goal_revision=? AND m.memory_type='event'
            AND m.content GLOB 'Goal notebook draft · *'
            GROUP BY r.tick ORDER BY MAX(r.memory_id) DESC LIMIT 2",
        )?;
        let rows = q.query_map(params![did, goal, revision], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let [(last, b), (first, a)] = saves.as_slice() else {
        return Ok(());
    };
    let start = notebook_task(*a);
    let next = notebook_task(*b);
    let second = if start == next {
        "Repeat with a different example and compare the two drafts"
    } else {
        next
    };
    let description = "Review a simulated Grid goal using two private notebook drafts.";
    let instructions=format!("Choose one active goal. {start}. Save it as a hypothesis. {second}. Record an open question. Verify claims independently before relying on either draft.");
    let now = crate::brain::now_isoformat();
    tx.execute_batch(super::revisions::TABLES)?;
    store::skill_add(&tx, NAME, description, &instructions, &now)?;
    let id = tx.last_insert_rowid();
    tx.execute("INSERT INTO skill_versions VALUES(?,1,?,?,'experience','Two local notebook saves for one goal revision. Content unverified.',NULL,?)",
        params![id,description,instructions,now])?;
    tx.execute(
        "INSERT INTO learned_workflows VALUES(?,?,?,?)",
        params![did, NAME, first, last],
    )?;
    tx.commit()?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn library() -> Connection {
        let db = store::memory_only().unwrap();
        db.execute_batch("CREATE TABLE activity_note_receipts(did TEXT,memory_id INTEGER,goal_id TEXT,goal_revision INTEGER,tick INTEGER);").unwrap();
        db
    }
    fn note(db: &Connection, owner: &str, goal: &str, v: i64, t: i64) {
        store::record_event(db, "Goal notebook draft · secret", owner, t, "2027-01-01").unwrap();
        db.execute(
            "INSERT INTO activity_note_receipts VALUES (?,last_insert_rowid(),?,?,?)",
            params![owner, goal, v, t],
        )
        .unwrap();
    }
    #[test]
    fn distinct_saves() {
        let db = library();
        for t in [1, 1, 2] {
            note(&db, "me", "g", 1, t);
            acquire(&db, "me", "g", 1);
            assert_eq!(store::skill_count(&db).unwrap(), i64::from(t == 2));
        }
    }
    #[test]
    fn occupied_or_full_library_and_atomic_write() {
        let db = library();
        for t in 0..2 {
            note(&db, "me", "g", 1, t);
        }
        store::skill_add(&db, NAME, "original", "owner", "now").unwrap();
        learn(&db, "me", "g", 1).unwrap();
        assert_eq!(
            db.query_row("SELECT instructions FROM skills", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "owner"
        );
        db.execute("DELETE FROM skills", []).unwrap();
        for i in 0..super::super::SKILLS_MAX {
            store::skill_add(&db, &format!("s{i}"), "d", "i", "now").unwrap();
        }
        learn(&db, "me", "g", 1).unwrap();
        assert!(store::skill_get(&db, NAME).unwrap().is_none());
        db.execute_batch("DELETE FROM skills;CREATE TRIGGER stop BEFORE INSERT ON skills BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
        assert!(learn(&db, "me", "g", 1).is_err());
        db.execute_batch("DROP TRIGGER stop").unwrap();
        learn(&db, "me", "g", 1).unwrap();
        assert_eq!(store::skill_count(&db).unwrap(), 1);
        db.execute("DELETE FROM skills", []).unwrap();
        learn(&db, "me", "g", 1).unwrap();
        assert_eq!(store::skill_count(&db).unwrap(), 0);
    }

    #[test]
    fn p_autoskill_01() {
        use proptest::{
            prelude::*,
            test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
        };
        let seed = std::env::var("PBT_SEED")
            .unwrap_or_else(|_| "20270101".into())
            .parse::<u64>()
            .unwrap();
        eprintln!("P-AUTOSKILL-01 seed={seed} cases=1000");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases: 1000,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        runner.run(&prop::collection::vec((0..8u8,0..5i64),1..16), |ops|{
            let db=library();
            let mut ticks=std::collections::HashSet::new();
            let mut removed=false;
            for (op,t) in ops{
                if op==7{
                    removed |= ticks.len()>=2;
                    db.execute("DELETE FROM skills",[]).unwrap();
                }else{
                    note(&db,if op==0{"other"}else{"me"},if op==1{"other"}else{"g"},if op==2{2}else{1},t);
                    if op>=3 {ticks.insert(t);}
                }
                learn(&db,"me","g",1).unwrap();
                let expected=ticks.len()>=2&&!removed;
                prop_assert_eq!(store::skill_count(&db).unwrap(),i64::from(expected));
                if expected{
                    let row=db.query_row("SELECT v.instructions FROM skill_versions v JOIN skills s ON s.id=v.skill_id WHERE v.version=1 AND s.usage_count=0",[],|r|r.get::<_,String>(0)).unwrap();
                    prop_assert!(!row.contains("secret"));
                }
            }
            Ok(())
        }).unwrap();
    }

    #[test]
    fn factual_tools_skip_notebook_and_keep_matching_events() {
        use crate::brain::{Brain, LlmSettings, Provider, Settings};
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        let brain = Brain::open_automatic(&Settings {
            yaml: "identity: {name: Iris}".into(),
            did: "did:noesis:nous:iris".into(),
            location: "Here".into(),
            grid_name: "genesis".into(),
            data_dir: Some(dir.path().to_owned()),
            llm: LlmSettings {
                provider: Provider::Ollama {
                    host: "http://127.0.0.1:9".into(),
                },
                model: "qwen3:4b".into(),
            },
        })
        .unwrap();
        brain.remember("orchard ticket 47", 1);
        brain.remember("Goal notebook draft · orchard invented", 2);
        let tools = super::super::OwnTools {
            brain: Arc::new(brain),
            tick: Arc::new(|| 3),
            ask: None,
            plan: None,
            propose: None,
        };
        let input = noesis_brain::json::parse(r#"{"query":"orchard","limit":5}"#).unwrap();
        for tool in ["memory_recent", "memory_search"] {
            let out = tools.run(tool, &input).unwrap();
            assert!(out.contains("ticket 47"));
            assert!(!out.contains("invented"));
        }
    }
}
