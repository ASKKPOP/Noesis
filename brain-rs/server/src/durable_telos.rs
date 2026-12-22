//! Private per-DID Telos profile stored transactionally in the goal ledger.
use noesis_brain::telos::{Goal, GoalDomain, GoalStatus, GoalType, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS durable_telos (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1), did TEXT NOT NULL,
    revision INTEGER NOT NULL, goals_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS durable_telos_requests (
    request_id TEXT PRIMARY KEY, request_json TEXT NOT NULL, response_json TEXT NOT NULL
);";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    id: String,
    sequence: u64,
    revision: u64,
    purpose: String,
    author: String,
    parent_id: Option<String>,
    deadline_tick: Option<i64>,
    success_test: Option<String>,
    dependencies: Vec<String>,
    evidence_refs: Vec<String>,
    audience: String,
    blocked_reason: Option<String>,
    next_review_tick: Option<i64>,
    description: String,
    goal_type: String,
    status: String,
    priority: f64,
    progress: f64,
    domain: String,
    last_advanced_tick: i64,
}
impl From<&Goal> for Record {
    fn from(g: &Goal) -> Self {
        Self {
            id: g.id.clone(),
            sequence: g.sequence,
            revision: g.revision,
            purpose: g.purpose.clone(),
            author: g.author.clone(),
            parent_id: g.parent_id.clone(),
            deadline_tick: g.deadline_tick,
            success_test: g.success_test.clone(),
            dependencies: g.dependencies.clone(),
            evidence_refs: g.evidence_refs.clone(),
            audience: g.audience.clone(),
            blocked_reason: g.blocked_reason.clone(),
            next_review_tick: g.next_review_tick,
            description: g.description.clone(),
            goal_type: g.goal_type.as_str().into(),
            status: g.status.as_str().into(),
            priority: g.priority,
            progress: g.progress,
            domain: g.domain.as_str().into(),
            last_advanced_tick: g.last_advanced_tick,
        }
    }
}
fn encode(profile: &TelosManager) -> Result<String, String> {
    serde_json::to_string(&profile.goals.iter().map(Record::from).collect::<Vec<_>>())
        .map_err(|e| e.to_string())
}
fn decode(raw: &str, revision: u64) -> Result<TelosManager, String> {
    let rows: Vec<Record> = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let mut goals = Vec::with_capacity(rows.len());
    for (index, r) in rows.into_iter().enumerate() {
        if r.sequence != index as u64 + 1
            || r.id != format!("g-{}", r.sequence)
            || r.revision == 0
            || r.audience != "private"
            || !(0.0..=1.0).contains(&r.priority)
            || !(0.0..=1.0).contains(&r.progress)
        {
            return Err("invalid durable Telos goal".into());
        }
        goals.push(Goal {
            id: r.id,
            sequence: r.sequence,
            revision: r.revision,
            purpose: r.purpose,
            author: r.author,
            parent_id: r.parent_id,
            deadline_tick: r.deadline_tick,
            success_test: r.success_test,
            dependencies: r.dependencies,
            evidence_refs: r.evidence_refs,
            audience: r.audience,
            blocked_reason: r.blocked_reason,
            next_review_tick: r.next_review_tick,
            description: r.description,
            goal_type: GoalType::parse(&r.goal_type).ok_or("invalid goal type")?,
            status: GoalStatus::parse(&r.status).ok_or("invalid goal status")?,
            priority: r.priority,
            progress: r.progress,
            domain: GoalDomain::parse(&r.domain).ok_or("invalid goal domain")?,
            last_advanced_tick: r.last_advanced_tick,
        });
    }
    Ok(TelosManager { goals, revision })
}

fn sql_error(e: rusqlite::Error) -> String {
    e.to_string()
}
pub(crate) fn migrate_autonomous(
    conn: &mut Connection,
    profile: &TelosManager,
) -> Result<(), String> {
    let tx = conn.transaction().map_err(sql_error)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS durable_telos_autonomous_migration (singleton INTEGER PRIMARY KEY CHECK(singleton=1));").map_err(sql_error)?;
    if tx
        .query_row(
            "SELECT count(*) FROM durable_telos_autonomous_migration",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map_err(sql_error)?
        != 0
    {
        return Ok(());
    }
    let rows: Vec<(i64, String, String)> = {
        let mut stmt = tx
            .prepare("SELECT task_id,origin,goal FROM autonomous_tasks WHERE origin LIKE 'goal:%'")
            .map_err(sql_error)?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(sql_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(sql_error)?
    };
    for (task, origin, title) in rows {
        let expected = format!("goal:{:x}", Sha256::digest(title.as_bytes()));
        if origin != expected {
            continue;
        }
        let matches: Vec<_> = profile
            .goals
            .iter()
            .filter(|g| g.purpose == title)
            .collect();
        if let [goal] = matches.as_slice() {
            tx.execute(
                "UPDATE autonomous_tasks SET origin=? WHERE task_id=?",
                params![format!("goal:{}", goal.id), task],
            )
            .map_err(sql_error)?;
        } else {
            tx.execute("UPDATE autonomous_tasks SET origin=?,status=CASE WHEN status='ready' THEN 'blocked' ELSE status END WHERE task_id=?",params![format!("legacy-goal:{task}"),task]).map_err(sql_error)?;
        }
    }
    tx.execute(
        "INSERT INTO durable_telos_autonomous_migration VALUES (1)",
        [],
    )
    .map_err(sql_error)?;
    tx.commit().map_err(sql_error)
}

pub(crate) fn open(
    conn: &mut Connection,
    did: &str,
    configured: &TelosManager,
    legacy_profile: bool,
) -> Result<TelosManager, String> {
    conn.execute_batch(SCHEMA).map_err(sql_error)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(sql_error)?;
    let existing: Option<(String, u64, String)> = tx
        .query_row(
            "SELECT did,revision,goals_json FROM durable_telos WHERE singleton=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(sql_error)?;
    let profile = if let Some((owner, revision, raw)) = existing {
        if owner != did {
            return Err("Telos profile owner mismatch".into());
        }
        decode(&raw, revision)?
    } else {
        let mut profile = configured.clone();
        profile.revision = 0;
        if legacy_profile {
            for goal in &mut profile.goals {
                goal.block();
                goal.blocked_reason = Some("legacy_profile_requires_review".into());
            }
        }
        let raw = encode(&profile)?;
        decode(&raw, 0)?;
        tx.execute(
            "INSERT INTO durable_telos VALUES (1, ?, 0, ?)",
            params![did, raw],
        )
        .map_err(sql_error)?;
        let mut matches: HashMap<&str, Vec<&str>> = HashMap::new();
        for g in &profile.goals {
            matches.entry(&g.description).or_default().push(&g.id);
        }
        let tasks: Vec<(i64, String)> = {
            let mut query = tx
                .prepare("SELECT task_id,goal_key FROM goal_tasks")
                .map_err(sql_error)?;
            let rows = query
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(sql_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(sql_error)?
        };
        for (id, key) in tasks {
            let target = match matches.get(key.as_str()).map(Vec::as_slice) {
                Some([only]) => only.to_string(),
                _ => format!("legacy-task-{id}"),
            };
            tx.execute(
                "UPDATE goal_tasks SET goal_key=? WHERE task_id=?",
                params![target, id],
            )
            .map_err(sql_error)?;
        }
        profile
    };
    tx.commit().map_err(sql_error)?;
    Ok(profile)
}

pub(crate) fn change<T>(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
    expected: u64,
    apply: impl FnOnce(&mut TelosManager) -> T,
) -> Result<T, String> {
    if expected != profile.revision {
        return Err("stale Telos profile revision".into());
    }
    let mut next = profile.clone();
    let value = apply(&mut next);
    if next.goals.len() < profile.goals.len() {
        return Err("goal deletion must preserve dismissal records".into());
    }
    for (old, new) in profile.goals.iter().zip(&mut next.goals) {
        if (&old.id, old.sequence, &old.purpose, &old.author)
            != (&new.id, new.sequence, &new.purpose, &new.author)
        {
            return Err("goal identity cannot change".into());
        }
        if old.status == GoalStatus::Abandoned && new.status != GoalStatus::Abandoned {
            return Err("dismissed goal cannot be restored".into());
        }
        if old != new {
            new.revision = old
                .revision
                .checked_add(1)
                .ok_or("goal revision exhausted")?;
        }
    }
    if next.goals == profile.goals {
        let revision: u64 = conn
            .query_row(
                "SELECT revision FROM durable_telos WHERE singleton=1 AND did=?",
                [did],
                |r| r.get(0),
            )
            .map_err(sql_error)?;
        if revision != expected {
            return Err("stale Telos profile revision".into());
        }
        return Ok(value);
    }
    next.revision = expected
        .checked_add(1)
        .ok_or("profile revision exhausted")?;
    let raw = encode(&next)?;
    decode(&raw, next.revision)?;
    let changed=conn.execute("UPDATE durable_telos SET revision=?,goals_json=? WHERE singleton=1 AND did=? AND revision=?",params![next.revision,raw,did,expected]).map_err(sql_error)?;
    if changed != 1 {
        return Err("stale Telos profile revision".into());
    }
    *profile = next;
    Ok(value)
}
fn refresh(conn: &Connection, did: &str, profile: &mut TelosManager) -> Result<(), String> {
    let (revision, raw): (u64, String) = conn
        .query_row(
            "SELECT revision,goals_json FROM durable_telos WHERE singleton=1 AND did=?",
            [did],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(sql_error)?;
    *profile = decode(&raw, revision)?;
    Ok(())
}
pub(crate) fn snapshot(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
) -> Result<serde_json::Value, String> {
    refresh(conn, did, profile)?;
    Ok(
        serde_json::json!({"did":did,"revision":profile.revision,"goals":serde_json::from_str::<serde_json::Value>(&encode(profile)?).map_err(|e|e.to_string())?}),
    )
}

/// Deserialize a local command with a closed schema so duplicate keys cannot change a reviewed action.
#[derive(Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum LocalCommand {
    Add {
        did: String,
        request_id: String,
        expected_revision: u64,
        description: String,
        goal_type: String,
        priority: f64,
    },
    Edit {
        did: String,
        request_id: String,
        expected_revision: u64,
        goal_id: String,
        expected_goal_revision: u64,
        description: String,
        priority: f64,
    },
    Dismiss {
        did: String,
        request_id: String,
        expected_revision: u64,
        goal_id: String,
        expected_goal_revision: u64,
    },
    Activate {
        did: String,
        request_id: String,
        expected_revision: u64,
        goal_id: String,
        expected_goal_revision: u64,
    },
    RetryWriting {
        did: String,
        request_id: String,
        expected_revision: u64,
        goal_id: String,
        expected_goal_revision: u64,
    },
    Replace {
        did: String,
        request_id: String,
        expected_revision: u64,
        goals: Vec<serde_json::Value>,
    },
}
pub(crate) fn local_command(bytes: &[u8]) -> Result<serde_json::Value, String> {
    let command: LocalCommand =
        serde_json::from_slice(bytes).map_err(|_| "invalid Telos command")?;
    serde_json::to_value(command).map_err(|_| "invalid Telos command".into())
}

pub(crate) fn request(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
    command: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    request_as(conn, did, profile, command, "operator")
}
pub(crate) fn request_as(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
    command: &serde_json::Value,
    author: &str,
) -> Result<serde_json::Value, String> {
    request_bound(conn, did, profile, command, author, None)
}

// H4 scope is supplied only after an authenticated delivery boundary accepts the issuer.
pub(crate) fn request_bound(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
    command: &serde_json::Value,
    author: &str,
    h4_issuer_scope: Option<&str>,
) -> Result<serde_json::Value, String> {
    request_bound_with_delivery(conn, did, profile, command, author, h4_issuer_scope, None)
}

pub(crate) type H4Delivery<'a> = &'a dyn Fn(&Connection, &serde_json::Value) -> Result<(), String>;

pub(crate) fn request_bound_with_delivery(
    conn: &Connection,
    did: &str,
    profile: &mut TelosManager,
    command: &serde_json::Value,
    author: &str,
    h4_issuer_scope: Option<&str>,
    h4_delivery: Option<H4Delivery<'_>>,
) -> Result<serde_json::Value, String> {
    if h4_delivery.is_some() && h4_issuer_scope.is_none() {
        return Err("missing H4 issuer".into());
    }
    let object = command.as_object().ok_or("invalid Telos command")?;
    let action = command["action"].as_str().ok_or("invalid Telos command")?;
    let extra: &[&str] = match action {
        "add" => &["description", "goal_type", "priority"],
        "edit" => &[
            "goal_id",
            "expected_goal_revision",
            "description",
            "priority",
        ],
        "retry_writing" if author == "operator" => &["goal_id", "expected_goal_revision"],
        "dismiss" | "activate" => &["goal_id", "expected_goal_revision"],
        "replace" => &["goals"],
        _ => return Err("invalid Telos action".into()),
    };
    let common = ["did", "request_id", "expected_revision", "action"];
    if command["did"].as_str() != Some(did)
        || object.len() != common.len() + extra.len()
        || !common
            .iter()
            .chain(extra.iter())
            .all(|key| object.contains_key(*key))
    {
        return Err("invalid Telos command".into());
    }
    let key = command["request_id"]
        .as_str()
        .filter(|key| {
            !key.is_empty()
                && key.len() <= 100
                && key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_:".contains(&b))
        })
        .ok_or("invalid request ID")?;
    let expected = command["expected_revision"]
        .as_u64()
        .ok_or("invalid profile revision")?;
    let description = command["description"].as_str().unwrap_or_default();
    let priority = command["priority"].as_f64().unwrap_or(-1.0);
    if matches!(action, "add" | "edit")
        && (description.trim().is_empty()
            || description.chars().count() > 4000
            || !(0.0..=1.0).contains(&priority))
    {
        return Err("invalid goal description or priority".into());
    }
    let mut binding = serde_json::json!({"author":author,"command":command});
    if let Some(scope) = h4_issuer_scope {
        if action != "replace" {
            return Err("invalid H4 action".into());
        }
        binding["h4_issuer_scope"] = serde_json::json!(scope);
    }
    let raw = binding.to_string();
    let tx = conn.unchecked_transaction().map_err(sql_error)?;
    refresh(&tx, did, profile)?;
    let replay: Option<(String, String)> = tx
        .query_row(
            "SELECT request_json,response_json FROM durable_telos_requests WHERE request_id=?",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(sql_error)?;
    if let Some((old, result)) = replay {
        if h4_delivery.is_some() || serde_json::from_str::<serde_json::Value>(&old).map_err(|e| e.to_string())? != binding {
            return Err("request ID already used".into());
        }
        tx.commit().map_err(sql_error)?;
        return serde_json::from_str(&result).map_err(|e| e.to_string());
    }
    let mut next = profile.clone();
    let before =
        (action == "replace").then(|| noesis_brain::hashing::active_telos_hash(&profile.goals));
    let goal_id = if action == "replace" {
        let rows = command["goals"]
            .as_array()
            .filter(|rows| rows.len() <= 1000)
            .ok_or("invalid replacement")?;
        let mut goals = Vec::new();
        for row in rows {
            let obj = row
                .as_object()
                .filter(|obj| {
                    obj.len() == 3
                        && ["description", "goal_type", "priority"]
                            .iter()
                            .all(|key| obj.contains_key(*key))
                })
                .ok_or("invalid replacement goal")?;
            let text = obj["description"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.chars().count() <= 4000)
                .ok_or("invalid replacement text")?;
            let kind = GoalType::parse(obj["goal_type"].as_str().unwrap_or_default())
                .ok_or("invalid goal type")?;
            let priority = obj["priority"]
                .as_f64()
                .filter(|p| (0.0..=1.0).contains(p))
                .ok_or("invalid goal priority")?;
            goals.push((text, kind, priority));
        }
        change(&tx, did, &mut next, expected, |p| {
            for goal in &mut p.goals {
                goal.abandon();
            }
            for (text, kind, priority) in goals {
                p.add_goal(text, kind, priority, GoalDomain::General, 0)
                    .author = author.into();
            }
            String::new()
        })?
    } else if action == "add" {
        let kind = GoalType::parse(command["goal_type"].as_str().unwrap_or_default())
            .ok_or("invalid goal type")?;
        change(&tx, did, &mut next, expected, |p| {
            let goal = p.add_goal(description, kind, priority, GoalDomain::General, 0);
            goal.author = author.into();
            goal.id.clone()
        })?
    } else {
        let id = command["goal_id"].as_str().ok_or("invalid goal ID")?;
        let goal_revision = command["expected_goal_revision"]
            .as_u64()
            .ok_or("invalid goal revision")?;
        let index = next
            .goals
            .iter()
            .position(|g| {
                g.id == id && g.revision == goal_revision && g.status != GoalStatus::Abandoned
            })
            .ok_or("stale or dismissed goal")?;
        if action == "retry_writing" {
            let goal = &next.goals[index];
            if expected != next.revision || goal.status != GoalStatus::Blocked
                || goal.blocked_reason.as_deref() == Some("legacy_profile_requires_review")
            {
                return Err("stale or ineligible writing retry".into());
            }
            // Archive, resume and persist the owner command in the same transaction.
            crate::brain::Brain::retry_writing(&tx, id, &goal.description)
                .map_err(|_| "writing retry unavailable")?;
        }
        if action == "activate"
            && next.goals[index].blocked_reason.as_deref() != Some("legacy_profile_requires_review")
        {
            return Err("goal is not awaiting legacy review".into());
        }
        change(&tx, did, &mut next, expected, |p| {
            let goal = &mut p.goals[index];
            if action == "edit" {
                goal.description = description.into();
                goal.priority = priority;
            } else if matches!(action, "activate" | "retry_writing") {
                goal.unblock();
                goal.blocked_reason = None;
            } else {
                goal.abandon();
            }
            goal.id.clone()
        })?
    };
    let response = if let Some(before) = before {
        serde_json::json!({"did":did,"request_id":key,"revision":next.revision,"telos_hash_before":before,"telos_hash_after":noesis_brain::hashing::active_telos_hash(&next.goals)})
    } else {
        serde_json::json!({"did":did,"request_id":key,"revision":next.revision,"goal_id":goal_id})
    };
    tx.execute(
        "INSERT INTO durable_telos_requests VALUES (?,?,?)",
        params![key, raw, response.to_string()],
    )
    .map_err(sql_error)?;
    if let Some(delivery) = h4_delivery {
        delivery(&tx, &response)?;
    }
    tx.commit().map_err(sql_error)?;
    *profile = next;
    Ok(response)
}
#[cfg(test)]
mod tests;
