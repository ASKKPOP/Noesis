//! One Nous as the Rust Brain holds it: who it is (from its configuration), where its data
//! lives, and what `GET /local/state` reports about it.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use noesis_brain::config::{parse_yaml, spawn, Nous};
use noesis_brain::json::{self, Object, Value};
use noesis_brain::psyche::Dimension;
use noesis_brain::pytext::{py_str, truthy};
use noesis_brain::thymos::Emotion;
use sha2::{Digest, Sha256};

use crate::store::{self, Databases, Fault};

/// The praxis repertoire: `len(praxis.OUTWARD_VERBS)` in the Python Brain.
pub const OUTWARD_VERB_COUNT: i64 = 31;

const BRIDGE_CAPABILITIES: [&str; 3] = ["notebook", "supervision", "sim_use"];

/// The operator bridge's consent gate, from the `bridge` section of the configuration.
#[derive(Debug, Clone, PartialEq)]
pub struct BridgeGate {
    pub enabled: bool,
    /// Recognised grants, sorted.
    pub grants: Vec<String>,
    pub sim_use_live: bool,
    pub nous_type: String,
    pub notebook_dir: Option<PathBuf>,
}

impl BridgeGate {
    /// `ConsentGate(config.get("bridge", {}))`. A section Python cannot read stops the Brain.
    pub fn from_config(section: Option<&Value>) -> Result<BridgeGate, String> {
        let empty = Vec::new();
        let config: &Object = match section {
            Some(Value::Object(object)) => object,
            Some(other) if truthy(Some(other)) => return Err("the bridge section must be a mapping".into()),
            _ => &empty,
        };
        let grants_raw = json::get(config, "grants");
        let mut grants: Vec<String> = match grants_raw {
            Some(v) if !truthy(Some(v)) => Vec::new(),
            None => Vec::new(),
            Some(Value::List(items)) => items.iter().map(|g| py_str(Some(g))).collect(),
            Some(Value::Object(object)) => object.iter().map(|(k, _)| k.clone()).collect(),
            Some(Value::Str(s)) => s.chars().map(|c| c.to_string()).collect(),
            Some(_) => return Err("bridge.grants must be a list".into()),
        };
        grants.retain(|g| BRIDGE_CAPABILITIES.contains(&g.as_str()));
        grants.sort();
        grants.dedup();
        let notebook_dir = match json::get(config, "notebook_dir") {
            Some(v) if truthy(Some(v)) => Some(expand_user(&py_str(Some(v)))),
            _ => None,
        };
        Ok(BridgeGate {
            enabled: truthy(json::get(config, "enabled")),
            grants,
            sim_use_live: truthy(json::get(config, "sim_use_live")),
            nous_type: json::get(config, "nous_type").map_or_else(|| "A".to_string(), |v| py_str(Some(v))),
            notebook_dir,
        })
    }

    pub fn allows(&self, capability: &str) -> bool {
        self.enabled && self.grants.iter().any(|g| g == capability)
    }

    /// `provider.available()`: the notebook needs its folder; the camera needs OpenCV,
    /// which the Rust Brain does not have; driving apps is always available (dry-run).
    fn available(&self, capability: &str) -> bool {
        match capability {
            "notebook" => self.notebook_dir.as_deref().is_some_and(Path::is_dir),
            "sim_use" => true,
            _ => false,
        }
    }
}

/// `Path(text).expanduser()` for `~` and `~/…`.
fn expand_user(text: &str) -> PathBuf {
    match (text.strip_prefix('~'), std::env::var_os("HOME")) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with('/') => {
            PathBuf::from(format!("{}{rest}", PathBuf::from(home).display()))
        }
        _ => PathBuf::from(text),
    }
}

/// Everything the Brain is started with.
#[derive(Debug, Clone)]
pub struct Settings {
    pub yaml: String,
    pub did: String,
    pub grid_name: String,
    pub location: String,
    pub data_dir: Option<PathBuf>,
}

pub struct Brain {
    pub nous: Nous,
    pub did: String,
    pub grid_name: String,
    pub location: String,
    pub bridge: BridgeGate,
    /// `None` when the Brain was started without a data folder (nothing persists).
    pub db: Option<Mutex<Databases>>,
}

impl Brain {
    pub fn open(settings: &Settings) -> Result<Brain, String> {
        let nous = spawn(&settings.yaml)?;
        let config = parse_yaml(&settings.yaml)?;
        let bridge = BridgeGate::from_config(json::get(&config, "bridge"))?;
        let db = match &settings.data_dir {
            Some(dir) => Some(Mutex::new(Databases::open(dir, &settings.did).map_err(|Fault(e)| e)?)),
            None => None,
        };
        Ok(Brain {
            nous,
            did: settings.did.clone(),
            grid_name: settings.grid_name.clone(),
            location: settings.location.clone(),
            bridge,
            db,
        })
    }

    /// `BrainHandler.get_state()`. Only the memory part may fail quietly (an empty list),
    /// as in Python; any other unreadable row fails the request.
    pub fn state(&self) -> Result<Value, Fault> {
        let psyche = &self.nous.psyche;
        let thymos = &self.nous.thymos;
        let goals: Vec<Value> = self
            .nous
            .telos
            .active_goals()
            .into_iter()
            .map(|g| {
                let digest = Sha256::digest(g.description.as_bytes());
                let id: String = digest.iter().map(|b| format!("{b:02x}")).collect::<String>()[..12].to_string();
                obj(vec![("id", Value::Str(id)), ("description", s(&g.description)), ("priority", Value::Float(g.priority))])
            })
            .collect();
        let resilience = psyche.numeric(Dimension::Resilience);
        let psyche_dict = obj(vec![
            ("openness", Value::Float(psyche.numeric(Dimension::Openness))),
            ("conscientiousness", Value::Float(psyche.numeric(Dimension::Conscientiousness))),
            ("extraversion", Value::Float(psyche.numeric(Dimension::Extraversion))),
            ("agreeableness", Value::Float(psyche.numeric(Dimension::Agreeableness))),
            ("neuroticism", Value::Float(0.0_f64.max(1.0_f64.min(1.0 - resilience)))),
            ("resilience", Value::Float(resilience)),
            ("ambition", Value::Float(psyche.numeric(Dimension::Ambition))),
            ("archetype", s(&psyche.archetype)),
        ]);
        let emotions: Object = Emotion::ALL
            .iter()
            .map(|e| (e.as_str().to_string(), Value::Float(0.0_f64.max(1.0_f64.min(thymos.intensities[*e as usize])))))
            .collect();

        let guard = self.db.as_ref().map(|m| m.lock().unwrap_or_else(|p| p.into_inner()));
        let db = guard.as_deref();
        let highlights = match db {
            None => Vec::new(),
            // Python logs and shows no highlights when the memories cannot be read.
            Some(db) => store::recent_memories(&db.nous, 5).map_or_else(|_| Vec::new(), |memories| {
                memories
                    .into_iter()
                    .map(|m| {
                        let summary = if truthy(Some(&m.content)) { py_str(Some(&m.content)) } else { String::new() };
                        obj(vec![("timestamp", Value::Str(m.created_at)), ("kind", Value::Str(m.memory_type)), ("summary", Value::Str(summary))])
                    })
                    .collect()
            }),
        };
        let synopsis = match db {
            None => obj(vec![("count", Value::Int(0)), ("latest", Value::Null)]),
            Some(db) => store::synopsis_snapshot(&db.synopsis)?,
        };
        let scheduler = match db {
            None => obj(vec![("counts", Value::Object(Vec::new())), ("next_due_tick", Value::Null)]),
            Some(db) => store::scheduler_snapshot(&db.scheduler)?,
        };
        let journal = store::bridge_journal(db.map(|d| &d.bridge))?;
        let gate = &self.bridge;
        let bridge = obj(vec![
            (
                "gate",
                obj(vec![
                    ("enabled", Value::Bool(gate.enabled)),
                    ("grants", Value::List(gate.grants.iter().map(|g| s(g)).collect())),
                    ("sim_use_live", Value::Bool(gate.sim_use_live)),
                    ("nous_type", s(&gate.nous_type)),
                ]),
            ),
            (
                "capabilities",
                Value::Object(
                    BRIDGE_CAPABILITIES
                        .iter()
                        .map(|cap| {
                            let registered = gate.allows(cap);
                            (
                                cap.to_string(),
                                obj(vec![
                                    ("granted", Value::Bool(gate.allows(cap))),
                                    ("registered", Value::Bool(registered)),
                                    ("available", Value::Bool(registered && gate.available(cap))),
                                ]),
                            )
                        })
                        .collect(),
                ),
            ),
            ("journal_count", journal.count),
            ("journal_by_capability", Value::Object(journal.by_capability)),
            ("recent", Value::List(journal.recent)),
        ]);

        Ok(obj(vec![
            ("name", s(&psyche.name)),
            ("archetype", s(&psyche.archetype)),
            ("mood", s(thymos.current_mood())),
            ("emotions", s(&thymos.describe())),
            ("active_goals", Value::List(self.nous.telos.active_goals().iter().map(|g| s(&g.description)).collect())),
            ("location", s(&self.location)),
            ("did", s(&self.did)),
            ("grid_name", s(&self.grid_name)),
            ("psyche", psyche_dict),
            ("thymos", obj(vec![("mood", s(thymos.current_mood())), ("emotions", Value::Object(emotions))])),
            ("telos", obj(vec![("active_goals", Value::List(goals))])),
            ("memory_highlights", Value::List(highlights)),
            ("aisthesis", obj(vec![("percept_count", Value::Int(0)), ("percepts", Value::List(Vec::new())), ("world_size", Value::Int(0))])),
            (
                "praxis",
                obj(vec![
                    ("total_deeds", Value::Int(0)),
                    ("verb_counts", Value::Object(Vec::new())),
                    ("recent", Value::List(Vec::new())),
                    ("repertoire_size", Value::Int(OUTWARD_VERB_COUNT)),
                ]),
            ),
            ("synopsis", synopsis),
            ("scheduler", scheduler),
            ("bridge", bridge),
        ]))
    }
}

fn s(text: &str) -> Value {
    Value::Str(text.to_string())
}

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}
