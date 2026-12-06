//! The rules of a Nous's property cycle (port piece P4 PR 8b), as the Python Brain's
//! `property_logic.py`, `prompts/property_decision.py` and the schema gate `build_civic_land_action`:
//! which parcels, structure types and furniture kinds are put to the model, what a decision of the
//! model may send to the Grid, and the question itself. Nothing here reads the Grid or asks a model.
//!
//! A Nous is offered only what the Grid would accept (P-PROPERTY-01); what it buys leaves its
//! balance at least the reserve, a tenth of the price (P-PROPERTY-02); an answer that cannot be
//! read, or that was not offered, does nothing (P-PROPERTY-03). Amounts are wei and may be larger
//! than 64 bits, as Python's integers are.

use sha2::{Digest, Sha256};

use crate::economic_logic::{text_of, Big};
use crate::json::{get, Object, Value};
use crate::pytext::{first_chars, strip};

pub const VERB_BUY: &str = "buy_parcel";
pub const VERB_BUILD: &str = "build";
pub const VERB_EXTEND: &str = "extend_interior";

/// Where a parcel may be bought. Civic commons also show as `available` and are never offered.
pub const PURCHASABLE_ZONES: [&str; 4] = ["residential", "business", "shopping", "manufacture"];
/// Which zones take which structure; the order is the order in which types are offered.
pub const STRUCTURE_ZONE_FIT: [(&str, &[&str]); 4] = [
    ("home", &["residential"]),
    ("shop", &["business", "shopping", "manufacture"]),
    ("workshop", &["business", "shopping", "manufacture"]),
    ("venue", &["residential", "business", "shopping", "manufacture"]),
];
pub const MIRROR_KINDS: [&str; 6] = ["bed", "closet", "shelf", "kitchen", "bathroom", "decor"];
pub const FUNCTIONAL_KINDS: [&str; 7] =
    ["work_desk", "sim_board", "meeting_table", "game_table", "task_board", "skill_terminal", "shop_counter"];
pub const VISIBILITIES: [&str; 2] = ["open", "private"];
/// Kept back at a purchase so the first upkeep can be met: 1000 of 10000 of the price.
pub const RESERVE_BPS: i64 = 1000;
pub const MAX_CANDIDATES: usize = 5;
pub const FURNISH_CAP: usize = 12;
pub const NAME_MAX: usize = 40;
const CLOSING: &str = "Choosing \"none\" is a real choice.";

/// What the cycle may offer right now.
#[derive(Debug, Clone, PartialEq)]
pub struct Stage {
    /// `land`, `build` or `furnish`.
    pub name: String,
    /// The owned parcel, for build and furnish.
    pub parcel: Option<Object>,
    pub options: Options,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Options {
    /// Candidate parcels, in the land stage.
    Parcels(Vec<Object>),
    /// Structure types or furniture kinds.
    Names(Vec<String>),
}

impl Options {
    fn names(&self) -> &[String] {
        match self {
            Options::Names(names) => names,
            Options::Parcels(_) => &[],
        }
    }
}

/// What a valid decision comes to: the verb, the parcel it is about, and the metadata of the
/// action (`build_civic_land_action`), in Python's key order.
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub verb: &'static str,
    pub parcel: String,
    pub metadata: Object,
}

/// How an owner appears in the public parcel feed.
pub fn civic_did_hash(civic_did: &str) -> String {
    Sha256::digest(civic_did.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `price * 1000 // 10000`.
pub fn reserve_for(price: &Big) -> Big {
    price.floor_tenth()
}

fn text(s: &str) -> Value {
    Value::Str(s.to_string())
}

/// `balance_of`: the Nous's wei balance from the account feed, a whole number; zero when the answer is
/// not one. ASCII digits only, as `_price`: more than 4300 digits is no balance either.
pub fn balance_of(account: &Object) -> Big {
    let zero = Big::zero();
    match get(account, "balance_wei") {
        Some(v @ (Value::Int(_) | Value::BigInt(_))) => Big::of(v).filter(|b| *b >= zero).unwrap_or(zero),
        Some(Value::Str(s)) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => Big::parse(s).unwrap_or(zero),
        _ => zero,
    }
}

/// `_price`: a parcel's price as a whole number, or `None` when the feed row is not usable.
pub fn price_of(parcel: &Object) -> Option<Big> {
    match get(parcel, "price_wei")? {
        v @ (Value::Int(_) | Value::BigInt(_)) => Big::of(v),
        Value::Str(s) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => Big::parse(s),
        _ => None,
    }
}

fn affords(price: &Big, balance: &Big) -> bool {
    price.plus(&reserve_for(price)) <= *balance
}

/// `own_parcel`: the first parcel the feed marks with this Nous's hash. One parcel is handled.
pub fn own_parcel(parcels: &[Value], civic_did: &str) -> Option<Object> {
    let mine = civic_did_hash(civic_did);
    parcels.iter().find_map(|p| match p {
        Value::Object(o)
            if matches!(get(o, "owner_civic_did_hash"), Some(Value::Str(h)) if *h == mine)
                && matches!(get(o, "id"), Some(Value::Str(_))) =>
        {
            Some(o.clone())
        }
        _ => None,
    })
}

type Priced = (Big, String, Object);

/// `candidates`: parcels this Nous could buy now and still hold the reserve, at most
/// [`MAX_CANDIDATES`], every affordable zone shown once before any twice, ordered by (price, id).
pub fn candidates(parcels: &[Value], balance: &Big) -> Vec<Object> {
    let mut out: Vec<Priced> = Vec::new();
    for p in parcels {
        let Value::Object(o) = p else { continue };
        let Some(Value::Str(id)) = get(o, "id").filter(|v| !matches!(v, Value::Str(s) if s.is_empty())) else { continue };
        if !matches!(get(o, "status"), Some(Value::Str(s)) if s == "available") {
            continue;
        }
        let Some(Value::Str(zone)) = get(o, "zone") else { continue };
        if !PURCHASABLE_ZONES.contains(&zone.as_str()) {
            continue;
        }
        let Some(price) = price_of(o).filter(Big::is_positive) else { continue };
        if !affords(&price, balance) {
            continue;
        }
        out.push((price, id.clone(), o.clone()));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    let mut by_zone: Vec<(String, Vec<Priced>)> = Vec::new();
    for item in out {
        let zone = match get(&item.2, "zone") {
            Some(Value::Str(z)) => z.clone(),
            _ => unreachable!("a candidate has a text zone"),
        };
        match by_zone.iter_mut().find(|(z, _)| *z == zone) {
            Some((_, list)) => list.push(item),
            None => by_zone.push((zone, vec![item])),
        }
    }
    // Zones in order of their cheapest parcel, then name; one parcel from each in turn.
    by_zone.sort_by(|a, b| a.1[0].0.cmp(&b.1[0].0).then_with(|| a.0.cmp(&b.0)));
    let mut picked: Vec<Priced> = Vec::new();
    let mut depth = 0;
    while picked.len() < MAX_CANDIDATES && by_zone.iter().any(|(_, l)| depth < l.len()) {
        for (_, list) in &by_zone {
            if depth < list.len() && picked.len() < MAX_CANDIDATES {
                picked.push(list[depth].clone());
            }
        }
        depth += 1;
    }
    picked.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    picked.into_iter().map(|(_, _, o)| o).collect()
}

/// `allowed_types`.
pub fn allowed_types(zone: Option<&Value>) -> Vec<String> {
    let Some(Value::Str(zone)) = zone else { return Vec::new() };
    STRUCTURE_ZONE_FIT.iter().filter(|(_, zones)| zones.contains(&zone.as_str())).map(|(t, _)| t.to_string()).collect()
}

/// `valid_kinds`: rotated by the tick, so that none always comes first.
pub fn valid_kinds(structure_type: Option<&Value>, tick: i64) -> Vec<String> {
    let mut kinds: Vec<&str> = Vec::new();
    if matches!(structure_type, Some(Value::Str(t)) if t == "home") {
        kinds.extend(MIRROR_KINDS);
    }
    kinds.extend(FUNCTIONAL_KINDS);
    let shift = tick.rem_euclid(kinds.len() as i64) as usize;
    kinds[shift..].iter().chain(&kinds[..shift]).map(|k| k.to_string()).collect()
}

/// `interior_summary`: area name → kinds, in the order the areas first appear. Kinds only: an
/// object's name or state never reaches a prompt.
pub fn interior_summary(interior: Option<&Value>) -> Vec<(String, Vec<String>)> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    let Some(Value::Object(o)) = interior else { return out };
    let Some(Value::List(areas)) = get(o, "areas") else { return out };
    for area in areas {
        let Value::Object(a) = area else { continue };
        let Some(Value::Str(name)) = get(a, "name") else { continue };
        let kinds: Vec<String> = match get(a, "objects") {
            Some(Value::List(objects)) => objects
                .iter()
                .filter_map(|o| match o {
                    Value::Object(o) => match get(o, "kind") {
                        Some(Value::Str(k)) => Some(k.clone()),
                        _ => None,
                    },
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };
        match out.iter_mut().find(|(n, _)| n == name) {
            Some((_, list)) => list.extend(kinds),
            None => out.push((name.clone(), kinds)),
        }
    }
    out
}

pub fn interior_count(interior: Option<&Value>) -> usize {
    interior_summary(interior).iter().map(|(_, kinds)| kinds.len()).sum()
}

/// `plan_stage`: which single stage applies, or `None` when nothing can be done. The furnishing
/// cap is applied by the caller, which has to read the interior first.
pub fn plan_stage(parcels: &[Value], civic_did: &str, balance: &Big, tick: i64) -> Option<Stage> {
    let Some(mine) = own_parcel(parcels, civic_did) else {
        let options = candidates(parcels, balance);
        return (!options.is_empty()).then(|| Stage { name: "land".into(), parcel: None, options: Options::Parcels(options) });
    };
    match get(&mine, "structure") {
        Some(Value::Object(structure)) => {
            let kinds = valid_kinds(get(structure, "type"), tick);
            Some(Stage { name: "furnish".into(), parcel: Some(mine), options: Options::Names(kinds) })
        }
        _ => {
            let types = allowed_types(get(&mine, "zone"));
            (!types.is_empty()).then(|| Stage { name: "build".into(), parcel: Some(mine), options: Options::Names(types) })
        }
    }
}

fn word<'a>(decision: &'a Object, key: &str) -> Option<&'a str> {
    match get(decision, key) {
        Some(Value::Str(s)) => Some(s),
        _ => None,
    }
}

fn parcel_id(stage: &Stage) -> Option<&str> {
    match get(stage.parcel.as_ref()?, "id") {
        Some(Value::Str(id)) => Some(id),
        _ => None,
    }
}

/// `validate`: a parsed decision against the stage it was offered in. `None` when the decision is
/// `none`, belongs to another stage, or carries a value that was not offered; never panics on a
/// malformed one.
pub fn validate(stage: &Stage, decision: &Value, balance: &Big, interior: Option<&Value>) -> Option<Verdict> {
    let Value::Object(decision) = decision else { return None };
    let action = word(decision, "action");

    if stage.name == "land" && action == Some("buy_parcel") {
        let pid = word(decision, "parcel")?;
        let Options::Parcels(options) = &stage.options else { return None };
        let chosen = options.iter().find(|c| matches!(get(c, "id"), Some(Value::Str(id)) if id == pid))?;
        let price = price_of(chosen)?;
        if !affords(&price, balance) {
            return None;
        }
        let metadata = vec![
            ("parcel".to_string(), text(pid)),
            ("zone".to_string(), get(chosen, "zone").cloned().unwrap_or(Value::Null)),
            ("max_price".to_string(), price.to_value()),
        ];
        return Some(Verdict { verb: VERB_BUY, parcel: pid.to_string(), metadata });
    }

    if stage.name == "build" && action == Some("build") && stage.parcel.is_some() {
        let kind = word(decision, "type").filter(|k| stage.options.names().iter().any(|o| o == k))?;
        let visibility = word(decision, "visibility").filter(|v| VISIBILITIES.contains(v))?;
        let name = strip(word(decision, "name")?);
        if !(1..=NAME_MAX).contains(&name.chars().count()) {
            return None;
        }
        let pid = parcel_id(stage)?;
        let metadata = vec![
            ("parcel".to_string(), text(pid)),
            ("type".to_string(), text(kind)),
            ("name".to_string(), text(name)),
            ("visibility".to_string(), text(visibility)),
        ];
        return Some(Verdict { verb: VERB_BUILD, parcel: pid.to_string(), metadata });
    }

    if stage.name == "furnish" && action == Some("furnish") && stage.parcel.is_some() {
        let kind = word(decision, "kind").filter(|k| stage.options.names().iter().any(|o| o == k))?;
        let area = word(decision, "area").filter(|a| {
            (1..=24).contains(&a.chars().count()) && a.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        })?;
        if interior_count(interior) >= FURNISH_CAP {
            return None;
        }
        let pid = parcel_id(stage)?;
        let metadata = vec![("area".to_string(), text(area)), ("kind".to_string(), text(kind))];
        return Some(Verdict { verb: VERB_EXTEND, parcel: pid.to_string(), metadata });
    }

    None
}

/// `build_property_decision_prompt`: the one stage that applies, and the one decision asked for.
pub fn build_property_decision_prompt(stage: &Stage, balance: &Big, interior: Option<&Value>, lessons: &[Value]) -> String {
    let mut lines: Vec<String> = vec![format!("Your wei balance: {balance}.")];
    if !lessons.is_empty() {
        lines.push("What you learned before:".into());
        lines.extend(lessons.iter().take(3).map(|l| format!("  - {}", first_chars(&text_of(Some(l)), 200))));
    }
    let said = |o: &Object, key: &str| text_of(get(o, key));
    let empty = Object::new();
    match stage.name.as_str() {
        "land" => {
            lines.push(
                "You own no land in this Grid. These parcels are for sale and within your means (upkeep is charged every period, so part of your balance is kept back):"
                    .into(),
            );
            if let Options::Parcels(parcels) = &stage.options {
                for c in parcels {
                    let reserve = price_of(c).map_or_else(Big::zero, |p| reserve_for(&p));
                    lines.push(format!(
                        "  - {}: zone '{}', price {} wei (reserve {reserve} wei).",
                        said(c, "id"),
                        said(c, "zone"),
                        said(c, "price_wei"),
                    ));
                }
            }
            lines.push(
                "\nDecide, in character, guided by your goals. Reply with ONE JSON object only:\n{\"action\": \"buy_parcel\", \"parcel\": \"<one of the ids above>\", \"reason\": \"<one sentence>\"}\nor {\"action\": \"none\", \"reason\": \"<one sentence>\"}"
                    .into(),
            );
        }
        "build" => {
            let parcel = stage.parcel.as_ref().unwrap_or(&empty);
            lines.push(format!("You own the parcel {} in zone '{}'. Nothing is built on it yet.", said(parcel, "id"), said(parcel, "zone")));
            lines.push(format!("You may build one structure there. Types allowed in this zone: {}.", stage.options.names().join(", ")));
            lines.push(format!("Visibility: {}.", VISIBILITIES.join(" or ")));
            lines.push(
                "\nDecide, in character, guided by your goals. Reply with ONE JSON object only:\n{\"action\": \"build\", \"type\": \"<one of the types above>\", \"name\": \"<a short name, at most 40 characters>\", \"visibility\": \"open\" | \"private\", \"reason\": \"<one sentence>\"}\nor {\"action\": \"none\", \"reason\": \"<one sentence>\"}"
                    .into(),
            );
        }
        _ => {
            let parcel = stage.parcel.as_ref().unwrap_or(&empty);
            let structure = match get(parcel, "structure") {
                Some(Value::Object(s)) => s,
                _ => &empty,
            };
            lines.push(format!("You own a {} on the parcel {}.", said(structure, "type"), said(parcel, "id")));
            let summary = interior_summary(interior);
            if summary.is_empty() {
                lines.push("There is nothing in it yet.".into());
            } else {
                lines.push("What is inside now:".into());
                for (area, kinds) in &summary {
                    lines.push(format!("  - {area}: {}", kinds.join(", ")));
                }
            }
            lines.push(format!("You may place one object. Kinds you can place here: {}.", stage.options.names().join(", ")));
            lines.push("An area is a room name you choose: lower-case letters, digits and _ only, at most 24 characters.".into());
            lines.push(
                "\nDecide, in character, guided by your goals. Reply with ONE JSON object only:\n{\"action\": \"furnish\", \"area\": \"<room name>\", \"kind\": \"<one of the kinds above>\", \"reason\": \"<one sentence>\"}\nor {\"action\": \"none\", \"reason\": \"<one sentence>\"}"
                    .into(),
            );
        }
    }
    lines.push(CLOSING.into());
    lines.join("\n")
}

/// The metadata each civic-land verb must carry (`_CIVIC_LAND_REQUIRED_KEYS`); the verbs with no
/// entry (`list_parcels`, `leave`) take none.
pub const CIVIC_LAND_REQUIRED: [(&str, &[&str]); 20] = [
    ("list_parcels", &[]),
    ("buy_parcel", &["parcel", "zone", "max_price"]),
    ("build", &["parcel", "type", "name", "visibility"]),
    ("visit", &["parcel"]),
    ("leave", &[]),
    ("set_entry_policy", &["parcel", "policy"]),
    ("extend_interior", &["area", "kind"]),
    ("view_interior", &["parcel"]),
    ("grant_role", &["parcel", "nous", "role"]),
    ("revoke_role", &["parcel", "nous"]),
    ("invite", &["nous", "parcel"]),
    ("bind_shop", &["parcel", "shop"]),
    ("name_place", &["parcel", "name"]),
    ("post_task", &["parcel", "task", "pay"]),
    ("claim_task", &["task"]),
    ("complete_task", &["task"]),
    ("learn_blueprint", &["blueprint_hash"]),
    ("build_from_blueprint", &["parcel", "blueprint_hash"]),
    ("co_build", &["parcel", "node_id"]),
    ("teach_here", &["parcel", "skill_hash"]),
];

/// `build_civic_land_action`'s check: the metadata of a civic-land action, or the reason it
/// cannot be one (a verb that is not a civic-land verb, or a required key missing or null).
pub fn civic_land_metadata(verb: &str, metadata: &Object) -> Result<Object, String> {
    let Some((_, required)) = CIVIC_LAND_REQUIRED.iter().find(|(v, _)| *v == verb) else {
        return Err(format!("{verb} is not a civic-land verb"));
    };
    let missing: Vec<&str> = required.iter().copied().filter(|k| !matches!(get(metadata, k), Some(v) if !matches!(v, Value::Null))).collect();
    if !missing.is_empty() {
        return Err(format!("{verb} action missing required metadata key(s): {}", missing.join(", ")));
    }
    Ok(metadata.clone())
}
