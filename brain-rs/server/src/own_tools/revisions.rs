//! P-SKREV-01. The original skills row remains the current procedure for legacy
//! callers and its FTS index. Only the first write needs to snapshot a legacy row.
use super::{field, obj, schema, Brain, ToolSpec, Value, SKILL_DESCRIPTION_MAX, SKILL_INSTRUCTIONS_MAX};
use crate::store::Fault;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::json;

pub(super) const TABLES: &str = "
CREATE TABLE IF NOT EXISTS skill_versions(
 skill_id INTEGER NOT NULL, version INTEGER NOT NULL, description TEXT NOT NULL,
 instructions TEXT NOT NULL, source TEXT NOT NULL, reason TEXT NOT NULL,
 restored_from INTEGER, created_at TEXT NOT NULL, PRIMARY KEY(skill_id,version));
CREATE TABLE IF NOT EXISTS skill_outcomes(
 skill_id INTEGER NOT NULL, version INTEGER NOT NULL, success INTEGER NOT NULL,
 source TEXT NOT NULL, reason TEXT NOT NULL, recorded_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS skill_outcomes_version ON skill_outcomes(skill_id,version);";

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Change {
    Revise {
        expected_version: i64,
        description: String,
        instructions: String,
    },
    Restore {
        expected_version: i64,
        version: i64,
    },
    Outcome {
        version: i64,
        success: bool,
    },
}

fn own(conn: &Connection, name: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT id FROM skills WHERE name=? AND source_did='' AND peer_verified=1",
        [name],
        |row| row.get(0),
    )
}

fn latest(conn: &Connection, id: i64) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(version),1) FROM skill_versions WHERE skill_id=?",
        [id],
        |row| row.get(0),
    )
}

pub(super) fn read(conn: &Connection, name: &str, requested: Option<i64>) -> rusqlite::Result<String> {
    let tx = conn.unchecked_transaction()?;
    let id = own(&tx, name)?;
    let exists = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='skill_versions')",
        [],
        |r| r.get::<_, bool>(0),
    )?;
    let head = if exists { latest(&tx, id)? } else { 1 };
    let version = requested.unwrap_or(head);
    if !(1..=head).contains(&version) {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    let mut record = if exists {
        tx.query_row(
            "SELECT description,instructions,source,reason,restored_from,created_at FROM skill_versions WHERE skill_id=? AND version=?",
            params![id, version],
            |r| {
                Ok(json!({
                    "description":r.get::<_,String>(0)?,"instructions":r.get::<_,String>(1)?,
                    "source":r.get::<_,String>(2)?,"reason":r.get::<_,String>(3)?,
                    "restored_from":r.get::<_,Option<i64>>(4)?,"created_at":r.get::<_,String>(5)?
                }))
            },
        )
        .optional()?
    } else {
        None
    };
    if record.is_none() && head == 1 {
        record = Some(
            tx.query_row("SELECT description,instructions,created_at FROM skills WHERE id=?", [id], |r| {
                Ok(json!({
                    "description":r.get::<_,String>(0)?,"instructions":r.get::<_,String>(1)?,
                    "source":"self","reason":"learned","restored_from":null,"created_at":r.get::<_,String>(2)?
                }))
            })?,
        );
    }
    let mut record = record.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let (wins, losses) = if exists {
        tx.query_row(
            "SELECT COUNT(*) FILTER(WHERE success),COUNT(*) FILTER(WHERE NOT success) FROM skill_outcomes WHERE skill_id=? AND version=?",
            params![id, version],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
        )?
    } else {
        (0, 0)
    };
    if wins + losses > 0 {
        record["last_report"] = tx.query_row(
            "SELECT success,source,reason,recorded_at FROM skill_outcomes
             WHERE skill_id=? AND version=? ORDER BY rowid DESC LIMIT 1",
            params![id,version],|r| Ok(json!({
            "success":r.get::<_,bool>(0)?,"source":r.get::<_,String>(1)?,"reason":r.get::<_,String>(2)?,"recorded_at":r.get::<_,String>(3)?
        })))?;
    }
    record["name"] = json!(name);
    record["version"] = json!(version);
    record["latest_version"] = json!(head);
    record["reported_successes"] = json!(wins);
    record["reported_failures"] = json!(losses);
    tx.commit()?;
    Ok(record.to_string())
}

// P-SKSAFE-01. A lone closing tag can follow private text, so reject the entire write.
pub(super) fn check_text(fields: &[&str]) -> Result<(), String> {
    if fields.iter().any(|text| crate::llm::has_reasoning_marker(text)) {
        return Err("Remove private reasoning and retry with only the final procedure or observation.".into());
    }
    Ok(())
}

pub(super) fn change(brain: &Brain, name: &str, input: &Value) -> Result<String, String> {
    let mut args: serde_json::Value = serde_json::from_str(&super::out(input)).map_err(|_| "invalid skill change")?;
    let obj = args.as_object_mut().ok_or("invalid skill change")?;
    obj.remove("name");
    let source = obj.remove("source").ok_or("missing source: use owner, experience or grid")?;
    let source = source
        .as_str()
        .filter(|s| matches!(*s, "owner" | "experience" | "grid"))
        .ok_or("invalid source: use owner, experience or grid")?;
    let reason = obj.remove("reason").ok_or("missing reason: supply a short non-private reason")?;
    let reason = reason
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 200)
        .ok_or("invalid reason: supply 1-200 non-private characters")?;
    check_text(&[reason])?;
    let change: Change = serde_json::from_value(args).map_err(|_| "invalid skill change fields")?;
    brain.with_memory(|conn| apply(conn, name, source, reason, change)).map_err(|e| e.0)
}

fn apply(conn: &Connection, name: &str, source: &str, reason: &str, change: Change) -> crate::store::Result<String> {
    let tx = conn.unchecked_transaction()?;
    let id = own(&tx, name)
        .optional()?
        .ok_or_else(|| Fault("expected a self-written skill".into()))?;
    tx.execute_batch(TABLES)?;
    let head = latest(&tx, id)?;
    let now = crate::brain::now_isoformat();
    tx.execute(
        "INSERT OR IGNORE INTO skill_versions
             SELECT id,1,description,instructions,'self','learned',NULL,created_at FROM skills WHERE id=?",
        [id],
    )?;
    let (expected, description, instructions, restored) = match change {
        Change::Outcome { version, success } => {
            if !(1..=head).contains(&version) {
                return Err(Fault("unknown version".into()));
            }
            tx.execute(
                "INSERT INTO skill_outcomes VALUES (?,?,?,?,?,?)",
                params![id, version, success, source, reason, now],
            )?;
            tx.execute(
                "UPDATE skills SET usage_count=usage_count+1,
                     success_rate=(usage_count*success_rate+?)/(usage_count+1.0),last_used_at=? WHERE id=?",
                params![success, now, id],
            )?;
            tx.commit()?;
            return Ok(json!({"reported":name,"version":version,"success":success}).to_string());
        }
        Change::Revise {
            expected_version,
            description,
            instructions,
        } => {
            let d = field(Some(&Value::Str(description)), SKILL_DESCRIPTION_MAX).ok_or_else(|| Fault("invalid description".into()))?;
            let i = field(Some(&Value::Str(instructions)), SKILL_INSTRUCTIONS_MAX).ok_or_else(|| Fault("invalid instructions".into()))?;
            (expected_version, d, i, None)
        }
        Change::Restore { expected_version, version } => {
            if !(1..head).contains(&version) {
                return Err(Fault("expected an earlier version".into()));
            }
            let (d, i) = tx.query_row(
                "SELECT description,instructions FROM skill_versions WHERE skill_id=? AND version=?",
                params![id, version],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            (expected_version, d, i, Some(version))
        }
    };
    if expected != head {
        return Err(Fault("stale version, read my_skills again".into()));
    }
    check_text(&[&description, &instructions]).map_err(Fault)?;
    let next = head.checked_add(1).ok_or_else(|| Fault("version exhausted".into()))?;
    tx.execute(
        "INSERT INTO skill_versions VALUES(?,?,?,?,?,?,?,?)",
        params![id, next, description, instructions, source, reason, restored, now],
    )?;
    tx.execute(
        "UPDATE skills SET description=?,instructions=? WHERE id=?",
        params![description, instructions, id],
    )?;
    tx.commit()?;
    Ok(json!({"name":name,"version":next,"restored_from":restored}).to_string())
}

fn kind(t: &str) -> Value {
    obj(vec![("type", Value::Str(t.into()))])
}

pub(super) fn read_spec() -> ToolSpec {
    ToolSpec {
        name: "my_skills".into(),
        description: concat!(
            "List procedures or read one by name. With name, use history=true for the latest version and ",
            "reported outcomes or version=N for an earlier snapshot. Reports are unverified."
        )
        .into(),
        input_schema: schema(
            vec![("name", kind("string")), ("history", kind("boolean")), ("version", kind("integer"))],
            &[],
        ),
    }
}

pub(super) fn write_spec() -> ToolSpec {
    ToolSpec {
        name: "my_skill_learn".into(),
        description: concat!(
            "Use name, description (200 chars) and instructions (1000 chars) to create. Set action=create or omit action. ",
            "For existing self-written skills include source (owner, experience or grid) and a non-private reason ",
            "(200 chars, no transcripts). action=revise needs expected_version and both texts. ",
            "restore needs expected_version and earlier version. outcome needs version used and success boolean. ",
            "Report observed results only, never infer success."
        )
        .into(),
        input_schema: schema(
            vec![
                ("name", kind("string")),
                ("action", kind("string")),
                ("description", kind("string")),
                ("instructions", kind("string")),
                ("source", kind("string")),
                ("reason", kind("string")),
                ("version", kind("integer")),
                ("expected_version", kind("integer")),
                ("success", kind("boolean")),
            ],
            &["name"],
        ),
    }
}
