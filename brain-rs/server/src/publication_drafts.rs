//! Owner-local publication drafts and prepared exact withdrawal reconciliation.
use crate::durable_telos;
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS publication_drafts(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, draft_json TEXT NOT NULL, revoked INTEGER NOT NULL
);";
const CLOSURE_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS publication_closures(
 send_key TEXT PRIMARY KEY, did TEXT NOT NULL, confirmed INTEGER NOT NULL, receipt_json TEXT
);";
const SEND_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS publication_sends(send_key TEXT PRIMARY KEY,did TEXT NOT NULL,receipt_json TEXT);";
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
    fn goal_current(&self, telos: &TelosManager) -> bool {
        telos.goals.iter().any(|g| {
            g.id == self.goal_id
                && g.revision == self.goal_revision
                && g.status == GoalStatus::Active
        })
    }
    fn current(&self, telos: &TelosManager, scope: Option<(&str, &str, &str)>) -> bool {
        scope == Some((&self.grid_name, &self.grid_origin, &self.sender))
            && self.goal_current(telos)
    }
    fn scope(&self) -> (&str, &str, &str) {
        (&self.grid_name, &self.grid_origin, &self.sender)
    }
    fn binding(&self) -> Value {
        json!({"sender":self.sender,"community_id":self.community_id,"work_id":self.work_id,"work_revision":self.work_revision,
        "send_key":self.send_key,"content_hash":self.content_hash,"charter_hash":self.charter_hash,"policy":self.policy,"expiry_tick":self.expiry_tick})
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
    conn.execute_batch(CLOSURE_SCHEMA).map_err(err)?;
    conn.execute_batch(SEND_SCHEMA).map_err(err)?;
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
            if revoked || !draft.goal_current(telos) {
                tx.execute(
                    "INSERT OR IGNORE INTO publication_closures VALUES (?,?,0,NULL)",
                    params![draft.send_key, did],
                )
                .map_err(err)?;
            }
            let closure:Option<(bool,Option<String>)>=tx.query_row("SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",params![draft.send_key,did],
                |r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(err)?;
            let mut value = serde_json::to_value(&draft).map_err(err)?;
            value["state"] = json!(state);
            value["closure_state"] = json!(match &closure {
                Some((true, _)) => "confirmed",
                Some(_) => "pending",
                None => "none",
            });
            value["closure_receipt"] = match closure.and_then(|(_, r)| r) {
                Some(raw) => serde_json::from_str(&raw).map_err(err)?,
                None => Value::Null,
            };
            let send: Option<Option<String>> = tx
                .query_row(
                    "SELECT receipt_json FROM publication_sends WHERE send_key=? AND did=?",
                    params![draft.send_key, did],
                    |r| r.get(0),
                )
                .optional()
                .map_err(err)?;
            value["send_state"] = json!(match &send {
                None => "none",
                Some(None) => "pending",
                Some(Some(_)) => "confirmed",
            });
            value["send_receipt"] = match send.flatten() {
                Some(raw) => serde_json::from_str(&raw).map_err(err)?,
                None => Value::Null,
            };
            rows.push(value);
        }
        rows
    };
    tx.commit().map_err(err)?;
    Ok(
        json!({"did":did,"publication_active":false,"drafts":rows,"scope":scope.map(|(name,origin,sender)|json!({"grid_name":name,"grid_origin":origin,"sender":sender}))}),
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoteConsent {
    sender: String,
    community_id: String,
    work_id: String,
    work_revision: u64,
    send_key: String,
    content_hash: String,
    charter_hash: String,
    policy: String,
    expiry_tick: u64,
    approved_tick: u64,
    revision: u64,
    state: String,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoteReceipt {
    send_key: String,
    post_id: String,
    posted_tick: u64,
    content_hash: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoteStatus {
    consent: RemoteConsent,
    receipt: Option<RemoteReceipt>,
}
fn remote_closure(d: &Draft, response: &RemoteStatus) -> bool {
    let c = &response.consent;
    c.sender == d.sender
        && c.community_id == d.community_id
        && c.work_id == d.work_id
        && c.work_revision == d.work_revision
        && c.send_key == d.send_key
        && c.content_hash == d.content_hash
        && c.charter_hash == d.charter_hash
        && c.policy == d.policy
        && c.expiry_tick == d.expiry_tick
        && c.approved_tick < c.expiry_tick
        && matches!(
            (c.state.as_str(), c.revision),
            ("approved", 1) | ("revoked", 2)
        )
        && response.receipt.as_ref().is_none_or(|r| {
            r.send_key == d.send_key
                && valid_uuid(&r.post_id)
                && r.content_hash == d.content_hash
                && r.posted_tick >= c.approved_tick
                && r.posted_tick < c.expiry_tick
        })
}
fn closure_draft(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    scope: (&str, &str, &str),
    key: &str,
) -> Result<Option<(Draft, bool)>, String> {
    let snapshot = drafts(conn, did, telos, Some(scope), None)?;
    let Some(row) = snapshot["drafts"].as_array().and_then(|rows| {
        rows.iter().find(|r| {
            r["send_key"] == key
                && matches!(r["closure_state"].as_str(), Some("pending" | "confirmed"))
        })
    }) else {
        return Ok(None);
    };
    let confirmed = row["closure_state"] == "confirmed";
    let mut value = row.clone();
    let obj = value.as_object_mut().ok_or("invalid stored draft")?;
    for field in [
        "state",
        "closure_state",
        "closure_receipt",
        "send_state",
        "send_receipt",
    ] {
        obj.remove(field);
    }
    let draft: Draft = serde_json::from_value(value).map_err(err)?;
    Ok((draft.scope() == scope).then_some((draft, confirmed)))
}
fn confirm_closure(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    scope: (&str, &str, &str),
    draft: &Draft,
    response: RemoteStatus,
) -> bool {
    if !remote_closure(draft, &response) || response.consent.state != "revoked" {
        return false;
    }
    let outcome = (|| -> Result<bool, String> {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        durable_telos::snapshot(&tx, did, telos)?;
        let row: Option<(String, bool)> = tx
            .query_row(
                "SELECT draft_json,revoked FROM publication_drafts WHERE send_key=? AND did=?",
                params![draft.send_key, did],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(err)?;
        let Some((raw, revoked)) = row else {
            return Ok(false);
        };
        let held: Draft = serde_json::from_str(&raw).map_err(err)?;
        if held != *draft || held.scope() != scope || (!revoked && held.goal_current(telos)) {
            return Ok(false);
        }
        let closure:Option<(bool,Option<String>)>=tx.query_row("SELECT confirmed,receipt_json FROM publication_closures WHERE send_key=? AND did=?",params![draft.send_key,did],
    |r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(err)?;
        let Some((confirmed, prior)) = closure else {
            return Ok(false);
        };
        if confirmed {
            let prior: Option<RemoteReceipt> = prior
                .as_deref()
                .map(serde_json::from_str)
                .transpose()
                .map_err(err)?;
            tx.commit().map_err(err)?;
            return Ok(prior == response.receipt);
        }
        let receipt = response
            .receipt
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(err)?;
        tx.execute(
            "UPDATE publication_closures SET confirmed=1,receipt_json=? WHERE send_key=? AND did=?",
            params![receipt, draft.send_key, did],
        )
        .map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(true)
    })();
    outcome.unwrap_or(false)
}
async fn closure_call(
    link: &crate::grid::GridLink,
    client: &reqwest::Client,
    body: Value,
) -> Option<RemoteStatus> {
    if !matches!(body["action"].as_str(), Some("status" | "withdraw"))
        || body["sender"] != link.tokens.civic_did()
    {
        return None;
    }
    let response = client
        .post(format!(
            "{}/api/v1/civic/community-publisher",
            link.base_url
        ))
        .bearer_auth(link.tokens.token())
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    if bytes.len() > 64_000 {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}
/// Actual authenticated withdrawal/status transport. No scheduler can activate it yet.
pub async fn reconcile_closure_connected(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    grid_name: &str,
    key: &str,
    link: &crate::grid::GridLink,
    activated: bool,
) -> &'static str {
    if !activated {
        return "inactive";
    }
    let scope = (grid_name, link.base_url.as_str(), link.tokens.civic_did());
    let Ok(Some((draft, confirmed))) = closure_draft(conn, did, telos, scope, key) else {
        return "held";
    };
    if confirmed {
        return "revoked";
    }
    let Ok(client) = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(std::time::Duration::from_secs(10))
        .build()
    else {
        return "pending";
    };
    let Some(remote) = closure_call(
        link,
        &client,
        json!({"action":"status","sender":draft.sender,"send_key":key}),
    )
    .await
    else {
        return "pending";
    };
    if !remote_closure(&draft, &remote) {
        return "pending";
    }
    if remote.consent.state == "revoked" {
        return if confirm_closure(conn, did, telos, scope, &draft, remote) {
            "revoked"
        } else {
            "pending"
        };
    }
    let Ok(Some((now, false))) = closure_draft(conn, did, telos, scope, key) else {
        return "held";
    };
    if now != draft {
        return "held";
    }
    let mut body = draft.binding();
    body["action"] = json!("withdraw");
    body["revision"] = json!(1);
    let Some(response) = closure_call(link, &client, body).await else {
        return "pending";
    };
    if confirm_closure(conn, did, telos, scope, &draft, response) {
        "revoked"
    } else {
        "pending"
    }
}

fn publication_draft(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    scope: (&str, &str, &str),
    key: &str,
) -> Option<(Draft, String, String)> {
    let snapshot = drafts(conn, did, telos, Some(scope), None).ok()?;
    let mut row = snapshot["drafts"]
        .as_array()?
        .iter()
        .find(|r| r["send_key"] == key)?
        .clone();
    let state = row["state"].as_str()?.to_string();
    let send = row["send_state"].as_str()?.to_string();
    for field in [
        "state",
        "closure_state",
        "closure_receipt",
        "send_state",
        "send_receipt",
    ] {
        row.as_object_mut()?.remove(field);
    }
    let d: Draft = serde_json::from_value(row).ok()?;
    (d.scope() == scope).then_some((d, state, send))
}
fn claim_publication(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    scope: (&str, &str, &str),
    draft: &Draft,
) -> bool {
    let result = (|| -> Result<bool, String> {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        durable_telos::snapshot(&tx, did, telos)?;
        let held: Option<(String, bool)> = tx
            .query_row(
                "SELECT draft_json,revoked FROM publication_drafts WHERE send_key=? AND did=?",
                params![draft.send_key, did],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(err)?;
        let Some((raw, false)) = held else {
            return Ok(false);
        };
        if serde_json::from_str::<Draft>(&raw).map_err(err)? != *draft
            || !draft.current(telos, Some(scope))
        {
            return Ok(false);
        }
        let count = tx
            .execute(
                "INSERT OR IGNORE INTO publication_sends VALUES(?,?,NULL)",
                params![draft.send_key, did],
            )
            .map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(count == 1)
    })();
    result.unwrap_or(false)
}
fn record_publication(
    conn: &mut Connection,
    did: &str,
    scope: (&str, &str, &str),
    draft: &Draft,
    status: &RemoteStatus,
) -> bool {
    if !remote_closure(draft, status) || status.receipt.is_none() {
        return false;
    }
    let result = (|| -> Result<bool, String> {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        let raw: Option<String> = tx
            .query_row(
                "SELECT draft_json FROM publication_drafts WHERE send_key=? AND did=?",
                params![draft.send_key, did],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        let Some(raw) = raw else {
            return Ok(false);
        };
        if draft.scope() != scope || serde_json::from_str::<Draft>(&raw).map_err(err)? != *draft {
            return Ok(false);
        }
        let prior: Option<Option<String>> = tx
            .query_row(
                "SELECT receipt_json FROM publication_sends WHERE send_key=? AND did=?",
                params![draft.send_key, did],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if let Some(Some(raw)) = prior {
            let prior: RemoteReceipt = serde_json::from_str(&raw).map_err(err)?;
            tx.commit().map_err(err)?;
            return Ok(Some(prior) == status.receipt);
        }
        let raw = serde_json::to_string(status.receipt.as_ref().unwrap()).map_err(err)?;
        let count=tx.execute("INSERT INTO publication_sends VALUES(?,?,?) ON CONFLICT(send_key) DO UPDATE SET receipt_json=excluded.receipt_json WHERE did=excluded.did",params![draft.send_key,did,raw]).map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(count == 1)
    })();
    result.unwrap_or(false)
}
/// No production constructor before signed Stage 5 release gates.
pub struct SignedPublicationReadiness {
    _private: (),
}
async fn publish_call<T: serde::de::DeserializeOwned>(
    link: &crate::grid::GridLink,
    client: &reqwest::Client,
    body: Value,
) -> Option<T> {
    if !matches!(body["action"].as_str(), Some("status" | "publish"))
        || body["sender"] != link.tokens.civic_did()
    {
        return None;
    }
    let response = client
        .post(format!(
            "{}/api/v1/civic/community-publisher",
            link.base_url
        ))
        .bearer_auth(link.tokens.token())
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    if bytes.len() > 64_000 {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}
/// Actual selected-draft publisher, reachable only with a trusted readiness seal and current policy.
#[allow(clippy::too_many_arguments)]
pub async fn configured_publication_tick(
    conn: &mut Connection,
    did: &str,
    telos: &mut TelosManager,
    grid_name: &str,
    key: &str,
    link: &crate::grid::GridLink,
    readiness: Option<&SignedPublicationReadiness>,
    current_policy: &dyn Fn() -> bool,
) -> &'static str {
    if readiness.is_none() || !current_policy() {
        return "inactive";
    }
    let scope = (grid_name, link.base_url.as_str(), link.tokens.civic_did());
    let Some((draft, state, send)) = publication_draft(conn, did, telos, scope, key) else {
        return "held";
    };
    if send == "confirmed" {
        return "published";
    }
    if state != "draft" && send != "pending" {
        return "held";
    }
    let Ok(client) = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(std::time::Duration::from_secs(10))
        .build()
    else {
        return "held";
    };
    let Some(mut remote): Option<RemoteStatus> = publish_call(
        link,
        &client,
        json!({"action":"status","sender":draft.sender,"send_key":key}),
    )
    .await
    else {
        return if send == "pending" { "pending" } else { "held" };
    };
    if !remote_closure(&draft, &remote) {
        return if send == "pending" { "pending" } else { "held" };
    }
    if remote.receipt.is_some() {
        return if record_publication(conn, did, scope, &draft, &remote) {
            "published"
        } else {
            "pending"
        };
    }
    if send == "pending" {
        return "pending";
    }
    if remote.consent.state != "approved"
        || !current_policy()
        || !claim_publication(conn, did, telos, scope, &draft)
    {
        return "held";
    }
    if !current_policy() {
        return "pending";
    }
    let mut body = draft.binding();
    body["action"] = json!("publish");
    body["revision"] = json!(1);
    let Some(receipt): Option<RemoteReceipt> = publish_call(link, &client, body).await else {
        return "pending";
    };
    remote.receipt = Some(receipt);
    if record_publication(conn, did, scope, &draft, &remote) {
        "published"
    } else {
        "pending"
    }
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
        runner.run(&prop::collection::vec(0u8..8,1..12),|ops|{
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
            let mut current=true;let mut saved=false;let mut revoked=false;let mut spent=false;
            for op in ops{
                match op{
                    0=>{let res=drafts(&mut conn,"fixture",&mut telos,scope,Some(&bytes));prop_assert_eq!(res.is_ok(),current);if current{saved=true;}},
                    1=>{prop_assert!(drafts(&mut conn,"fixture",&mut telos,Some(("other","https://example.invalid","did:civic:noesis:fixture")),Some(&bytes)).is_err());},
                    2=>{let mut bad=cmd.clone();bad["content_hash"]=json!("1".repeat(64));prop_assert!(drafts(&mut conn,"fixture",&mut telos,scope,Some(&serde_json::to_vec(&bad).unwrap())).is_err());},
                    3 if saved=>{drafts(&mut conn,"fixture",&mut telos,scope,Some(&serde_json::to_vec(&json!({"action":"revoke","did":"fixture","send_key":key})).unwrap())).unwrap();revoked=true;},
                    4|5=>{let rev=telos.revision;durable_telos::change(&conn,"fixture",&mut telos,rev,|m|{if op==4{m.goals[0].priority=0.99;}else{m.goals[0].abandon();}}).unwrap();current=false;},
                    6=>{drop(conn);conn=Connection::open(&path).unwrap();telos=durable_telos::open(&mut conn,"fixture",&config,false).unwrap();},
                    7 if saved=>{
                        let (d,_,_)=publication_draft(&mut conn,"fixture",&mut telos,scope.unwrap(),key).unwrap();
                        prop_assert_eq!(claim_publication(&mut conn,"fixture",&mut telos,scope.unwrap(),&d),current&&!revoked&&!spent);
                        spent=spent||(current&&!revoked);
                    }
                    _=>{}
                }
                let result=drafts(&mut conn,"fixture",&mut telos,scope,None).unwrap();
                prop_assert_eq!(result["publication_active"].as_bool(),Some(false));
                prop_assert_eq!(result["drafts"].as_array().unwrap().len(),usize::from(saved));
                if saved{
                    prop_assert_eq!(result["drafts"][0]["state"].as_str(),Some(if revoked{"revoked"}else if current{"draft"}else{"held"}));
                    prop_assert_eq!(result["drafts"][0]["closure_state"].as_str(),Some(if revoked || !current {"pending"}else{"none"}));
                    prop_assert_eq!(result["drafts"][0]["send_state"].as_str(),Some(if spent {"pending"}else{"none"}));
                    prop_assert_eq!(closure_draft(&mut conn,"fixture",&mut telos,scope.unwrap(),key).unwrap().is_some(),revoked || !current);
                    prop_assert!(closure_draft(&mut conn,"fixture",&mut telos,("other","https://example.invalid","did:civic:noesis:fixture"),key).unwrap().is_none());
                }
            }
            Ok(())
        }).unwrap();
    }
    #[test]
    fn p_goalpubclose_02_exact_response() {
        use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1729);
        let mut seed_bytes = [0; 32];
        seed_bytes[..8].copy_from_slice(&seed.to_le_bytes());
        eprintln!("P-GOALPUBCLOSE-02 and P-GOALPUBSEND-01 seed={seed} cases=10000");
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases: 10000,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes),
        );
        let d = Draft {
            did: "fixture".into(),
            goal_id: "g-1".into(),
            goal_revision: 1,
            grid_name: "genesis".into(),
            grid_origin: "https://example.invalid".into(),
            sender: "did:civic:noesis:fixture".into(),
            community_id: "a0000000-0000-0000-0000-000000000003".into(),
            work_id: "a0000000-0000-0000-0000-000000000001".into(),
            work_revision: 2,
            send_key: "a0000000-0000-0000-0000-000000000002".into(),
            content_hash: "a".repeat(64),
            charter_hash: "0".repeat(64),
            policy: "work-completion-v1".into(),
            expiry_tick: 500,
        };
        runner.run(&(any::<bool>(),any::<bool>(),any::<bool>(),any::<bool>(),any::<bool>(),any::<bool>()),|(sender,key,revision,content,time,approved)|{
            let mut consent = d.binding();
            consent["sender"]=json!(if sender { d.sender.as_str() } else {"foreign"});
            consent["send_key"]=json!(if key {d.send_key.as_str()} else {"changed"});
            consent["revision"]=json!(if revision {if approved {1}else{2}} else {3});
            consent["approved_tick"]=json!(10);
            consent["state"]=json!(if approved {"approved"}else{"revoked"});
            let value=json!({"consent":consent,"receipt":{"send_key":d.send_key,"post_id":"a0000000-0000-0000-0000-000000000004",
             "posted_tick":if time {20}else{500},"content_hash":if content {d.content_hash.as_str()}else{"changed"}}});
            let remote:RemoteStatus=serde_json::from_value(value).unwrap();
            prop_assert_eq!(remote_closure(&d,&remote),sender&&key&&revision&&content&&time);
            Ok(())
        }).unwrap();
    }

    #[tokio::test]
    async fn p_goalpubclose_02_authenticated_lost_reply() {
        use axum::{
            extract::State,
            http::{HeaderMap, StatusCode},
            routing::post,
            Router,
        };
        use std::sync::{Arc, Mutex};
        struct Fixture {
            binding: Value,
            receipt: Value,
            calls: Vec<String>,
            revoked: bool,
        }
        async fn endpoint(
            State(state): State<Arc<Mutex<Fixture>>>,
            headers: HeaderMap,
            body: String,
        ) -> (StatusCode, String) {
            let body: Value = serde_json::from_str(&body).unwrap();
            assert!(headers["authorization"]
                .to_str()
                .unwrap()
                .starts_with("Bearer "));
            let mut s = state.lock().unwrap();
            assert_eq!(body["sender"], s.binding["sender"]);
            let action = body["action"].as_str().unwrap().to_string();
            s.calls.push(action.clone());
            if action == "withdraw" {
                let mut expected = s.binding.clone();
                expected["action"] = json!("withdraw");
                expected["revision"] = json!(1);
                assert_eq!(body, expected);
                s.revoked = true;
                return (StatusCode::SERVICE_UNAVAILABLE, Value::Null.to_string());
            }
            assert_eq!(action, "status");
            let mut consent = s.binding.clone();
            consent["approved_tick"] = json!(10);
            consent["state"] = json!(if s.revoked { "revoked" } else { "approved" });
            consent["revision"] = json!(if s.revoked { 2 } else { 1 });
            (
                StatusCode::OK,
                json!({"consent":consent,"receipt":s.receipt}).to_string(),
            )
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let sender = "did:civic:noesis:fixture";
        let scope = ("genesis", origin.as_str(), sender);
        let work = "a0000000-0000-0000-0000-000000000001";
        let key = "a0000000-0000-0000-0000-000000000002";
        let content_hash = format!(
            "{:x}",
            Sha256::digest(format!(
                "Work Card {work} was independently verified and completed (revision 2)."
            ))
        );
        let d:Draft=serde_json::from_value(json!({"did":"fixture","goal_id":"g-1","goal_revision":1,"grid_name":"genesis",
          "grid_origin":origin,"sender":sender,"community_id":"a0000000-0000-0000-0000-000000000003","work_id":work,
          "work_revision":2,"send_key":key,"content_hash":content_hash,"charter_hash":"0".repeat(64),"policy":"work-completion-v1","expiry_tick":500})).unwrap();
        let receipt = json!({"send_key":key,"post_id":"a0000000-0000-0000-0000-000000000004","posted_tick":20,"content_hash":content_hash});
        let state = Arc::new(Mutex::new(Fixture {
            binding: d.binding(),
            receipt: receipt.clone(),
            calls: vec![],
            revoked: false,
        }));
        let router = Router::new()
            .route("/api/v1/civic/community-publisher", post(endpoint))
            .with_state(state.clone());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let tokens = Arc::new(crate::grid::TokenManager::test_identity(
            "did:noesis:nous:fixture",
            sender,
        ));
        let link = crate::grid::GridLink::new(&origin, tokens);
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let config = TelosManager::from_config(&["private goal"], &[], &[]);
        let mut telos = durable_telos::open(&mut conn, "fixture", &config, false).unwrap();
        let mut save = serde_json::to_value(&d).unwrap();
        save["action"] = json!("save");
        drafts(
            &mut conn,
            "fixture",
            &mut telos,
            Some(scope),
            Some(&serde_json::to_vec(&save).unwrap()),
        )
        .unwrap();
        assert_eq!(
            reconcile_closure_connected(
                &mut conn, "fixture", &mut telos, "genesis", key, &link, true
            )
            .await,
            "held"
        );
        let rev = telos.revision;
        durable_telos::change(&conn, "fixture", &mut telos, rev, |m| m.goals[0].abandon()).unwrap();
        assert_eq!(
            reconcile_closure_connected(
                &mut conn, "fixture", &mut telos, "genesis", key, &link, false
            )
            .await,
            "inactive"
        );
        assert!(state.lock().unwrap().calls.is_empty());
        assert_eq!(
            reconcile_closure_connected(
                &mut conn, "fixture", &mut telos, "genesis", key, &link, true
            )
            .await,
            "pending"
        );
        assert_eq!(
            reconcile_closure_connected(
                &mut conn, "fixture", &mut telos, "genesis", key, &link, true
            )
            .await,
            "revoked"
        );
        assert_eq!(
            reconcile_closure_connected(
                &mut conn, "fixture", &mut telos, "genesis", key, &link, true
            )
            .await,
            "revoked"
        );
        let result = drafts(&mut conn, "fixture", &mut telos, Some(scope), None).unwrap();
        assert_eq!(result["drafts"][0]["closure_state"], "confirmed");
        assert_eq!(result["drafts"][0]["closure_receipt"], receipt);
        assert_eq!(
            state.lock().unwrap().calls,
            ["status", "withdraw", "status"]
        );
        server.abort();
    }
    #[tokio::test]
    async fn p_goalpubsend_01_authenticated_lost_reply() {
        use axum::{
            extract::State,
            http::{HeaderMap, StatusCode},
            routing::post,
            Router,
        };
        use std::sync::{Arc, Mutex};
        struct Fixture {
            binding: Value,
            receipt: Value,
            calls: Vec<String>,
            published: bool,
        }
        async fn endpoint(
            State(state): State<Arc<Mutex<Fixture>>>,
            headers: HeaderMap,
            body: String,
        ) -> (StatusCode, String) {
            let body: Value = serde_json::from_str(&body).unwrap();
            assert!(headers["authorization"]
                .to_str()
                .unwrap()
                .starts_with("Bearer "));
            let mut s = state.lock().unwrap();
            assert_eq!(body["sender"], s.binding["sender"]);
            let action = body["action"].as_str().unwrap().to_string();
            s.calls.push(action.clone());
            if action == "publish" {
                let mut expected = s.binding.clone();
                expected["action"] = json!("publish");
                expected["revision"] = json!(1);
                assert_eq!(body, expected);
                s.published = true;
                return (StatusCode::SERVICE_UNAVAILABLE, Value::Null.to_string());
            }
            assert_eq!(action, "status");
            let mut consent = s.binding.clone();
            consent["approved_tick"] = json!(10);
            consent["state"] = json!("approved");
            consent["revision"] = json!(1);
            (
                StatusCode::OK,
                json!({"consent":consent,"receipt":if s.published{s.receipt.clone()}else{Value::Null}}).to_string(),
            )
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let sender = "did:civic:noesis:fixture";
        let scope = ("genesis", origin.as_str(), sender);
        let work = "a0000000-0000-0000-0000-000000000001";
        let key = "a0000000-0000-0000-0000-000000000002";
        let content_hash = format!(
            "{:x}",
            Sha256::digest(format!(
                "Work Card {work} was independently verified and completed (revision 2)."
            ))
        );
        let d:Draft=serde_json::from_value(json!({"did":"fixture","goal_id":"g-1","goal_revision":1,"grid_name":"genesis",
          "grid_origin":origin,"sender":sender,"community_id":"a0000000-0000-0000-0000-000000000003","work_id":work,
          "work_revision":2,"send_key":key,"content_hash":content_hash,"charter_hash":"0".repeat(64),"policy":"work-completion-v1","expiry_tick":500})).unwrap();
        let receipt = json!({"send_key":key,"post_id":"a0000000-0000-0000-0000-000000000004","posted_tick":20,"content_hash":content_hash});
        let state = Arc::new(Mutex::new(Fixture {
            binding: d.binding(),
            receipt: receipt.clone(),
            calls: vec![],
            published: false,
        }));
        let router = Router::new()
            .route("/api/v1/civic/community-publisher", post(endpoint))
            .with_state(state.clone());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let tokens = Arc::new(crate::grid::TokenManager::test_identity(
            "did:noesis:nous:fixture",
            sender,
        ));
        let link = crate::grid::GridLink::new(&origin, tokens);
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let config = TelosManager::from_config(&["private goal"], &[], &[]);
        let mut telos = durable_telos::open(&mut conn, "fixture", &config, false).unwrap();
        let mut save = serde_json::to_value(&d).unwrap();
        save["action"] = json!("save");
        drafts(
            &mut conn,
            "fixture",
            &mut telos,
            Some(scope),
            Some(&serde_json::to_vec(&save).unwrap()),
        )
        .unwrap();
        let ready = SignedPublicationReadiness { _private: () };
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                None,
                &|| true
            )
            .await,
            "inactive"
        );
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                Some(&ready),
                &|| false
            )
            .await,
            "inactive"
        );
        assert!(state.lock().unwrap().calls.is_empty());
        let watched = state.clone();
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                Some(&ready),
                &|| watched.lock().unwrap().calls.is_empty()
            )
            .await,
            "held"
        );
        assert_eq!(
            drafts(&mut conn, "fixture", &mut telos, Some(scope), None).unwrap()["drafts"][0]
                ["send_state"],
            "none"
        );
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                Some(&ready),
                &|| true
            )
            .await,
            "pending"
        );
        let rev = telos.revision;
        durable_telos::change(&conn, "fixture", &mut telos, rev, |m| m.goals[0].abandon()).unwrap();
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                Some(&ready),
                &|| true
            )
            .await,
            "published"
        );
        assert_eq!(
            configured_publication_tick(
                &mut conn,
                "fixture",
                &mut telos,
                "genesis",
                key,
                &link,
                Some(&ready),
                &|| true
            )
            .await,
            "published"
        );
        let result = drafts(&mut conn, "fixture", &mut telos, Some(scope), None).unwrap();
        assert_eq!(result["drafts"][0]["send_state"], "confirmed");
        assert_eq!(result["drafts"][0]["send_receipt"], receipt);
        assert_eq!(
            state.lock().unwrap().calls,
            ["status", "status", "publish", "status"]
        );
        server.abort();
    }
}
