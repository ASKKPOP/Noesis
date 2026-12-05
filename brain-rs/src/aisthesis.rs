//! Aisthesis — in-world perception, a port of `noesis_brain/aisthesis/` (port piece P4, PR 2).
//!
//! Holds a keyed picture of the surroundings (the Grid's parcels and built objects), compares each
//! new reading with the last, and yields the changes worth noticing. Pure: no clock, no I/O.

use std::collections::{BTreeMap, HashMap};

use crate::json::{self, Object, Value};
use crate::pytext::py_repr;

/// Changes kept from one look.
pub const MAX_PERCEPTS: usize = 12;
/// A change at least this salient is written to memory.
pub const MEMORY_THRESHOLD: f64 = 0.5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PerceptKind {
    Appeared,
    Vanished,
    Changed,
}

impl PerceptKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PerceptKind::Appeared => "appeared",
            PerceptKind::Vanished => "vanished",
            PerceptKind::Changed => "changed",
        }
    }

    pub fn salience(self) -> f64 {
        match self {
            PerceptKind::Appeared | PerceptKind::Vanished => 0.6,
            PerceptKind::Changed => 0.4,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Percept {
    pub kind: PerceptKind,
    pub subject: String,
    pub label: String,
    pub zone: String,
}

impl Percept {
    /// `Percept.describe`.
    pub fn describe(&self) -> String {
        let place = if self.zone.is_empty() { String::new() } else { format!(" in {}", self.zone) };
        format!("{}{place} {}", self.label, self.kind.as_str())
    }
}

type Labels = HashMap<String, (String, String)>;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Aisthesis {
    salience_floor: f64,
    /// key -> signature; `None` until the first look.
    model: Option<BTreeMap<String, String>>,
    /// key -> (label, zone), kept so that what vanished can still be named.
    labels: Labels,
    pub percepts: Vec<Percept>,
}

/// Python's `str(value)` of something `json.loads` returned.
fn text(value: &Value) -> String {
    match value {
        Value::Str(s) => s.clone(),
        other => py_repr(other),
    }
}

/// `str(obj.get(first, obj.get(second, …, default)))`: the first key present wins, even when null.
fn pick(object: &Object, keys: &[&str], default: &str) -> String {
    keys.iter().find_map(|key| json::get(object, key)).map_or_else(|| default.to_string(), text)
}

impl Aisthesis {
    /// From the configuration's `aisthesis` section; `Err` where Python's `float()` would raise.
    pub fn from_config(section: Option<&Value>) -> Result<Aisthesis, String> {
        let floor = match section {
            Some(Value::Object(object)) => json::get(object, "salience_floor"),
            _ => None,
        };
        let salience_floor = match floor {
            None => 0.0,
            Some(Value::Int(n)) => *n as f64,
            Some(Value::Float(x)) => *x,
            Some(Value::Bool(b)) => f64::from(u8::from(*b)),
            Some(Value::Str(s)) => s.trim().parse().map_err(|_| "aisthesis.salience_floor is not a number".to_string())?,
            Some(_) => return Err("aisthesis.salience_floor is not a number".to_string()),
        };
        Ok(Aisthesis { salience_floor, ..Aisthesis::default() })
    }

    /// Compare this reading with the last. The first reading is the baseline and notices nothing.
    pub fn perceive(&mut self, parcels: &[Value], objects: &[Value]) -> &[Percept] {
        let (model, labels) = flatten(parcels, objects);
        let percepts = match &self.model {
            None => {
                self.labels = labels;
                Vec::new()
            }
            Some(old) => {
                let percepts = self.diff(old, &model, &labels);
                self.labels.extend(labels);
                percepts
            }
        };
        self.model = Some(model);
        self.percepts = percepts;
        &self.percepts
    }

    fn diff(&self, old: &BTreeMap<String, String>, new: &BTreeMap<String, String>, labels: &Labels) -> Vec<Percept> {
        let make = |kind: PerceptKind, key: &str, names: &Labels| {
            let (label, zone) = names.get(key).cloned().unwrap_or_else(|| ("something".to_string(), String::new()));
            Percept { kind, subject: key.to_string(), label, zone }
        };
        let mut percepts: Vec<Percept> = new.keys().filter(|k| !old.contains_key(*k)).map(|k| make(PerceptKind::Appeared, k, labels)).collect();
        percepts.extend(old.keys().filter(|k| !new.contains_key(*k)).map(|k| make(PerceptKind::Vanished, k, &self.labels)));
        percepts.extend(old.iter().filter(|(k, was)| new.get(*k).is_some_and(|is| is != *was)).map(|(k, _)| make(PerceptKind::Changed, k, labels)));
        // A floor that is not a number keeps nothing, as `salience >= nan` is False.
        percepts.retain(|p| p.kind.salience() >= self.salience_floor);
        percepts.sort_by(|a, b| b.kind.salience().total_cmp(&a.kind.salience()).then_with(|| a.subject.cmp(&b.subject)));
        percepts.truncate(MAX_PERCEPTS);
        percepts
    }

    /// How many of the latest percepts are worth remembering.
    pub fn salient(&self) -> usize {
        self.percepts.iter().filter(|p| p.kind.salience() >= MEMORY_THRESHOLD).count()
    }

    /// `describe(max_percepts=5)`: the percepts are already in salience order.
    pub fn describe(&self) -> String {
        if self.percepts.is_empty() {
            return "Nothing new in the surroundings.".to_string();
        }
        let top: Vec<String> = self.percepts.iter().take(5).map(Percept::describe).collect();
        format!("I notice: {}.", top.join("; "))
    }

    /// `snapshot()`, as `/local/state` shows it.
    pub fn snapshot(&self) -> Value {
        let field = |k: &str, v: Value| (k.to_string(), v);
        let s = |t: &str| Value::Str(t.to_string());
        let percepts = self
            .percepts
            .iter()
            .map(|p| {
                Value::Object(vec![
                    field("kind", s(p.kind.as_str())),
                    field("subject", s(&p.subject)),
                    field("label", s(&p.label)),
                    field("zone", s(&p.zone)),
                    field("salience", Value::Float(p.kind.salience())),
                ])
            })
            .collect();
        Value::Object(vec![
            field("percept_count", Value::Int(self.percepts.len() as i64)),
            field("percepts", Value::List(percepts)),
            field("world_size", Value::Int(self.model.as_ref().map_or(0, BTreeMap::len) as i64)),
        ])
    }
}

/// Parcels and objects as (key -> signature, key -> (label, zone)). What is not an object is skipped.
fn flatten(parcels: &[Value], objects: &[Value]) -> (BTreeMap<String, String>, Labels) {
    let mut model = BTreeMap::new();
    let mut labels = Labels::new();
    let id = |object: &Object, keys: [&str; 2], index: usize| {
        keys.iter().find_map(|key| json::get(object, key)).map_or_else(|| index.to_string(), text)
    };
    for (index, item) in objects.iter().enumerate() {
        let Value::Object(object) = item else { continue };
        let key = format!("object:{}", id(object, ["id", "object_id"], index));
        let kind = pick(object, &["kind", "type", "name"], "object");
        let zone = pick(object, &["zone", "sector"], "");
        let status = pick(object, &["status"], "");
        model.insert(key.clone(), format!("{kind}|{status}|{zone}"));
        labels.insert(key, (format!("a {kind}"), zone));
    }
    for (index, item) in parcels.iter().enumerate() {
        let Value::Object(parcel) = item else { continue };
        let key = format!("parcel:{}", id(parcel, ["id", "parcel_id"], index));
        let [status, owner, structure] = ["status", "owner", "structure"].map(|k| pick(parcel, &[k], ""));
        model.insert(key.clone(), format!("{status}|{owner}|{structure}"));
        labels.insert(key, ("a parcel".to_string(), pick(parcel, &["zone"], "")));
    }
    (model, labels)
}
