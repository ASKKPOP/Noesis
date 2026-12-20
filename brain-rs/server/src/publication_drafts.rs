//! Owner-local draft-only publication storage. No wire dispatch caller.
use crate::durable_telos;
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS publication_drafts(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, draft_json TEXT NOT NULL, revoked INTEGER NOT NULL
);";
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Draft {
    did: String,
    goal_id: String,
    goal_revision: u64,
    grid_name: String,
    grid_origin: String,
    sender: String,
    community_id: String,
    work_id: String,
    work_revision: u64,
    send_key: String,
    content_hash: String,
    charter_hash: String,
    policy: String,
    expiry_tick: u64,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Command {
    Save(Box<Draft>),
    Revoke { did: String, send_key: String },
}
fn valid_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, c)| {
            if [8, 13, 18, 23].contains(&i) {
                c == b'-'
            } else {
                c.is_ascii_digit() || (b'a'..=b'f').contains(&c)
            }
        })
}
fn valid_version(value: u64) -> bool {
    value > 0 && value < (1u64 << 53)
}
fn hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
impl Draft {
    fn valid(&self) -> bool {
        let body = format!(
            "Work Card {} was independently verified and completed (revision {}).",
            self.work_id, self.work_revision
        );
        valid_uuid(&self.work_id)
            && valid_uuid(&self.community_id)
            && valid_uuid(&self.send_key)
            && valid_version(self.goal_revision)
            && valid_version(self.work_revision)
            && valid_version(self.expiry_tick)
            && hex(&self.charter_hash)
            && self.policy == "work-completion-v1"
            && self.content_hash == format!("{:x}", Sha256::digest(body.as_bytes()))
    }
    fn current(&self, telos: &TelosManager, scope: Option<(&str, &str, &str)>) -> bool {
        scope == Some((&self.grid_name, &self.grid_origin, &self.sender))
            && telos.goals.iter().any(|g| {
                g.id == self.goal_id
                    && g.revision == self.goal_revision
                    && g.status == GoalStatus::Active
            })
    }
}
fn err(_: impl std::fmt::Display) -> String {
    "publication draft unavailable".into()
}
/// P-GOALPUBLISH-03. All reads and writes are scoped to the live goal revision and joined Grid.
pub(crate) fn drafts(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    scope: Option<(&str, &str, &str)>,
    body: Option<&[u8]>,
) -> Result<Value, String> {
    conn.execute_batch(SCHEMA).map_err(err)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    durable_telos::snapshot(&tx, did, telos)?;
    if let Some(body) = body {
        match serde_json::from_slice::<Command>(body).map_err(err)? {
            Command::Save(draft)
                if draft.did == did && draft.valid() && draft.current(telos, scope) =>
            {
                let prior: Option<(String, String)> = tx
                    .query_row(
                        "SELECT did,draft_json FROM publication_drafts WHERE send_key=?",
                        [&draft.send_key],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()
                    .map_err(err)?;
                if let Some((held, raw)) = prior {
                    if held != did || serde_json::from_str::<Draft>(&raw).map_err(err)? != *draft {
                        return Err("publication key already bound".into());
                    }
                } else {
                    tx.execute(
                        "INSERT INTO publication_drafts VALUES (?,?,?,0)",
                        params![
                            draft.send_key,
                            did,
                            serde_json::to_string(&draft).map_err(err)?
                        ],
                    )
                    .map_err(err)?;
                }
            }
            Command::Revoke {
                did: actor,
                send_key,
            } if actor == did => {
                if tx
                    .execute(
                        "UPDATE publication_drafts SET revoked=1 WHERE did=? AND send_key=?",
                        params![did, send_key],
                    )
                    .map_err(err)?
                    != 1
                {
                    return Err("unknown publication draft".into());
                }
            }
            _ => return Err("stale publication draft".into()),
        }
    }
    let rows = {
        let mut stmt = tx
            .prepare("SELECT draft_json,revoked FROM publication_drafts WHERE did=? ORDER BY rowid")
            .map_err(err)?;
        let mapped = stmt
            .query_map([did], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))
            })
            .map_err(err)?;
        let mut rows = Vec::new();
        for row in mapped {
            let (raw, revoked) = row.map_err(err)?;
            let draft: Draft = serde_json::from_str(&raw).map_err(err)?;
            if !draft.valid() || draft.did != did {
                return Err("invalid publication draft storage".into());
            }
            let state = if revoked {
                "revoked"
            } else if draft.current(telos, scope) {
                "draft"
            } else {
                "held"
            };
            let mut value = serde_json::to_value(&draft).map_err(err)?;
            value["state"] = json!(state);
            rows.push(value);
        }
        rows
    };
    tx.commit().map_err(err)?;
    Ok(
        json!({"did":did,"publication_active":false,"drafts":rows,"scope":scope.map(|(name,origin,sender)|json!({"grid_name":name,"grid_origin":origin,"sender":sender}))}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use noesis_brain::telos::TelosManager;
    use proptest::prelude::*;
    #[test]
    fn p_goalpublish_03_draft_sequences() {
        use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1729);
        let cases = std::env::var("PBT_CASES")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(1000);
        eprintln!("P-GOALPUBLISH-03 seed={seed} cases={cases}");
        let mut seed_bytes = [0; 32];
        seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
        );
        let scope = Some((
            "genesis",
            "https://example.invalid",
            "did:civic:noesis:fixture",
        ));
        runner.run(&prop::collection::vec(0u8..7,1..12),|ops|{
            let dir=tempfile::tempdir().unwrap();let path=dir.path().join("ledger.db");
            let mut conn=Connection::open(&path).unwrap();conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
            let config=TelosManager::from_config(&["private goal"],&[],&[]);
            let mut telos=durable_telos::open(&mut conn,"fixture",&config,false).unwrap();
            let work="a0000000-0000-0000-0000-000000000001";let key="a0000000-0000-0000-0000-000000000002";
            let content_hash=format!("{:x}",Sha256::digest(format!("Work Card {work} was independently verified and completed (revision 2).")));
            let cmd=json!({"action":"save","did":"fixture","goal_id":"g-1","goal_revision":1,"grid_name":"genesis","grid_origin":"https://example.invalid",
                "sender":"did:civic:noesis:fixture","community_id":"a0000000-0000-0000-0000-000000000003","work_id":work,"work_revision":2,"send_key":key,
                "content_hash":content_hash,"charter_hash":"0".repeat(64),"policy":"work-completion-v1","expiry_tick":480});
            let bytes=serde_json::to_vec(&cmd).unwrap();
            let mut current=true;let mut saved=false;let mut revoked=false;
            for op in ops{
                match op{
                    0=>{let res=drafts(&mut conn,"fixture",&mut telos,scope,Some(&bytes));prop_assert_eq!(res.is_ok(),current);if current{saved=true;}},
                    1=>{prop_assert!(drafts(&mut conn,"fixture",&mut telos,Some(("other","https://example.invalid","did:civic:noesis:fixture")),Some(&bytes)).is_err());},
                    2=>{let mut bad=cmd.clone();bad["content_hash"]=json!("1".repeat(64));prop_assert!(drafts(&mut conn,"fixture",&mut telos,scope,Some(&serde_json::to_vec(&bad).unwrap())).is_err());},
                    3 if saved=>{drafts(&mut conn,"fixture",&mut telos,scope,Some(&serde_json::to_vec(&json!({"action":"revoke","did":"fixture","send_key":key})).unwrap())).unwrap();revoked=true;},
                    4|5=>{let rev=telos.revision;durable_telos::change(&conn,"fixture",&mut telos,rev,|m|{if op==4{m.goals[0].priority=0.99;}else{m.goals[0].abandon();}}).unwrap();current=false;},
                    6=>{drop(conn);conn=Connection::open(&path).unwrap();telos=durable_telos::open(&mut conn,"fixture",&config,false).unwrap();},
                    _=>{}
                }
                let result=drafts(&mut conn,"fixture",&mut telos,scope,None).unwrap();
                prop_assert_eq!(result["publication_active"].as_bool(),Some(false));
                prop_assert_eq!(result["drafts"].as_array().unwrap().len(),usize::from(saved));
                if saved{prop_assert_eq!(result["drafts"][0]["state"].as_str(),Some(if revoked{"revoked"}else if current{"draft"}else{"held"}));}
            }
            Ok(())
        }).unwrap();
    }
}
