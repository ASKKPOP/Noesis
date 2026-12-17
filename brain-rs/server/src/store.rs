//! The Brain's data folder, read the way the Python stores read it.
//!
//! Every query is the Python store's own SQL, so rows come back in the same order (ties
//! included). Values keep the type SQLite stored, as Python's `sqlite3` does. A row the
//! Python store could not turn into its record (an unknown memory type, a timestamp it
//! cannot read) is a [`Fault`], where Python raises.

use std::path::{Path, PathBuf};

use noesis_brain::isotime::read_back;
use noesis_brain::json::{self, Object, Value};
use noesis_brain::pyint::parse_int;
use rusqlite::types::ValueRef;
use rusqlite::{params, Connection};

use crate::schema::{BRIDGE_SCHEMA, LEDGER_SCHEMA, LORE_SCHEMA, MEMORY_COLUMN_MIGRATIONS, MEMORY_SCHEMA, SCHEDULER_SCHEMA, SYNOPSIS_SCHEMA};

/// What Python would raise: the request fails (500), or the state section is left out.
#[derive(Debug, Clone, PartialEq)]
pub struct Fault(pub String);

impl From<rusqlite::Error> for Fault {
    fn from(e: rusqlite::Error) -> Self {
        Fault(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Fault>;

pub const MEMORY_TYPES: [&str; 4] = ["observation", "conversation", "reflection", "event"];
pub const WIKI_CATEGORIES: [&str; 8] = ["nous", "concept", "place", "skill", "belief", "self_model", "learned", "research"];
const TASK_STATUSES: [&str; 4] = ["pending", "started", "done", "failed"];

/// `did.replace(":", "_")`, or `unknown` for an empty DID.
pub fn did_safe(did: &str) -> String {
    if did.is_empty() {
        "unknown".to_string()
    } else {
        did.replace(':', "_")
    }
}

/// The four databases of one Nous's data folder, open for the life of the Brain.
pub struct Databases {
    pub nous: Connection,
    pub synopsis: Connection,
    pub scheduler: Connection,
    pub bridge: Connection,
}

/// The files of one Nous's data folder.
pub fn paths(dir: &Path, did: &str) -> [PathBuf; 4] {
    let safe = did_safe(did);
    [
        dir.join("nous.db"),
        dir.join(format!("synopsis_{safe}.db")),
        dir.join(format!("scheduler_{safe}.db")),
        dir.join(format!("bridge_{safe}.db")),
    ]
}

impl Databases {
    /// Create the folder and any database or table not there yet, exactly as the Python
    /// Brain does when it starts. `nous.db` is written to (the one memory a chat keeps,
    /// [`record_event`]); the other three are held open for reading only (`query_only`).
    pub fn open(dir: &Path, did: &str) -> Result<Databases> {
        std::fs::create_dir_all(dir).map_err(|e| Fault(format!("cannot create {}: {e}", dir.display())))?;
        let [nous_path, synopsis_path, scheduler_path, bridge_path] = paths(dir, did);
        let nous = open_wal(&nous_path)?;
        nous.execute_batch(MEMORY_SCHEMA)?;
        for statement in MEMORY_COLUMN_MIGRATIONS {
            let _ = nous.execute(statement, []); // the column exists already
        }
        let synopsis = open_wal(&synopsis_path)?;
        synopsis.execute_batch(SYNOPSIS_SCHEMA)?;
        let scheduler = open_wal(&scheduler_path)?;
        scheduler.execute_batch(SCHEDULER_SCHEMA)?;
        let bridge = open_wal(&bridge_path)?;
        bridge.execute_batch(BRIDGE_SCHEMA)?;
        // The tick writes the task queue and the synopses; the bridge journal stays read-only here.
        bridge.execute_batch("PRAGMA query_only = ON")?;
        Ok(Databases { nous, synopsis, scheduler, bridge })
    }
}

/// `MemoryStore(":memory:")`: where a Brain started without a data folder keeps memories
/// until it stops.
pub fn memory_only() -> Result<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch(MEMORY_SCHEMA)?;
    for statement in MEMORY_COLUMN_MIGRATIONS {
        let _ = conn.execute(statement, []);
    }
    Ok(conn)
}

/// `MemoryStream.record_event(content, source_did=…, tick=…)`: an `event` memory of
/// importance 7.0, stamped with `created_at`.
pub fn record_event(conn: &Connection, content: &str, source_did: &str, tick: i64, created_at: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)",
        params!["event", content, 7.0_f64, source_did, "", tick, created_at],
    )?;
    Ok(())
}

/// A scheduled task due now (`TaskQueue.due(tick)[0]`).
#[derive(Debug, Clone, PartialEq)]
pub struct DueTask {
    pub id: i64,
    pub kind: Value,
    /// `json.loads(payload)`.
    pub payload: Value,
}

/// The first due task: highest priority, then earliest due tick, then insertion order. Like
/// Python, every due row is read first, so one whose payload is not JSON stops the lot (a
/// `Fault`, and the task waits).
pub fn first_due_task(conn: &Connection, tick: i64) -> Result<Option<DueTask>> {
    let due = rows(
        conn,
        "SELECT * FROM scheduled_tasks WHERE status = 'pending' AND due_tick <= ? ORDER BY priority DESC, due_tick ASC, id ASC",
        params![tick],
    )?;
    let mut tasks = Vec::with_capacity(due.len());
    for row in &due {
        let payload = json::parse(text(col(row, "payload"), "payload")?).ok_or_else(|| Fault("payload is not JSON".into()))?;
        let id = match col(row, "id") {
            Value::Int(n) => *n,
            _ => return Err(Fault("task id is not an integer".into())),
        };
        tasks.push(DueTask { id, kind: col(row, "kind").clone(), payload });
    }
    Ok(tasks.into_iter().next())
}

/// `mark_started` / `mark_done` / `mark_failed`.
pub fn set_task_status(conn: &Connection, id: i64, status: &str, reason: &str) -> Result<()> {
    conn.execute("UPDATE scheduled_tasks SET status = ?, reason = ? WHERE id = ?", params![status, reason, id])?;
    Ok(())
}

/// `SynopsisStore.save`: lists written as `json.dumps` writes them.
pub fn save_synopsis(conn: &Connection, did: &str, s: &noesis_brain::synopsis::Synopsis) -> Result<()> {
    let list = |items: &[String]| json::dumps_python(&Value::List(items.iter().map(|x| Value::Str(x.clone())).collect()));
    conn.execute(
        "INSERT INTO synopses (nous_did, topic, key_points, source_titles, outline, created_tick) VALUES (?, ?, ?, ?, ?, ?)",
        params![did, s.topic, list(&s.key_points), list(&s.source_titles), s.outline, s.created_tick],
    )?;
    Ok(())
}

/// The lore library's tables on `nous.db` (`LoreStore._ensure_tables`).
pub fn ensure_lore(conn: &Connection) -> Result<()> {
    conn.execute_batch(LORE_SCHEMA)?;
    Ok(())
}

/// `LoreStore.retrieve_by_hash`: the title and content of a held entry.
pub fn lore_by_hash(conn: &Connection, content_hash: &str) -> rusqlite::Result<Option<(String, String)>> {
    let sql = "SELECT title, content FROM lore_entries WHERE content_hash = ?";
    let mut stmt = conn.prepare(sql)?;
    let mut found = stmt.query_map(params![content_hash], |r| Ok((r.get(0)?, r.get(1)?)))?;
    found.next().transpose()
}

/// One `lore_entries` row.
pub struct LoreRow<'a> {
    pub content_hash: &'a str,
    pub contributor_did: &'a str,
    pub category_tag: &'a str,
    pub title: &'a str,
    pub content: &'a str,
    pub received_tick: i64,
}

/// `LoreStore.add` for an entry not held yet (the callers ask `has` first), then the eviction of
/// the oldest beyond `capacity`.
pub fn lore_add(conn: &Connection, lore: &LoreRow, capacity: i64) -> rusqlite::Result<()> {
    if lore_by_hash(conn, lore.content_hash)?.is_some() {
        return Ok(());
    }
    conn.execute(
        "INSERT OR REPLACE INTO lore_entries
               (content_hash, contributor_did, category_tag, title, content, received_tick)
               VALUES (?, ?, ?, ?, ?, ?)",
        params![lore.content_hash, lore.contributor_did, lore.category_tag, lore.title, lore.content, lore.received_tick],
    )?;
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM lore_entries", [], |r| r.get(0))?;
    if count > capacity {
        conn.execute(
            "DELETE FROM lore_entries WHERE content_hash IN (
                    SELECT content_hash FROM lore_entries
                    ORDER BY received_tick ASC
                    LIMIT ?
                )",
            params![count - capacity],
        )?;
    }
    Ok(())
}

/// An entry a peer sent (`on_message`): kept as an observation of tick 0.
pub fn lore_keep(conn: &Connection, lore: &noesis_brain::peer_inbox::Lore, contributor_did: &str, capacity: i64) -> rusqlite::Result<()> {
    let row = LoreRow { content_hash: &lore.content_hash, contributor_did, category_tag: "observation", title: &lore.title, content: &lore.content, received_tick: 0 };
    lore_add(conn, &row, capacity)
}

/// `str.isalnum()` for a word: every character a letter or a number by its Unicode general
/// category (L*, Nd, Nl, No). Not `char::is_alphanumeric`, which also takes marks and symbols
/// that are only "alphabetic" by derivation (Devanagari vowel signs, circled letters), so a goal
/// written in such a script would be searched differently. Unicode 16.0, as Python 3.14.
pub fn py_isalnum(word: &str) -> bool {
    use unicode_general_category::{get_general_category, GeneralCategory as G};
    !word.is_empty()
        && word.chars().all(|c| {
            matches!(
                get_general_category(c),
                G::UppercaseLetter
                    | G::LowercaseLetter
                    | G::TitlecaseLetter
                    | G::ModifierLetter
                    | G::OtherLetter
                    | G::DecimalNumber
                    | G::LetterNumber
                    | G::OtherNumber
            )
        })
}

/// `LoreStore.retrieve(query, k)`: the content hashes of the top `k` entries by FTS5 rank. The
/// query keeps the bare words (letters and digits, or holding `_`); a query FTS5 cannot read
/// finds nothing, as in Python.
pub fn lore_retrieve(conn: &Connection, query: &str, k: i64) -> Vec<String> {
    if noesis_brain::pytext::strip(query).is_empty() {
        return Vec::new();
    }
    let words: Vec<&str> = noesis_brain::pytext::split_words(query).filter(|w| py_isalnum(w) || w.contains('_')).collect();
    let safe = if words.is_empty() { query.chars().take(50).collect() } else { words.join(" ") };
    let found = (|| -> rusqlite::Result<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT le.content_hash FROM lore_entries_fts JOIN lore_entries le ON lore_entries_fts.rowid = le.rowid \
             WHERE lore_entries_fts MATCH ? ORDER BY rank LIMIT ?",
        )?;
        let hashes = stmt.query_map(params![safe, k * 4], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(hashes)
    })();
    found.map(|mut h| {
        h.truncate(k as usize);
        h
    })
    .unwrap_or_default()
}

fn open_wal(path: &Path) -> Result<Connection> {
    let conn = Connection::open(path)?;
    // Python sets WAL on every connection; the mode is stored in the file.
    let _mode: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
    Ok(conn)
}

/// A stored value, typed as Python's `sqlite3` returns it.
fn value(v: ValueRef<'_>) -> Result<Value> {
    Ok(match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(n) => Value::Int(n),
        ValueRef::Real(x) => Value::Float(x),
        ValueRef::Text(bytes) => {
            Value::Str(std::str::from_utf8(bytes).map_err(|_| Fault("text is not UTF-8".into()))?.to_string())
        }
        ValueRef::Blob(_) => return Err(Fault("a blob cannot be written as JSON".into())),
    })
}

fn text<'a>(v: &'a Value, what: &str) -> Result<&'a str> {
    match v {
        Value::Str(s) => Ok(s),
        _ => Err(Fault(format!("{what} is not text"))),
    }
}

/// `datetime.fromisoformat(v).isoformat()`.
fn timestamp(v: &Value) -> Result<String> {
    let s = text(v, "timestamp")?;
    read_back(s).ok_or_else(|| Fault(format!("Invalid isoformat string: {s:?}")))
}

/// `int(v)` of a value SQLite returned.
fn py_int(v: &Value) -> Result<Value> {
    match v {
        Value::Int(_) => Ok(v.clone()),
        Value::Float(x) if x.is_finite() => Ok(Value::Int(x.trunc() as i64)),
        Value::Str(s) => parse_int(s).map(Value::Int).ok_or_else(|| Fault(format!("int({s:?})"))),
        _ => Err(Fault("int() of a value that is not a number".into())),
    }
}

/// One row as (column, value) pairs.
fn rows(conn: &Connection, sql: &str, args: impl rusqlite::Params) -> Result<Vec<Object>> {
    let mut stmt = conn.prepare(sql)?;
    let names: Vec<String> = stmt.column_names().into_iter().map(str::to_string).collect();
    let mut out = Vec::new();
    let mut cursor = stmt.query(args)?;
    while let Some(row) = cursor.next()? {
        let mut object = Object::new();
        for (i, name) in names.iter().enumerate() {
            object.push((name.clone(), value(row.get_ref(i)?)?));
        }
        out.push(object);
    }
    Ok(out)
}

fn col<'a>(row: &'a Object, name: &str) -> &'a Value {
    json::get(row, name).unwrap_or(&Value::Null)
}

/// A memory as `local_inspect` writes it.
#[derive(Debug, Clone, PartialEq)]
pub struct Memory {
    pub id: Value,
    pub memory_type: String,
    pub content: Value,
    pub importance: Value,
    pub source_did: Value,
    pub location: Value,
    pub tick: Value,
    pub created_at: String,
}

/// `MemoryStore.recent_memories(limit)` — newest first by `created_at` text.
pub fn recent_memories(conn: &Connection, limit: i64) -> Result<Vec<Memory>> {
    rows(conn, "SELECT * FROM memories ORDER BY created_at DESC LIMIT ?", params![limit])?
        .iter()
        .map(|row| {
            let memory_type = col(row, "memory_type");
            let memory_type = match memory_type {
                Value::Str(s) if MEMORY_TYPES.contains(&s.as_str()) => s.clone(),
                _ => return Err(Fault("not a valid MemoryType".into())),
            };
            Ok(Memory {
                id: col(row, "id").clone(),
                memory_type,
                content: col(row, "content").clone(),
                importance: col(row, "importance").clone(),
                source_did: col(row, "source_did").clone(),
                location: col(row, "location").clone(),
                tick: col(row, "tick").clone(),
                created_at: timestamp(col(row, "created_at"))?,
            })
        })
        .collect()
}

/// The skill library (`my_skills` / `my_skill_learn`), as Python's `skills` table.
pub fn skills_list(conn: &Connection, limit: i64) -> Result<Vec<(Value, Value, Value)>> {
    Ok(rows(conn, "SELECT name, description, usage_count FROM skills ORDER BY name LIMIT ?", params![limit])?
        .iter()
        .map(|r| (col(r, "name").clone(), col(r, "description").clone(), col(r, "usage_count").clone()))
        .collect())
}

pub fn skill_get(conn: &Connection, name: &str) -> Result<Option<(Value, Value, Value)>> {
    Ok(rows(conn, "SELECT name, description, instructions FROM skills WHERE name = ?", params![name])?
        .first()
        .map(|r| (col(r, "name").clone(), col(r, "description").clone(), col(r, "instructions").clone())))
}

pub fn skill_count(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM skills", [], |r| r.get(0))?)
}

/// `SkillStore.add` of a self-written skill.
pub fn skill_add(conn: &Connection, name: &str, description: &str, instructions: &str, now: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO skills (name, description, instructions, triggers, tags, usage_count, success_rate, source_did, peer_verified, created_at, last_used_at) VALUES (?, ?, ?, '[]', '[]', 0, 0.0, '', 1, ?, ?)",
        params![name, description, instructions, now, now],
    )?;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NewWikiPage {
    pub title: String,
    pub content: String,
}

/// P-DISCAPPLY-02. A duplicate rolls back the batch, including its search index entries.
pub(crate) fn create_wiki_pages(conn: &mut Connection, pages: &[NewWikiPage], now: &str) -> Result<bool> {
    let tx = conn.transaction()?;
    for page in pages {
        let inserted = tx.execute(
            "INSERT INTO wiki_pages (title, category, content, source, updated_at, created_at)
             VALUES (?, 'learned', ?, 'discussion', ?, ?) ON CONFLICT(title) DO NOTHING",
            params![page.title, page.content, now, now],
        )?;
        if inserted == 0 {
            return Ok(false);
        }
    }
    tx.commit()?;
    Ok(true)
}

/// A wiki page as `local_inspect` writes it.
#[derive(Debug, Clone, PartialEq)]
pub struct WikiPage {
    pub title: Value,
    pub category: String,
    pub content: Value,
    pub confidence: Value,
    pub source: Value,
    pub version: Value,
    pub updated_at: String,
}

fn wiki_page(row: &Object) -> Result<WikiPage> {
    let category = match col(row, "category") {
        Value::Str(s) if WIKI_CATEGORIES.contains(&s.as_str()) => s.clone(),
        _ => return Err(Fault("not a valid WikiCategory".into())),
    };
    let updated_at = timestamp(col(row, "updated_at"))?;
    timestamp(col(row, "created_at"))?; // read (and refused) by Python too
    Ok(WikiPage {
        title: col(row, "title").clone(),
        category,
        content: col(row, "content").clone(),
        confidence: col(row, "confidence").clone(),
        source: col(row, "source").clone(),
        version: col(row, "version").clone(),
        updated_at,
    })
}

/// `all_wiki_pages()` — by `updated_at` text, newest first.
pub fn all_wiki_pages(conn: &Connection) -> Result<Vec<WikiPage>> {
    rows(conn, "SELECT * FROM wiki_pages ORDER BY updated_at DESC", [])?.iter().map(wiki_page).collect()
}

/// `wiki_pages_by_category(category)` — by title.
pub fn wiki_pages_by_category(conn: &Connection, category: &str) -> Result<Vec<WikiPage>> {
    rows(conn, "SELECT * FROM wiki_pages WHERE category = ? ORDER BY title", params![category])?
        .iter()
        .map(wiki_page)
        .collect()
}

/// `tuple(json.loads(text))`, as a list.
fn loads_tuple(v: &Value) -> Result<Vec<Value>> {
    let parsed = json::parse(text(v, "JSON column")?).ok_or_else(|| Fault("not JSON".into()))?;
    match parsed {
        Value::List(items) => Ok(items),
        Value::Object(object) => Ok(object.into_iter().map(|(k, _)| Value::Str(k)).collect()),
        Value::Str(s) => Ok(s.chars().map(|c| Value::Str(c.to_string())).collect()),
        _ => Err(Fault("not iterable".into())),
    }
}

/// The handler's synopsis snapshot: the count and the latest digest.
pub fn synopsis_snapshot(conn: &Connection) -> Result<Value> {
    let latest = rows(
        conn,
        "SELECT topic, key_points, source_titles, outline, created_tick FROM synopses ORDER BY id DESC LIMIT ?",
        params![1],
    )?;
    let latest = match latest.first() {
        None => Value::Null,
        Some(row) => {
            let key_points = loads_tuple(col(row, "key_points"))?;
            let source_count = loads_tuple(col(row, "source_titles"))?.len() as i64;
            Value::Object(vec![
                ("topic".into(), col(row, "topic").clone()),
                ("key_points".into(), Value::List(key_points)),
                ("source_count".into(), Value::Int(source_count)),
                ("created_tick".into(), col(row, "created_tick").clone()),
            ])
        }
    };
    let count = rows(conn, "SELECT COUNT(*) FROM synopses", [])?;
    Ok(Value::Object(vec![("count".into(), py_int(&count[0][0].1)?), ("latest".into(), latest)]))
}

/// A status, or another key, as Python's `json.dumps` writes a dict key.
fn key(v: &Value) -> Result<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Int(n) => Ok(n.to_string()),
        Value::Null => Ok("null".to_string()),
        _ => Err(Fault("unsupported key".into())),
    }
}

/// The handler's scheduler snapshot: tasks per status, and the next pending tick.
pub fn scheduler_snapshot(conn: &Connection) -> Result<Value> {
    let mut counts: Object = TASK_STATUSES.iter().map(|s| (s.to_string(), Value::Int(0))).collect();
    for row in rows(conn, "SELECT status, COUNT(*) AS n FROM scheduled_tasks GROUP BY status", [])? {
        let status = key(col(&row, "status"))?;
        let n = py_int(col(&row, "n"))?;
        match counts.iter_mut().find(|(k, _)| *k == status) {
            Some(entry) => entry.1 = n,
            None => counts.push((status, n)),
        }
    }
    let next = rows(conn, "SELECT MIN(due_tick) FROM scheduled_tasks WHERE status = 'pending'", [])?;
    let next = match &next[0][0].1 {
        Value::Null => Value::Null,
        other => py_int(other)?,
    };
    Ok(Value::Object(vec![("counts".into(), Value::Object(counts)), ("next_due_tick".into(), next)]))
}

/// The operator bridge's journal: the count, the count per capability, the last ten deeds.
pub struct Journal {
    pub count: Value,
    pub by_capability: Object,
    pub recent: Vec<Value>,
}

pub fn bridge_journal(conn: Option<&Connection>) -> Result<Journal> {
    let Some(conn) = conn else {
        return Ok(Journal { count: Value::Int(0), by_capability: Vec::new(), recent: Vec::new() });
    };
    let count = py_int(&rows(conn, "SELECT COUNT(*) FROM bridge_deeds", [])?[0][0].1)?;
    let mut by_capability = Object::new();
    for row in rows(conn, "SELECT capability, COUNT(*) AS n FROM bridge_deeds GROUP BY capability", [])? {
        let capability = key(col(&row, "capability"))?;
        let n = py_int(col(&row, "n"))?;
        match by_capability.iter_mut().find(|(k, _)| *k == capability) {
            Some(entry) => entry.1 = n,
            None => by_capability.push((capability, n)),
        }
    }
    let recent = rows(
        conn,
        "SELECT capability, verb, tick, ok, digest, reason FROM bridge_deeds ORDER BY id DESC LIMIT ?",
        params![10],
    )?
    .iter()
    .map(|row| {
        Value::Object(vec![
            ("capability".into(), col(row, "capability").clone()),
            ("verb".into(), col(row, "verb").clone()),
            ("tick".into(), col(row, "tick").clone()),
            ("ok".into(), Value::Bool(noesis_brain::pytext::truthy(Some(col(row, "ok"))))),
            ("digest".into(), col(row, "digest").clone()),
            ("reason".into(), col(row, "reason").clone()),
        ])
    })
    .collect();
    Ok(Journal { count, by_capability, recent })
}

/// `MemoryStream.add_reflection(content, importance=8.0, tick)`.
pub fn add_reflection(conn: &Connection, content: &str, tick: i64, created_at: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO memories (memory_type, content, importance, source_did, location, tick, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)",
        params!["reflection", content, 8.0_f64, "", "", tick, created_at],
    )?;
    Ok(())
}

// ── The goal ledger (`telos/ledger.py`) ───────────────────────────────────────

/// A task fails for good after this many attempts.
pub const LEDGER_MAX_ATTEMPTS: i64 = 3;

/// `GoalLedger(db_dir, did)`: `ledger_<did>.db` in the data folder, or in memory without one.
pub fn open_ledger(dir: Option<&Path>, did: &str) -> Result<Connection> {
    let conn = match dir {
        Some(dir) => Connection::open(dir.join(format!("ledger_{}.db", did.replace(':', "_"))))?,
        None => Connection::open_in_memory()?,
    };
    conn.execute_batch(LEDGER_SCHEMA)?;
    Ok(conn)
}

#[derive(Debug, Clone, PartialEq)]
pub struct LedgerTask {
    pub task_id: i64,
    pub goal_key: String,
    pub description: String,
}

/// `add_tasks`: the non-blank descriptions, stripped, as pending tasks. Returns how many.
pub fn add_tasks(conn: &Connection, goal: &str, descriptions: &[String], tick: i64) -> Result<usize> {
    let mut n = 0;
    for d in descriptions {
        let d = noesis_brain::pytext::strip(d);
        if d.is_empty() {
            continue;
        }
        conn.execute(
            "INSERT INTO goal_tasks (goal_key, description, created_tick, updated_tick) VALUES (?, ?, ?, ?)",
            params![goal, d, tick, tick],
        )?;
        n += 1;
    }
    Ok(n)
}

pub fn mark_done(conn: &Connection, task_id: i64, tick: i64) -> Result<()> {
    conn.execute("UPDATE goal_tasks SET status = 'done', updated_tick = ? WHERE task_id = ?", params![tick, task_id])?;
    Ok(())
}

/// `mark_attempt`: one more attempt; the task fails at the third. True when this attempt failed it.
pub fn mark_attempt(conn: &Connection, task_id: i64, tick: i64) -> Result<bool> {
    let attempts: Option<i64> =
        conn.query_row("SELECT attempts FROM goal_tasks WHERE task_id = ?", params![task_id], |r| r.get(0)).ok();
    let Some(attempts) = attempts.map(|a| a + 1) else { return Ok(false) };
    let failed = attempts >= LEDGER_MAX_ATTEMPTS;
    conn.execute(
        "UPDATE goal_tasks SET attempts = ?, status = ?, updated_tick = ? WHERE task_id = ?",
        params![attempts, if failed { "failed" } else { "pending" }, tick, task_id],
    )?;
    Ok(failed)
}

/// `next_task`: the oldest pending task of the goal.
pub fn next_task(conn: &Connection, goal: &str) -> Result<Option<LedgerTask>> {
    let mut stmt = conn.prepare(
        "SELECT task_id, goal_key, description FROM goal_tasks WHERE goal_key = ? AND status = 'pending' ORDER BY task_id ASC LIMIT 1",
    )?;
    let mut rows = stmt.query(params![goal])?;
    Ok(match rows.next()? {
        Some(r) => Some(LedgerTask { task_id: r.get(0)?, goal_key: r.get(1)?, description: r.get(2)? }),
        None => None,
    })
}

pub fn pending_count(conn: &Connection, goal: &str) -> Result<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM goal_tasks WHERE goal_key = ? AND status = 'pending'", params![goal], |r| r.get(0))?)
}

pub fn total_count(conn: &Connection, goal: &str) -> Result<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM goal_tasks WHERE goal_key = ?", params![goal], |r| r.get(0))?)
}
