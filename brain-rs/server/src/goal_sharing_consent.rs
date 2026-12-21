//! Owner-local Stage 3 consent; exact scoped transport stays inactive behind rollout readiness.
use crate::durable_telos;
use crate::grid_tools::{GridCaller, Request};
use noesis_brain::telos::{GoalStatus, TelosManager};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

const DAY: u64 = 2880;
const CONSENT_MS: u64 = 300_000;
const PATH: &str = "/api/v1/civic/goal-sharing";
const CONSTRAINT: &str = "Use only the public Work Card and its approved plan.";
const SCHEMA:&str="CREATE TABLE IF NOT EXISTS goal_sharing_consent(singleton INTEGER PRIMARY KEY CHECK(singleton=1),did TEXT NOT NULL,state_json TEXT NOT NULL);";
type Scope<'a> = (&'a str, &'a str, &'a str);
type ScheduledKeys = (Option<String>, Option<String>, Option<String>);
type CommandGuard = std::sync::Arc<dyn Fn(&Value) -> bool + Send + Sync>;
fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
}
fn did(s: &str) -> bool {
    s.strip_prefix("did:civic:noesis:").is_some_and(|p| {
        !p.is_empty()
            && p.len() <= 220
            && p.bytes().all(|b| {
                b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b':' | b'-')
            })
    })
}
fn integer(v: &Value, positive: bool) -> bool {
    v.as_u64()
        .is_some_and(|n| n < (1u64 << 53) && (!positive || n > 0))
}
fn keyset(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}
fn new_key() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    std::io::Read::read_exact(
        &mut std::fs::File::open("/dev/urandom").map_err(err)?,
        &mut bytes,
    )
    .map_err(err)?;
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    let raw = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &raw[..8],
        &raw[8..12],
        &raw[12..16],
        &raw[16..20],
        &raw[20..]
    ))
}
fn err(_: impl std::fmt::Display) -> String {
    "sharing consent unavailable".into()
}
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

/// Reject duplicate keys recursively before using any remote JSON as a receipt or source.
struct Strict(Value);
impl<'de> Deserialize<'de> for Strict {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Strict;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                write!(f, "JSON without duplicate keys")
            }
            fn visit_bool<E: serde::de::Error>(self, v: bool) -> Result<Strict, E> {
                Ok(Strict(json!(v)))
            }
            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Strict, E> {
                Ok(Strict(json!(v)))
            }
            fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Strict, E> {
                Ok(Strict(json!(v)))
            }
            fn visit_f64<E: serde::de::Error>(self, v: f64) -> Result<Strict, E> {
                Ok(Strict(json!(v)))
            }
            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Strict, E> {
                Ok(Strict(json!(v)))
            }
            fn visit_none<E: serde::de::Error>(self) -> Result<Strict, E> {
                Ok(Strict(Value::Null))
            }
            fn visit_unit<E: serde::de::Error>(self) -> Result<Strict, E> {
                Ok(Strict(Value::Null))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut list = Vec::new();
                while let Some(Strict(v)) = a.next_element()? {
                    list.push(v);
                }
                Ok(Strict(Value::Array(list)))
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut map = serde_json::Map::new();
                while let Some((k, Strict(v))) = a.next_entry::<String, Strict>()? {
                    if map.insert(k, v).is_some() {
                        return Err(serde::de::Error::custom("duplicate field"));
                    }
                }
                Ok(Strict(Value::Object(map)))
            }
        }
        d.deserialize_any(V)
    }
}
pub(crate) fn strict(raw: &str) -> Option<Value> {
    let Strict(v) = serde_json::from_str(raw).ok()?;
    Some(v)
}
fn act(c: &Value) -> &str {
    c["action"].as_str().unwrap_or("")
}
fn meeting(c: &Value) -> bool {
    matches!(
        act(c),
        "meeting_offer"
            | "meeting_confirm"
            | "meeting_withdraw"
            | "meeting_block"
            | "meeting_unblock"
    )
}
fn peer_work(c: &Value) -> bool {
    matches!(act(c), "work_invite" | "work_activate" | "work_remove")
}
fn local_intent(c: &Value, sender: &str) -> bool {
    if meeting(c) {
        let keys = if act(c) == "meeting_confirm" {
            vec!["action", "peer", "version", "id"]
        } else {
            vec!["action", "peer", "version"]
        };
        return keyset(c, &keys)
            && c["peer"].as_str().is_some_and(|p| did(p) && p != sender)
            && integer(&c["version"], false)
            && (act(c) != "meeting_confirm" || c["id"].as_str().is_some_and(uuid));
    }
    if !matches!(
        act(c),
        "work_invite"
            | "work_activate"
            | "work_remove"
            | "work_accept"
            | "work_leave"
            | "work_unlink"
            | "work_link"
    ) {
        return false;
    }
    let mut keys = vec!["action", "work_id", "card_version", "version"];
    if peer_work(c) {
        keys.push("peer");
    }
    if act(c) == "work_link" {
        keys.extend(["goal_id", "goal_revision", "task_id", "step"]);
    }
    keyset(c, &keys)
        && c["work_id"].as_str().is_some_and(uuid)
        && integer(&c["card_version"], true)
        && integer(&c["version"], false)
        && (!peer_work(c) || c["peer"].as_str().is_some_and(|p| did(p) && p != sender))
        && (act(c) != "work_link"
            || (c["goal_id"].is_string()
                && ["goal_revision", "task_id", "step"]
                    .iter()
                    .all(|k| integer(&c[*k], true))))
}
fn status_query(c: &Value) -> Value {
    if meeting(c) {
        json!({"action":"meeting_status","peer":c["peer"]})
    } else {
        json!({"action":"work_status","work_id":c["work_id"],"card_version":c["card_version"]})
    }
}
fn meeting_projection(v: &Value) -> bool {
    if !keyset(
        v,
        &[
            "version",
            "id",
            "state",
            "offered_by_you",
            "blocked_by_you",
            "confirmed_tick",
            "expires_tick",
        ],
    ) || !integer(&v["version"], false)
        || !(v["id"].is_null() || v["id"].as_str().is_some_and(uuid))
        || !v["offered_by_you"].is_boolean()
        || !v["blocked_by_you"].is_boolean()
    {
        return false;
    }
    if v["state"] == "confirmed" {
        return v["id"].as_str().is_some_and(uuid)
            && integer(&v["confirmed_tick"], false)
            && integer(&v["expires_tick"], false)
            && v["expires_tick"].as_u64() == v["confirmed_tick"].as_u64().map(|t| t + DAY);
    }
    matches!(
        v["state"].as_str(),
        Some("offered" | "withdrawn" | "blocked" | "expired")
    ) && (v["state"] != "offered" || v["id"].as_str().is_some_and(uuid))
        && v["confirmed_tick"].is_null()
        && v["expires_tick"].is_null()
}
fn workspace_projection(c: &Value, v: &Value) -> bool {
    if v["work_id"] != c["work_id"]
        || v["card_version"] != c["card_version"]
        || !integer(&v["card_version"], true)
        || !integer(&v["version"], false)
        || !v["open"].is_boolean()
    {
        return false;
    }
    if v["role"] == "owner" {
        return keyset(
            v,
            &[
                "work_id",
                "card_version",
                "version",
                "open",
                "role",
                "members",
            ],
        ) && v["members"].as_array().is_some_and(|rows| {
            rows.iter().all(|r| {
                keyset(r, &["did", "state"])
                    && r["did"].as_str().is_some_and(did)
                    && matches!(
                        r["state"].as_str(),
                        Some("invited" | "accepted" | "active" | "left")
                    )
            })
        });
    }
    keyset(v, &["work_id", "card_version", "version", "open", "role"])
        && matches!(
            v["role"].as_str(),
            Some("invited" | "accepted" | "active" | "left")
        )
}
fn current_status(c: &Value, v: &Value) -> bool {
    if meeting(c) {
        return meeting_projection(v)
            && v["version"] == c["version"]
            && (act(c) != "meeting_confirm"
                || (v["id"] == c["id"]
                    && v["state"] == "offered"
                    && v["offered_by_you"] == false));
    }
    if !workspace_projection(c, v) || v["version"] != c["version"] {
        return false;
    }
    if matches!(
        act(c),
        "work_invite" | "work_activate" | "work_remove" | "work_link" | "work_unlink"
    ) {
        return v["role"] == "owner"
            && (v["open"] == true || matches!(act(c), "work_unlink" | "work_remove"));
    }
    (act(c) == "work_accept" && v["role"] == "invited" && v["open"] == true)
        || (act(c) == "work_leave"
            && matches!(v["role"].as_str(), Some("invited" | "accepted" | "active")))
}
fn brief_projection(c: &Value, scope: Scope<'_>, card: &Value, share_ref: &str) -> Option<Value> {
    let w = &card["work"];
    if w["grid"] != scope.0
        || w["work_id"] != c["work_id"]
        || w["owner"] != scope.2
        || w["version"] != c["card_version"]
        || !integer(&w["version"], true)
        || !matches!(w["stage"].as_str(), Some("build" | "test" | "verify"))
        || w["plan_approved"] != true
    {
        return None;
    }
    let mut steps = w["plan"]
        .as_array()?
        .iter()
        .filter(|s| s["step"] == c["step"] && integer(&s["step"], true));
    let step = steps.next()?;
    if steps.next().is_some() || step["done"] != false {
        return None;
    }
    let reference = format!(
        "Work Card {} revision {} step {}",
        c["work_id"].as_str()?,
        c["card_version"].as_u64()?,
        c["step"].as_u64()?
    );
    Some(
        json!({"share_ref":share_ref,"goal_revision":c["goal_revision"],"milestone":format!("Complete {reference}."),"constraints":[CONSTRAINT],"allowed_evidence":[reference]}),
    )
}
fn receipt_matches(key: &str, c: &Value, v: &Value) -> bool {
    let r = &v["receipt"];
    let result = &r["result"];
    if !keyset(v, &["receipt"])
        || !keyset(r, &["operation_key", "status", "result"])
        || r["operation_key"] != key
        || r["status"] != "applied"
    {
        return false;
    }
    let version = c["version"].as_u64().map(|n| n + 1);
    if meeting(c) {
        if !meeting_projection(result) || result["version"].as_u64() != version {
            return false;
        }
        return match act(c) {
            "meeting_offer" => result["state"] == "offered",
            "meeting_confirm" => result["state"] == "confirmed" && result["id"] == c["id"],
            "meeting_withdraw" => matches!(result["state"].as_str(), Some("withdrawn" | "blocked")),
            "meeting_block" => result["state"] == "blocked",
            "meeting_unblock" => {
                result["blocked_by_you"] == false
                    && matches!(result["state"].as_str(), Some("withdrawn" | "blocked"))
            }
            _ => false,
        };
    }
    keyset(result, &["work_id", "card_version", "version"])
        && result["work_id"] == c["work_id"]
        && result["card_version"] == c["card_version"]
        && integer(&result["version"], false)
        && result["version"].as_u64() == version
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Draft {
    scope: [String; 3],
    request_key: String,
    base_revision: u64,
    intent: Value,
    approved_at_ms: u64,
    expires_ms: u64,
    share_ref: String,
    state: String,
    wire: Option<Value>,
    receipt: Option<Value>,
}
impl Draft {
    fn scope(&self) -> Scope<'_> {
        (&self.scope[0], &self.scope[1], &self.scope[2])
    }
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Revocation {
    original_key: String,
    scope: [String; 3],
    operation_key: String,
    wire: Value,
    state: String,
    receipt: Option<Value>,
}
impl Revocation {
    fn scope(&self) -> Scope<'_> {
        (&self.scope[0], &self.scope[1], &self.scope[2])
    }
}
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    revision: u64,
    drafts: Vec<Draft>,
    visibility: Vec<Value>,
    #[serde(default)]
    revocations: Vec<Revocation>,
}
pub struct Journal<'a> {
    conn: &'a mut Connection,
    did: &'a str,
    telos: &'a mut TelosManager,
    scope: Option<Scope<'a>>,
    clock: fn() -> u64,
}
impl<'a> Journal<'a> {
    pub fn new(
        conn: &'a mut Connection,
        did: &'a str,
        telos: &'a mut TelosManager,
        scope: Option<Scope<'a>>,
    ) -> Self {
        Self {
            conn,
            did,
            telos,
            scope,
            clock: now_ms,
        }
    }
    fn with<T>(
        &mut self,
        apply: impl FnOnce(
            &mut State,
            &Connection,
            &TelosManager,
            Option<Scope<'_>>,
            u64,
        ) -> Result<T, String>,
    ) -> Result<T, String> {
        self.conn.execute_batch(SCHEMA).map_err(err)?;
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        durable_telos::snapshot(&tx, self.did, self.telos)?;
        let row: Option<(String, String)> = tx
            .query_row(
                "SELECT did,state_json FROM goal_sharing_consent WHERE singleton=1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(err)?;
        let mut data = match row {
            Some((did, raw)) if did == self.did => serde_json::from_str(&raw).map_err(err)?,
            Some(_) => return Err("sharing owner mismatch".into()),
            None => State::default(),
        };
        let result = apply(&mut data, &tx, self.telos, self.scope, (self.clock)())?;
        tx.execute("INSERT INTO goal_sharing_consent VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET state_json=excluded.state_json",params![self.did,serde_json::to_string(&data).map_err(err)?]).map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(result)
    }
    pub fn command(&mut self, body: Option<&[u8]>) -> Result<Value, String> {
        let did = self.did.to_owned();
        self.with(|state,conn,telos,scope,now|{
   if let Some(raw)=body{
    let cmd=strict(std::str::from_utf8(raw).map_err(err)?).ok_or("invalid command")?;
    let replay=if act(&cmd)=="stage"&&keyset(&cmd,&["action","did","expected_revision","scope","request_key","intent"])&&cmd["did"]==did {
      if let Some(held)=state.drafts.iter().find(|r|cmd["request_key"]==r.request_key){
       if cmd["scope"]!=json!(held.scope)||cmd["intent"]!=held.intent||cmd["expected_revision"].as_u64()!=Some(held.base_revision){return Err("operation key already bound".into());}
       true
      }else{false}
    }else{false};
    if !replay{
    if cmd["did"]!=did||!integer(&cmd["expected_revision"],false)||cmd["expected_revision"].as_u64()!=Some(state.revision){return Err("stale consent revision".into());}
    match act(&cmd){
     "stage"=>{
      if !keyset(&cmd,&["action","did","expected_revision","scope","request_key","intent"]){return Err("invalid consent".into());}
      let s=scope.ok_or("joined scope required")?;
      if s.0!="genesis"||cmd["scope"]!=json!([s.0,s.1,s.2])||!cmd["request_key"].as_str().is_some_and(uuid)||!local_intent(&cmd["intent"],s.2)
       ||(act(&cmd["intent"])=="work_link"&&!goal_current(conn,telos,&cmd["intent"],true)){return Err("invalid or stale consent".into());}
      let key=cmd["request_key"].as_str().unwrap();
      if let Some(held)=state.drafts.iter().find(|r|r.request_key==key){
       if held.scope()!=s||held.intent!=cmd["intent"]{return Err("operation key already bound".into());}
      }else{
       state.drafts.push(Draft{scope:[s.0.into(),s.1.into(),s.2.into()],request_key:key.into(),base_revision:state.revision,intent:cmd["intent"].clone(),approved_at_ms:now,expires_ms:now+CONSENT_MS,
        share_ref:new_key()?,state:"staged".into(),wire:None,receipt:None});
      }
     }
     "cancel"=>{
      if !keyset(&cmd,&["action","did","expected_revision","request_key"]){return Err("invalid cancel".into());}
      let row=state.drafts.iter_mut().find(|r|cmd["request_key"]==r.request_key&&r.state=="staged").ok_or("only unsent consent may cancel")?;row.state="cancelled".into();
     }
     "visibility"=>{
      if !keyset(&cmd,&["action","did","expected_revision","goal_id","goal_revision","public_summary"])||!cmd["public_summary"].is_boolean()||!goal_current(conn,telos,&cmd,false){return Err("stale goal".into());}
      state.visibility.retain(|r|r["goal_id"]!=cmd["goal_id"]);state.visibility.push(json!({"goal_id":cmd["goal_id"],"goal_revision":cmd["goal_revision"],"public_summary":cmd["public_summary"]}));
     }
     _=>return Err("invalid consent".into()),
    }
    state.revision+=1;
    }
   }
   let drafts:Vec<_>=state.drafts.iter().map(|r|{let mut v=serde_json::to_value(r).unwrap();v["current"]=json!(current(conn,telos,scope,now,r));v}).collect();
   let visibility:Vec<_>=state.visibility.iter().map(|r|{let mut v=r.clone();v["current"]=json!(goal_current(conn,telos,r,false));v}).collect();
   let mut stmt=conn.prepare("SELECT task_id,goal_key,description FROM goal_tasks WHERE status='pending' ORDER BY task_id").map_err(err)?;
   let rows=stmt.query_map([],|r|Ok((r.get::<_,u64>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(err)?;
   let mut tasks=Vec::new();for row in rows{let(id,goal,desc)=row.map_err(err)?;if telos.goals.iter().any(|g|g.id==goal&&g.status==GoalStatus::Active){tasks.push(json!({"task_id":id,"goal_id":goal,"description":desc}));}}
   Ok(json!({"did":did,"sharing_active":false,"revocations":state.revocations,"revision":state.revision,"scope":scope.map(|(g,o,s)|[g,o,s]),"drafts":drafts,"visibility":visibility,"tasks":tasks}))
  })
    }
    fn authorized_wire(&mut self, body: &Value) -> bool {
        if body["sharing_version"] != 1 {
            return true;
        }
        self.with(|data, conn, telos, scope, now| {
            if let Some(row) = data
                .drafts
                .iter()
                .find(|r| body["operation_key"] == r.request_key && Some(r.scope()) == scope)
            {
                return Ok(row.state == "pending"
                    && row.wire.as_ref() == Some(&body["command"])
                    && current(conn, telos, scope, now, row));
            }
            if let Some(rv) = data
                .revocations
                .iter()
                .find(|r| body["operation_key"] == r.operation_key && Some(r.scope()) == scope)
            {
                return Ok(data.drafts.iter().any(|r| {
                    r.request_key == rv.original_key
                        && Some(r.scope()) == scope
                        && r.state == "confirmed"
                        && act(&r.intent) == "work_link"
                        && !goal_current(conn, telos, &r.intent, true)
                }) && rv.state == "pending"
                    && rv.wire == body["command"]);
            }
            Ok(false)
        })
        .unwrap_or(false)
    }
    fn scheduled(
        &mut self,
        turn: u64,
    ) -> Result<ScheduledKeys, String> {
        self.with(|data, conn, telos, scope, now| {
            let owned = data.drafts.iter().filter(|r| Some(r.scope()) == scope);
            let select = |keys: Vec<String>| {
                (!keys.is_empty()).then(|| keys[(turn % (keys.len() as u64)) as usize].clone())
            };
            let stale = select(
                owned
                    .clone()
                    .filter(|r| {
                        r.state == "confirmed" && act(&r.intent) == "work_link" && {
                            match data.revocations.iter().find(|v| {
                                v.original_key == r.request_key && Some(v.scope()) == scope
                            }) {
                                Some(v) => v.state == "pending",
                                None => !goal_current(conn, telos, &r.intent, true),
                            }
                        }
                    })
                    .map(|r| r.request_key.clone())
                    .collect(),
            );
            let pending = select(
                owned
                    .clone()
                    .filter(|r| r.state == "pending")
                    .map(|r| r.request_key.clone())
                    .collect(),
            );
            let staged = select(
                owned
                    .filter(|r| r.state == "staged" && current(conn, telos, scope, now, r))
                    .map(|r| r.request_key.clone())
                    .collect(),
            );
            Ok((stale, pending, staged))
        })
    }
    fn load(&mut self, key: &str) -> Result<Option<(Draft, bool)>, String> {
        self.with(|state, conn, telos, scope, now| {
            Ok(state
                .drafts
                .iter()
                .find(|r| r.request_key == key && Some(r.scope()) == scope)
                .map(|r| (r.clone(), current(conn, telos, scope, now, r))))
        })
    }
    fn reserve(&mut self, row: &Draft, wire: Value) -> bool {
        self.with(|state, conn, telos, scope, now| {
            let Some(held) = state
                .drafts
                .iter_mut()
                .find(|r| r.request_key == row.request_key)
            else {
                return Ok(false);
            };
            if held.state != "staged"
                || held.intent != row.intent
                || !current(conn, telos, scope, now, held)
            {
                return Ok(false);
            }
            held.state = "pending".into();
            held.wire = Some(wire);
            Ok(true)
        })
        .unwrap_or(false)
    }
    fn stale_link(&mut self, key: &str) -> Result<Option<Draft>, String> {
        self.with(|data, conn, telos, scope, _| {
            Ok(data
                .drafts
                .iter()
                .find(|r| {
                    r.request_key == key
                        && Some(r.scope()) == scope
                        && r.state == "confirmed"
                        && act(&r.intent) == "work_link"
                        && !goal_current(conn, telos, &r.intent, true)
                })
                .cloned())
        })
    }
    fn revoke_status(&mut self, key: &str) -> Result<Option<Revocation>, String> {
        self.with(|data, _, _, scope, _| {
            Ok(data
                .revocations
                .iter()
                .find(|r| r.original_key == key && Some(r.scope()) == scope)
                .cloned())
        })
    }
    fn reserve_revocation(&mut self, key: &str, wire: Value) -> Result<Option<Revocation>, String> {
        self.with(|data, conn, telos, scope, _| {
            let Some(row) = data.drafts.iter().find(|r| {
                r.request_key == key
                    && Some(r.scope()) == scope
                    && r.state == "confirmed"
                    && act(&r.intent) == "work_link"
            }) else {
                return Ok(None);
            };
            if goal_current(conn, telos, &row.intent, true)
                || data.revocations.iter().any(|r| r.original_key == key)
            {
                return Ok(None);
            }
            let Some(held) = &row.wire else {
                return Ok(None);
            };
            let brief = &held["brief"];
            if wire["share_ref"] != brief["share_ref"]
                || wire["goal_revision"] != brief["goal_revision"]
                || wire["work_id"] != row.intent["work_id"]
            {
                return Ok(None);
            }
            let operation = Revocation {
                original_key: key.into(),
                scope: row.scope.clone(),
                operation_key: new_key()?,
                wire,
                state: "pending".into(),
                receipt: None,
            };
            data.revocations.push(operation.clone());
            Ok(Some(operation))
        })
    }
    fn confirm_revocation(&mut self, operation: &Revocation, value: Value) -> bool {
        if !receipt_matches(&operation.operation_key, &operation.wire, &value) {
            return false;
        }
        self.with(|data, _, _, _, _| {
            let Some(row) = data.revocations.iter_mut().find(|r| *r == operation) else {
                return Ok(false);
            };
            row.state = "confirmed".into();
            row.receipt = Some(value["receipt"].clone());
            Ok(true)
        })
        .unwrap_or(false)
    }
    fn confirm(&mut self, key: &str, wire: &Value, value: Value) -> bool {
        if !receipt_matches(key, wire, &value) {
            return false;
        }
        self.with(|state, _, _, scope, _| {
            let Some(row) = state
                .drafts
                .iter_mut()
                .find(|r| r.request_key == key && Some(r.scope()) == scope)
            else {
                return Ok(false);
            };
            if row.state != "pending" || row.wire.as_ref() != Some(wire) {
                return Ok(false);
            }
            row.state = "confirmed".into();
            row.receipt = Some(value["receipt"].clone());
            Ok(true)
        })
        .unwrap_or(false)
    }
}
fn goal_current(conn: &Connection, telos: &TelosManager, c: &Value, task: bool) -> bool {
    let Some(id) = c["goal_id"].as_str() else {
        return false;
    };
    let Some(revision) = c["goal_revision"].as_u64() else {
        return false;
    };
    telos
        .goals
        .iter()
        .any(|g| g.id == id && g.revision == revision && g.status == GoalStatus::Active)
        && (!task
            || c["task_id"].as_u64().is_some_and(|task| {
                conn.query_row(
                    "SELECT 1 FROM goal_tasks WHERE goal_key=? AND task_id=? AND status='pending'",
                    params![id, task],
                    |r| r.get::<_, u64>(0),
                )
                .optional()
                .ok()
                .flatten()
                .is_some()
            }))
}
fn current(
    conn: &Connection,
    telos: &TelosManager,
    scope: Option<Scope<'_>>,
    now: u64,
    row: &Draft,
) -> bool {
    scope == Some(row.scope())
        && row.approved_at_ms <= now
        && now < row.expires_ms
        && (act(&row.intent) != "work_link" || goal_current(conn, telos, &row.intent, true))
}
async fn call(
    caller: &dyn GridCaller,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Option<Value> {
    let (code, text) = caller
        .call(Request {
            method: method.into(),
            path: path.into(),
            query: vec![],
            body: match body {
                Some(v) => Some(noesis_brain::json::parse(&v.to_string())?),
                None => None,
            },
        })
        .await
        .ok()?;
    if code != 200 || text.len() > 256_000 {
        return None;
    }
    strict(&text)
}
/// The production assembler has no Stage 3 permit. Fixtures can execute the exact protocol.
pub async fn execute(
    j: &mut Journal<'_>,
    key: &str,
    caller: &dyn GridCaller,
    activated: bool,
) -> &'static str {
    execute_with_policy(j, key, caller, activated, &|| true).await
}
async fn execute_with_policy(
    j: &mut Journal<'_>,
    key: &str,
    caller: &dyn GridCaller,
    activated: bool,
    policy: &(dyn Fn() -> bool + Send + Sync),
) -> &'static str {
    if !activated || !policy() {
        return "inactive";
    }
    let Ok(Some((row, is_current))) = j.load(key) else {
        return "held";
    };
    if row.state == "pending" {
        let Some(wire) = row.wire else {
            return "pending";
        };
        let result = call(
            caller,
            "POST",
            PATH,
            Some(json!({"action":"operation_status","operation_key":key})),
        )
        .await;
        return if policy() && result.is_some_and(|v| j.confirm(key, &wire, v)) {
            "confirmed"
        } else {
            "pending"
        };
    }
    if row.state != "staged" || !is_current {
        return "held";
    }
    let c = &row.intent;
    let Some(status) = call(caller, "POST", PATH, Some(status_query(c))).await else {
        return "held";
    };
    if !policy() || !current_status(c, &status) {
        return "held";
    }
    let wire = if act(c) == "work_link" {
        let Some(card) = call(
            caller,
            "GET",
            &format!("/api/v1/works/{}", c["work_id"].as_str().unwrap()),
            None,
        )
        .await
        else {
            return "held";
        };
        let Some(brief) = brief_projection(c, row.scope(), &card, &row.share_ref) else {
            return "held";
        };
        json!({"action":"work_link","work_id":c["work_id"],"card_version":c["card_version"],"version":c["version"],"brief":brief})
    } else {
        c.clone()
    };
    if !policy() || !j.reserve(&row, wire.clone()) {
        return "held";
    }
    if !policy() {
        return "pending";
    }
    let result = call(
        caller,
        "POST",
        PATH,
        Some(json!({"sharing_version":1,"operation_key":key,"command":wire})),
    )
    .await;
    if policy() && result.is_some_and(|v| j.confirm(key, &wire, v)) {
        "confirmed"
    } else {
        "pending"
    }
}

fn inspect_query(v: &Value, sender: &str) -> bool {
    if act(v) == "meeting_status" {
        return keyset(v, &["action", "peer"])
            && v["peer"].as_str().is_some_and(|p| did(p) && p != sender);
    }
    let keys = match act(v) {
        "work_status" => vec!["action", "work_id", "card_version"],
        "work_read" => vec!["action", "work_id", "card_version", "version"],
        _ => return false,
    };
    keyset(v, &keys)
        && v["work_id"].as_str().is_some_and(uuid)
        && integer(&v["card_version"], true)
        && (act(v) != "work_read" || integer(&v["version"], false))
}
fn inspect_projection(query: &Value, value: &Value) -> bool {
    if act(query) == "meeting_status" {
        return meeting_projection(value);
    }
    if act(query) == "work_status" {
        return workspace_projection(query, value);
    }
    let mut status = value.clone();
    let Some(brief) = status.as_object_mut().and_then(|o| o.remove("brief")) else {
        return false;
    };
    if !workspace_projection(query, &status)
        || status["version"] != query["version"]
        || !matches!(status["role"].as_str(), Some("owner" | "active"))
        || status["open"] != true
    {
        return false;
    }
    if !keyset(&brief, &["milestone", "constraints", "allowed_evidence"])
        || brief["constraints"] != json!([CONSTRAINT])
    {
        return false;
    }
    let Some(refs) = brief["allowed_evidence"]
        .as_array()
        .filter(|a| a.len() == 1)
    else {
        return false;
    };
    let Some(reference) = refs[0].as_str() else {
        return false;
    };
    let prefix = format!(
        "Work Card {} revision {} step ",
        query["work_id"].as_str().unwrap_or(""),
        query["card_version"].as_u64().unwrap_or(0)
    );
    let Some(step) = reference.strip_prefix(&prefix) else {
        return false;
    };
    !step.is_empty()
        && step.len() <= 15
        && !step.starts_with('0')
        && step.bytes().all(|b| b.is_ascii_digit())
        && brief["milestone"] == format!("Complete {reference}.")
}
pub(crate) fn inspect_command(body: &[u8], did: &str, scope: Scope<'_>) -> Option<Value> {
    let v = strict(std::str::from_utf8(body).ok()?)?;
    (keyset(&v, &["action", "did", "scope", "query"])
        && v["action"] == "inspect"
        && v["did"] == did
        && v["scope"] == json!([scope.0, scope.1, scope.2])
        && inspect_query(&v["query"], scope.2))
    .then(|| v["query"].clone())
}
struct AuthenticatedCaller {
    base: String,
    tokens: std::sync::Arc<crate::grid::TokenManager>,
    client: reqwest::Client,
    policy: std::sync::Arc<dyn Fn() -> bool + Send + Sync>,
    guard: Option<CommandGuard>,
}
impl AuthenticatedCaller {
    fn from_link(link: &crate::grid::GridLink) -> Option<Self> {
        Self::with_policy(link, std::sync::Arc::new(|| true))
    }
    fn with_policy(
        link: &crate::grid::GridLink,
        policy: std::sync::Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Option<Self> {
        Some(Self {
            policy,
            guard: None,
            base: link.base_url.clone(),
            tokens: link.tokens.clone(),
            client: crate::tls::client_builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .timeout(std::time::Duration::from_secs(10))
                .build()
                .ok()?,
        })
    }
}
impl GridCaller for AuthenticatedCaller {
    fn call(&self, request: Request) -> crate::hooks::BoxFuture<Result<(i64, String), String>> {
        let valid = (request.method == "POST"
            && request.path == PATH
            && request
                .body
                .as_ref()
                .and_then(|b| strict(&noesis_brain::json::dumps_canonical(b, false)))
                .is_some_and(|v| wire_request(&v, self.tokens.civic_did())))
            || (request.method == "GET"
                && request
                    .path
                    .strip_prefix("/api/v1/works/")
                    .is_some_and(uuid)
                && request.body.is_none());
        let base = self.base.clone();
        let client = self.client.clone();
        let token = self.tokens.token();
        let policy = self.policy.clone();
        let guard = self.guard.clone();
        let mutation = request
            .body
            .as_ref()
            .and_then(|b| strict(&noesis_brain::json::dumps_canonical(b, false)))
            .filter(|v| v["sharing_version"] == 1);
        Box::pin(async move {
            if !policy() || !valid || !request.query.is_empty() {
                return Err("sharing path refused".into());
            }
            let method = reqwest::Method::from_bytes(request.method.as_bytes()).map_err(err)?;
            let mut req = client
                .request(method, format!("{base}{}", request.path))
                .bearer_auth(token);
            if let Some(body) = request.body {
                req = req
                    .header("content-type", "application/json")
                    .body(noesis_brain::json::dumps_canonical(&body, false));
            }
            if !policy()
                || mutation
                    .as_ref()
                    .is_some_and(|v| guard.as_ref().is_some_and(|check| !check(v)))
                || !policy()
            {
                return Err("sharing activation or local authority changed".into());
            }
            let reply = req.send().await.map_err(err)?;
            let code = i64::from(reply.status().as_u16());
            let bytes = reply.bytes().await.map_err(err)?;
            if bytes.len() > 256_000 {
                return Err("sharing response too large".into());
            }
            Ok((code, String::from_utf8(bytes.to_vec()).map_err(err)?))
        })
    }
}
/// Actual authenticated owner inspection: only the three read-only Grid commands.
pub async fn inspect_connected(
    link: &crate::grid::GridLink,
    scope: Scope<'_>,
    query: Value,
) -> Option<Value> {
    if scope.0 != "genesis"
        || scope.1 != link.base_url
        || scope.2 != link.tokens.civic_did()
        || !inspect_query(&query, scope.2)
    {
        return None;
    }
    let caller = AuthenticatedCaller::from_link(link)?;
    let value = call(&caller, "POST", PATH, Some(query.clone())).await?;
    inspect_projection(&query, &value).then_some(value)
}
/// Prepared real transport; no production scheduler or owner route can supply activation.
pub async fn execute_connected(
    j: &mut Journal<'_>,
    key: &str,
    link: &crate::grid::GridLink,
    activated: bool,
) -> &'static str {
    if !activated || j.scope != Some(("genesis", link.base_url.as_str(), link.tokens.civic_did())) {
        return "inactive";
    }
    let Some(caller) = AuthenticatedCaller::from_link(link) else {
        return "held";
    };
    execute(j, key, &caller, true).await
}

fn wire_request(v: &Value, sender: &str) -> bool {
    if inspect_query(v, sender) {
        return true;
    }
    if act(v) == "operation_status" {
        return keyset(v, &["action", "operation_key"])
            && v["operation_key"].as_str().is_some_and(uuid);
    }
    if !keyset(v, &["sharing_version", "operation_key", "command"])
        || v["sharing_version"] != 1
        || !v["operation_key"].as_str().is_some_and(uuid)
    {
        return false;
    }
    let cmd = &v["command"];
    if act(cmd) == "work_unlink_exact" {
        return keyset(
            cmd,
            &[
                "action",
                "work_id",
                "card_version",
                "version",
                "share_ref",
                "goal_revision",
            ],
        ) && cmd["work_id"].as_str().is_some_and(uuid)
            && integer(&cmd["card_version"], true)
            && integer(&cmd["version"], false)
            && cmd["share_ref"].as_str().is_some_and(uuid)
            && integer(&cmd["goal_revision"], true);
    }
    if act(cmd) != "work_link" {
        return local_intent(cmd, sender);
    }
    if !keyset(
        cmd,
        &["action", "work_id", "card_version", "version", "brief"],
    ) || !cmd["work_id"].as_str().is_some_and(uuid)
        || !integer(&cmd["card_version"], true)
        || !integer(&cmd["version"], false)
    {
        return false;
    }
    let b = &cmd["brief"];
    if !keyset(
        b,
        &[
            "share_ref",
            "goal_revision",
            "milestone",
            "constraints",
            "allowed_evidence",
        ],
    ) || !b["share_ref"].as_str().is_some_and(uuid)
        || !integer(&b["goal_revision"], true)
    {
        return false;
    }
    let query = json!({"action":"work_read","work_id":cmd["work_id"],"card_version":cmd["card_version"],"version":cmd["version"]});
    let value = json!({"work_id":cmd["work_id"],"card_version":cmd["card_version"],"version":cmd["version"],"open":true,"role":"active",
    "brief":{"milestone":b["milestone"],"constraints":b["constraints"],"allowed_evidence":b["allowed_evidence"]}});
    inspect_projection(&query, &value)
}

/// Prepare an exact revocation only of this stale linked goal's previously confirmed brief.
pub async fn revoke_stale(
    j: &mut Journal<'_>,
    key: &str,
    caller: &dyn GridCaller,
    activated: bool,
) -> &'static str {
    revoke_with_policy(j, key, caller, activated, &|| true).await
}
async fn revoke_with_policy(
    j: &mut Journal<'_>,
    key: &str,
    caller: &dyn GridCaller,
    activated: bool,
    policy: &(dyn Fn() -> bool + Send + Sync),
) -> &'static str {
    if !activated || !policy() {
        return "inactive";
    }
    match j.revoke_status(key) {
        Err(_) => return "held",
        Ok(Some(operation)) => {
            if operation.state == "confirmed" {
                return "revoked";
            }
            if !policy() {
                return "pending";
            }
            let response = call(
                caller,
                "POST",
                PATH,
                Some(json!({"action":"operation_status","operation_key":operation.operation_key})),
            )
            .await;
            return if policy() && response.is_some_and(|v| j.confirm_revocation(&operation, v)) {
                "revoked"
            } else {
                "pending"
            };
        }
        Ok(None) => {}
    }
    let Ok(Some(row)) = j.stale_link(key) else {
        return "held";
    };
    let Some(work_id) = row.intent["work_id"].as_str() else {
        return "held";
    };
    let Some(source) = call(caller, "GET", &format!("/api/v1/works/{work_id}"), None).await else {
        return "held";
    };
    let w = &source["work"];
    if !policy()
        || w["grid"] != row.scope[0]
        || w["owner"] != row.scope[2]
        || w["work_id"] != work_id
        || !integer(&w["version"], true)
    {
        return "held";
    }
    let query = json!({"action":"work_status","work_id":work_id,"card_version":w["version"]});
    let Some(status) = call(caller, "POST", PATH, Some(query.clone())).await else {
        return "held";
    };
    if !policy() || !workspace_projection(&query, &status) || status["role"] != "owner" {
        return "held";
    }
    let Some(held) = &row.wire else {
        return "held";
    };
    let brief = &held["brief"];
    let wire = json!({"action":"work_unlink_exact","work_id":work_id,"card_version":w["version"],"version":status["version"],"share_ref":brief["share_ref"],"goal_revision":brief["goal_revision"]});
    if !policy() {
        return "held";
    }
    let Ok(Some(operation)) = j.reserve_revocation(key, wire.clone()) else {
        return "held";
    };
    if !policy() {
        return "pending";
    }
    let response = call(
        caller,
        "POST",
        PATH,
        Some(json!({"sharing_version":1,"operation_key":operation.operation_key,"command":wire})),
    )
    .await;
    if policy() && response.is_some_and(|v| j.confirm_revocation(&operation, v)) {
        "revoked"
    } else {
        "pending"
    }
}
pub async fn revoke_stale_connected(
    j: &mut Journal<'_>,
    key: &str,
    link: &crate::grid::GridLink,
    activated: bool,
) -> &'static str {
    if !activated || j.scope != Some(("genesis", link.base_url.as_str(), link.tokens.civic_did())) {
        return "inactive";
    }
    let Some(caller) = AuthenticatedCaller::from_link(link) else {
        return "held";
    };
    revoke_stale(j, key, &caller, true).await
}

/// Open the existing per-DID ledger without creating a replacement or holding Brain mutexes across await.
pub(crate) fn scheduler_ledger(data_dir: &std::path::Path, did: &str) -> Option<Connection> {
    if did.is_empty() || did.contains(['/', '\\']) {
        return None;
    }
    let path = data_dir.join(format!("ledger_{}.db", did.replace(':', "_")));
    if !path.is_file() {
        return None;
    }
    let conn =
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).ok()?;
    conn.busy_timeout(std::time::Duration::from_secs(3)).ok()?;
    let owner: String = conn
        .query_row("SELECT did FROM durable_telos WHERE singleton=1", [], |r| {
            r.get(0)
        })
        .ok()?;
    (owner == did).then_some(conn)
}
/// P-GOALSHARERUN-01: only the trusted current release/policy closure reaches the dedicated transport.
pub(crate) async fn configured_cycle(
    data_dir: &std::path::Path,
    did: &str,
    grid: &str,
    link: &crate::grid::GridLink,
    turn: u64,
    current: std::sync::Arc<dyn Fn() -> bool + Send + Sync>,
) -> Vec<&'static str> {
    if grid != "genesis" || !current() {
        return vec![];
    }
    let Some(mut ledger) = scheduler_ledger(data_dir, did) else {
        return vec!["held"];
    };
    let mut telos = TelosManager::default();
    let scope = (grid, link.base_url.as_str(), link.tokens.civic_did());
    let mut journal = Journal::new(&mut ledger, did, &mut telos, Some(scope));
    let Ok((stale, pending, staged)) = journal.scheduled(turn) else {
        return vec!["held"];
    };
    let Some(mut caller) = AuthenticatedCaller::with_policy(link, current.clone()) else {
        return vec!["held"];
    };
    let owned_dir = data_dir.to_path_buf();
    let own = did.to_owned();
    let origin = link.base_url.clone();
    let civic = link.tokens.civic_did().to_owned();
    let gate = current.clone();
    caller.guard = Some(std::sync::Arc::new(move |body| {
        if !gate() {
            return false;
        }
        let Some(mut conn) = scheduler_ledger(&owned_dir, &own) else {
            return false;
        };
        let mut telos = TelosManager::default();
        let mut journal = Journal::new(
            &mut conn,
            &own,
            &mut telos,
            Some(("genesis", &origin, &civic)),
        );
        journal.authorized_wire(body)
    }));
    let mut outcomes = Vec::new();
    if let Some(key) = stale.filter(|_| current()) {
        outcomes.push(revoke_with_policy(&mut journal, &key, &caller, true, &*current).await);
    }
    if let Some(key) = pending.filter(|_| current()) {
        outcomes.push(execute_with_policy(&mut journal, &key, &caller, true, &*current).await);
    }
    if let Some(key) = staged.filter(|_| current()) {
        outcomes.push(execute_with_policy(&mut journal, &key, &caller, true, &*current).await);
    }
    outcomes
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Bytes,
        extract::State as AxumState,
        http::{HeaderMap, StatusCode},
        routing::{get, post},
        Router,
    };
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    use std::sync::{Arc, Mutex};
    const SENDER: &str = "did:civic:noesis:fixture";
    const PEER: &str = "did:civic:noesis:peer";
    const WORK: &str = "a0000000-0000-0000-0000-000000000001";
    const KEY: &str = "a0000000-0000-0000-0000-000000000002";
    const REF: &str = "a0000000-0000-0000-0000-000000000003";
    fn link() -> Value {
        json!({"action":"work_link","work_id":WORK,"card_version":4,"version":1,"goal_id":"g-1","goal_revision":1,"task_id":1,"step":2})
    }
    fn card(version: u64) -> Value {
        json!({"work":{"grid":"genesis","work_id":WORK,"owner":SENDER,"version":version,"stage":"build","plan_approved":true,
        "plan":[{"step":2,"done":false,"do":"private marker"}],"goal":"private marker"}})
    }
    fn init(conn: &mut Connection) -> TelosManager {
        conn.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
        let profile = durable_telos::open(
            conn,
            "fixture",
            &TelosManager::from_config(&["private goal"], &[], &[]),
            false,
        )
        .unwrap();
        conn.execute(
            "INSERT INTO goal_tasks(goal_key,description) VALUES('g-1','private milestone')",
            [],
        )
        .unwrap();
        profile
    }
    fn runner(cases: u32) -> TestRunner {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1729);
        eprintln!("P-GOALSHARERUNTIME seed={seed} cases={cases}");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        )
    }
    #[test]
    // P-GOALSHARERUN-01 actual scheduler selection rejects stale/foreign/cancelled candidates.
    fn p_goalshareruntime_01_owner_durable_consent() {
        runner(1000).run(&prop::collection::vec(0u8..5,1..10),|ops|{
            let d=tempfile::tempdir().unwrap();let path=d.path().join("ledger.db");
            let mut conn=Connection::open(&path).unwrap();let mut telos=init(&mut conn);
            let scope=("genesis","https://example.invalid",SENDER);
            let cmd=json!({"action":"stage","did":"fixture","expected_revision":0,"scope":[scope.0,scope.1,scope.2],"request_key":KEY,"intent":link()});
            let bytes=serde_json::to_vec(&cmd).unwrap();let mut saved=false;let mut active=true;let mut cancelled=false;
            for op in ops{
                match op{
                    0=>{
                        let mut j=Journal::new(&mut conn,"fixture",&mut telos,Some(scope));
                        let r=j.command(Some(&bytes));prop_assert_eq!(r.is_ok(),saved||active);if r.is_ok(){saved=true;}
                    }
                    1=>{let rev=telos.revision;durable_telos::change(&conn,"fixture",&mut telos,rev,|m|m.goals[0].priority=0.99).unwrap();active=false;}
                    2=>{let mut j=Journal::new(&mut conn,"fixture",&mut telos,Some(("other",scope.1,scope.2)));prop_assert!(j.load(KEY).unwrap().is_none());prop_assert_eq!(j.scheduled(0).unwrap(),(None,None,None));}
                    3 if saved&&!cancelled=>{
                        let mut j=Journal::new(&mut conn,"fixture",&mut telos,Some(scope));
                        let revision=j.command(None).unwrap()["revision"].clone();
                        j.command(Some(&serde_json::to_vec(&json!({"action":"cancel","did":"fixture","expected_revision":revision,"request_key":KEY})).unwrap())).unwrap();cancelled=true;
                    }
                    4=>{drop(conn);conn=Connection::open(&path).unwrap();telos=durable_telos::open(&mut conn,"fixture",&TelosManager::from_config(&["different"],&[],&[]),false).unwrap();}
                    _=>{}
                }
                let mut j=Journal::new(&mut conn,"fixture",&mut telos,Some(scope));
                let r=j.load(KEY).unwrap();prop_assert_eq!(r.is_some(),saved);
                if let Some((row,is_current))=r{prop_assert_eq!(is_current,active);prop_assert_eq!(row.state.as_str(),if cancelled{"cancelled"}else{"staged"});
                    prop_assert!(!current(j.conn,j.telos,Some(scope),row.expires_ms,&row));}
                prop_assert_eq!(j.scheduled(3).unwrap(),(None,None,(saved&&active&&!cancelled).then(||KEY.to_owned())));
            }
            Ok(())
        }).unwrap();
    }
    #[test]
    fn p_goalshareruntime_02_03_closed_projection_and_receipt() {
        runner(10000)
            .run(
                &(
                    any::<String>(),
                    any::<bool>(),
                    any::<bool>(),
                    any::<bool>(),
                    any::<bool>(),
                ),
                |(text, owner, current, approved, pending)| {
                    let mut c = card(if current { 4 } else { 5 });
                    c["work"]["goal"] = json!(text);
                    c["work"]["owner"] = json!(if owner { SENDER } else { PEER });
                    c["work"]["plan_approved"] = json!(approved);
                    c["work"]["plan"][0]["done"] = json!(!pending);
                    let result = brief_projection(
                        &link(),
                        ("genesis", "https://example.invalid", SENDER),
                        &c,
                        REF,
                    );
                    prop_assert_eq!(result.is_some(), owner && current && approved && pending);
                    if let Some(v) = result {
                        prop_assert_eq!(
                            Some(v),
                            brief_projection(
                                &link(),
                                ("genesis", "https://example.invalid", SENDER),
                                &card(4),
                                REF
                            )
                        );
                    }
                    Ok(())
                },
            )
            .unwrap();
        runner(10000).run(&(any::<bool>(),any::<bool>(),any::<bool>(),any::<bool>()),|(k,v,s,t)|{
            let r=json!({"receipt":{"operation_key":if k{KEY}else{REF},"status":if t{"applied"}else{"wrong"},"result":{"work_id":if s{WORK}else{REF},"card_version":4,"version":if v{2}else{3}}}});
            prop_assert_eq!(receipt_matches(KEY,&link(),&r),k&&v&&s&&t);Ok(())
        }).unwrap();
    }
    #[derive(Default)]
    struct Fixture {
        calls: Vec<Value>,
        held: std::collections::HashMap<String, Value>,
        work_version: u64,
        version: u64,
        lost: bool,
    }
    async fn work(
        AxumState(f): AxumState<Arc<Mutex<Fixture>>>,
        headers: HeaderMap,
    ) -> (StatusCode, String) {
        assert!(headers
            .get("authorization")
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("Bearer "));
        (
            StatusCode::OK,
            card(f.lock().unwrap().work_version).to_string(),
        )
    }
    async fn grid(
        AxumState(f): AxumState<Arc<Mutex<Fixture>>>,
        headers: HeaderMap,
        bytes: Bytes,
    ) -> (StatusCode, String) {
        assert!(headers
            .get("authorization")
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("Bearer "));
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        let mut f = f.lock().unwrap();
        f.calls.push(body.clone());
        if body["action"] == "work_status" {
            return (StatusCode::OK,json!({"work_id":WORK,"card_version":f.work_version,"version":f.version,"open":true,"role":"owner","members":[]}).to_string());
        }
        if body["action"] == "operation_status" {
            return (
                StatusCode::OK,
                f.held[body["operation_key"].as_str().unwrap()].to_string(),
            );
        }
        assert!(wire_request(&body, SENDER));
        let cmd = &body["command"];
        assert!(
            !body.to_string().contains("private marker")
                && !body.to_string().contains("private goal")
                && !body.to_string().contains("g-1")
        );
        if cmd["action"] == "work_unlink_exact" {
            assert!(cmd["share_ref"].as_str().is_some_and(uuid));
            assert_eq!(cmd["goal_revision"], 1);
        }
        f.version += 1;
        let receipt = json!({"receipt":{"operation_key":body["operation_key"],"status":"applied","result":{"work_id":WORK,"card_version":f.work_version,"version":f.version}}});
        f.held.insert(
            body["operation_key"].as_str().unwrap().to_owned(),
            receipt.clone(),
        );
        if !f.lost {
            f.lost = true;
            return (StatusCode::SERVICE_UNAVAILABLE, "{}".into());
        }
        (StatusCode::OK, receipt.to_string())
    }
    async fn authenticated_transport(scheduled: bool) {
        let fixture = Arc::new(Mutex::new(Fixture {
            work_version: 4,
            version: 1,
            ..Default::default()
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let router = Router::new()
            .route(PATH, post(grid))
            .route("/api/v1/works/{id}", get(work))
            .with_state(fixture.clone());
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let tokens = Arc::new(crate::grid::TokenManager::test_identity(
            "did:noesis:nous:fixture",
            SENDER,
        ));
        let link_grid = crate::grid::GridLink::new(&url, tokens);
        let scope = ("genesis", url.as_str(), SENDER);
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection::open(dir.path().join("ledger_fixture.db")).unwrap();
        let mut telos = init(&mut conn);
        let cmd = json!({"action":"stage","did":"fixture","expected_revision":0,"scope":[scope.0,scope.1,scope.2],"request_key":KEY,"intent":link()});
        let mut j = Journal::new(&mut conn, "fixture", &mut telos, Some(scope));
        j.command(Some(&serde_json::to_vec(&cmd).unwrap())).unwrap();
        if scheduled {
            assert!(configured_cycle(
                dir.path(),
                "fixture",
                "genesis",
                &link_grid,
                0,
                Arc::new(|| false)
            )
            .await
            .is_empty());
            assert!(fixture.lock().unwrap().calls.is_empty());
            let watched = fixture.clone();
            assert_eq!(
                configured_cycle(
                    dir.path(),
                    "fixture",
                    "genesis",
                    &link_grid,
                    1,
                    Arc::new(move || watched.lock().unwrap().calls.is_empty())
                )
                .await,
                vec!["held"]
            );
            assert_eq!(j.load(KEY).unwrap().unwrap().0.state, "staged");
            assert_eq!(
                configured_cycle(
                    dir.path(),
                    "fixture",
                    "genesis",
                    &link_grid,
                    2,
                    Arc::new(|| true)
                )
                .await,
                vec!["pending"]
            );
            let before = fixture.lock().unwrap().calls.len();
            assert!(configured_cycle(
                dir.path(),
                "fixture",
                "genesis",
                &link_grid,
                3,
                Arc::new(|| false)
            )
            .await
            .is_empty());
            assert_eq!(fixture.lock().unwrap().calls.len(), before);
            assert_eq!(
                configured_cycle(
                    dir.path(),
                    "fixture",
                    "genesis",
                    &link_grid,
                    4,
                    Arc::new(|| true)
                )
                .await,
                vec!["confirmed"]
            );
        } else {
            assert_eq!(
                execute_connected(&mut j, KEY, &link_grid, false).await,
                "inactive"
            );
            assert!(fixture.lock().unwrap().calls.is_empty());
            assert_eq!(
                execute_connected(&mut j, KEY, &link_grid, true).await,
                "pending"
            );
            assert_eq!(
                execute_connected(&mut j, KEY, &link_grid, true).await,
                "confirmed"
            );
        }
        let rev = telos.revision;
        durable_telos::change(&conn, "fixture", &mut telos, rev, |m| {
            m.goals[0].priority = 0.99
        })
        .unwrap();
        fixture.lock().unwrap().work_version = 5;
        let mut j = Journal::new(&mut conn, "fixture", &mut telos, Some(scope));
        if scheduled {
            assert_eq!(
                configured_cycle(
                    dir.path(),
                    "fixture",
                    "genesis",
                    &link_grid,
                    5,
                    Arc::new(|| true)
                )
                .await,
                vec!["revoked"]
            );
            assert!(configured_cycle(
                dir.path(),
                "fixture",
                "genesis",
                &link_grid,
                6,
                Arc::new(|| true)
            )
            .await
            .is_empty());
        } else {
            assert_eq!(
                revoke_stale_connected(&mut j, KEY, &link_grid, true).await,
                "revoked"
            );
            assert_eq!(
                revoke_stale_connected(&mut j, KEY, &link_grid, true).await,
                "revoked"
            );
        }
        assert_eq!(
            fixture
                .lock()
                .unwrap()
                .calls
                .iter()
                .filter(|v| v["sharing_version"] == 1)
                .count(),
            2
        );
        server.abort();
    }
    #[tokio::test]
    async fn p_goalshareruntime_real_authenticated_transport_and_exact_revoke() {
        authenticated_transport(false).await;
    }
    #[tokio::test]
    async fn p_goalshare_run_01_actual_scheduled_consent_and_revocation() {
        authenticated_transport(true).await;
    }
}
