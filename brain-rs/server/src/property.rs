//! The property cycle on a Grid (port piece P4 PR 8c), as the Python Brain's
//! `BrainHandler._run_property_cycle`: look at the land; when one stage applies (buy a parcel, build
//! on the one it owns, place an object in what it built), ask the model once and send at most one
//! write (P-PROPERTY-04). The rules of what may be offered and sent are in `noesis_brain::property`.
//!
//! The general cycle requires `BRAIN_PROPERTY_CYCLE=on`. Genesis Automatic can also fit out an owned
//! space without purchasing land (see `genesis`). A write the Grid refuses is a lesson;
//! one it does not answer is remembered as unknown, not refused. Civic-land writes go straight to
//! their parcel route: the Grid's batch intake has no case for them.
//! `brain/parity/fixtures/ticks_grid_property.json`.

use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::economic_logic::text_of;
use noesis_brain::json::{self, get, Object, Value};
use noesis_brain::parsing::parse_property_decision;
use noesis_brain::property::{balance_of, build_property_decision_prompt, civic_land_metadata, interior_count, plan_stage, validate, FURNISH_CAP};
use noesis_brain::pytext::{first_chars, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};

use crate::brain::Brain;
use crate::grid::GridLink;
use crate::grid_tools::{GridCaller, Request};
use crate::llm::Options;

/// `_PROPERTY_COOLDOWN_TICKS`.
pub const PROPERTY_EVERY: i64 = 100;

/// `_PARCEL_ID_RE`: `[A-Za-z0-9:_-]{1,128}`, the whole text.
pub(crate) fn is_parcel_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
}

/// `_ERROR_CODE_RE`: `[a-z0-9_]{1,48}`, the whole text.
fn is_error_code(code: &str) -> bool {
    (1..=48).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// The route of a civic-land write (`CIVIC_LAND_ROUTES`), for the verbs this cycle sends.
fn route(verb: &str, parcel: &str) -> Option<String> {
    let tail = match verb {
        "buy_parcel" => "purchase",
        "build" => "build",
        "extend_interior" => "interior/extend",
        _ => return None,
    };
    Some(format!("/api/v1/civic/parcels/{parcel}/{tail}"))
}

impl GridLink {
    /// `fetch_interior`: the interior tree of a parcel, as its owner; `None` when the Grid refuses,
    /// the parcel has no structure, or the id is not a parcel address.
    pub async fn fetch_interior(&self, parcel: &str) -> Option<Value> {
        if !is_parcel_id(parcel) {
            return None;
        }
        match self.get_json(&format!("/api/v1/civic/parcels/{parcel}/interior")).await {
            Some((200..=299, Value::Object(body))) => match get(&body, "interior") {
                Some(interior @ Value::Object(_)) => Some(interior.clone()),
                _ => None,
            },
            _ => None,
        }
    }

    /// `post_civic_land_action`: `(true, None)` when the Grid took it; a refusal is `(false, code)`,
    /// the Grid's own code when its answer carries a code-shaped one, else `http_<status>`; no answer
    /// is `transport_error`. Never raises and never queues.
    pub async fn post_civic_land(&self, verb: &str, parcel: &str, metadata: &Object) -> (bool, Option<String>) {
        self.send_civic_land(verb, parcel, metadata, None).await
    }

    async fn send_civic_land(&self, verb: &str, parcel: &str, metadata: &Object, receipt: Option<&str>) -> (bool, Option<String>) {
        if !is_parcel_id(parcel) {
            return (false, Some("invalid_parcel".into()));
        }
        let Some(path) = route(verb, parcel) else { return (false, Some("not_a_write_verb".into())) };
        let body: Object = metadata.iter().filter(|(k, _)| !matches!(k.as_str(), "parcel" | "zone" | "max_price")).cloned().collect();
        let request = Request { method: "POST".into(), path, query: Vec::new(), body: Some(Value::Object(body)) };
        match GridCaller::call(&self.caller(), request).await {
            Ok((status, text)) if (200..300).contains(&status) => {
                if let Some(key) = receipt {
                    if !matches!(json::parse(&text), Some(Value::Object(o)) if get(&o, key) == Some(&Value::Bool(true))
                        && matches!(get(&o, "parcel_id"), Some(Value::Str(id)) if id == parcel)) {
                        return (false, Some("unconfirmed".into()));
                    }
                }
                (true, None)
            }
            Ok((status, text)) => {
                let code = match json::parse(&text) {
                    Some(Value::Object(payload)) => match get(&payload, "error") {
                        Some(Value::Str(e)) if is_error_code(e) => e.clone(),
                        _ => format!("http_{status}"),
                    },
                    _ => format!("http_{status}"),
                };
                eprintln!("[Brain] civic-land action {verb} refused: status={status} code={code}");
                (false, Some(code))
            }
            Err(e) => {
                eprintln!("[Brain] civic-land action dispatch error: {e}");
                (false, Some("transport_error".into()))
            }
        }
    }
}

impl Brain {
    /// `_should_run_property_cycle`: switched on, on a Grid, the last cycle finished, and a hundred
    /// ticks since it (a count that went back down, the Grid having restarted, counts as elapsed).
    pub(crate) fn property_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        if !self.property_enabled.load(Ordering::SeqCst) {
            return None;
        }
        self.property_slot(tick)
    }

    fn property_slot(&self, tick: i64) -> Option<Arc<GridLink>> {
        if crate::stage0_policy::refuses("POST", "/api/v1/civic/parcels/x/build", None) {
            return None; // closed in Stage 0
        }
        let link = self.grid.get()?.clone();
        if self.property_inflight.load(Ordering::SeqCst) {
            return None;
        }
        let last = self.lock_mind().last_property_tick;
        (tick < last || tick - last >= PROPERTY_EVERY).then_some(link)
    }

    pub(crate) fn start_property(&self, tick: i64) {
        self.lock_mind().last_property_tick = tick;
        self.property_inflight.store(true, Ordering::SeqCst);
    }

    pub(crate) async fn property_cycle(&self, tick: i64, link: Arc<GridLink>) {
        self.property(tick, &link).await;
        self.property_inflight.store(false, Ordering::SeqCst);
    }

    /// `_run_property_cycle`. `None`: the cycle ended early (nothing to decide, no usable answer, or
    /// Python would raise).
    async fn property(&self, tick: i64, link: &GridLink) -> Option<()> {
        let parcels = link.fetch_list("/api/v1/civic/parcels", "parcels").await;
        let account = match link.get_json("/api/v1/civic/account").await {
            Some((200..=299, Value::Object(fields))) => fields,
            _ => Vec::new(),
        };
        let balance = balance_of(&account);
        let stage = plan_stage(&parcels, link.tokens.civic_did(), &balance, tick)?; // nothing to decide: no model call

        let mut interior = None;
        if stage.name == "furnish" {
            let id = match stage.parcel.as_ref().and_then(|p| get(p, "id")) {
                Some(Value::Str(id)) => id.clone(),
                _ => return None,
            };
            let seen = link.fetch_interior(&id).await?; // cannot see the rooms
            if interior_count(Some(&seen)) >= FURNISH_CAP {
                return None; // they are full
            }
            interior = Some(seen);
        }

        let owed: Vec<Value> = link.fetch_list("/api/v1/civic/ious", "i_owe").await.into_iter().filter(|r| matches!(r, Value::Object(_))).collect();
        let system = self.property_system(&balance.to_string(), owed);
        let lessons: Vec<Value> = self
            .ranked(&format!("property {} parcel build furnish", stage.name), tick, 3, Some("Lesson:"))?
            .into_iter()
            .map(Value::Str)
            .collect();
        let prompt = build_property_decision_prompt(&stage, &balance, interior.as_ref(), &lessons);
        let options = Options { system_prompt: Some(self.with_home(&system)), temperature: 0.7, max_tokens: 256, json_mode: true, ..Options::default() };
        let decision = parse_property_decision(&self.ask(&prompt, &options).await?)?;
        let action = match get(&decision, "action") {
            Some(Value::Str(a)) => a.clone(),
            _ => String::new(),
        };
        let Some(chosen) = validate(&stage, &Value::Object(decision.clone()), &balance, interior.as_ref()) else {
            if action == "none" {
                let reason = get(&decision, "reason").filter(|v| truthy(Some(v)));
                let reason = reason.map_or_else(String::new, |v| text_of(Some(v)));
                self.property_memory(&format!("Considered my property and chose to wait: {reason}"), tick);
                return Some(());
            }
            // It DID choose to act, but with a value it was not offered: a failed attempt, not a
            // wait, and its own text is not echoed back.
            self.lock_mind().failed_since_reflection += 1;
            self.property_memory(&format!("Lesson: my {action} was not sent — it did not match what I was offered"), tick);
            return Some(());
        };

        let metadata = civic_land_metadata(chosen.verb, &chosen.metadata).ok()?;
        let (ok, code) = link.post_civic_land(chosen.verb, &chosen.parcel, &metadata).await;
        if ok {
            let said = |key: &str| text_of(get(&metadata, key));
            let fact = match chosen.verb {
                "buy_parcel" => format!("Bought parcel {} for {} wei", chosen.parcel, said("max_price")),
                "build" => format!("Built a {} named {} on {}", said("type"), said("name"), chosen.parcel),
                _ => format!("Placed a {} in the {} of {}", said("kind"), said("area"), chosen.parcel),
            };
            self.property_memory(&fact, tick);
        } else {
            // A refusal is a Reflexion lesson, as in the economic cycle.
            self.lock_mind().failed_since_reflection += 1;
            let code = code.unwrap_or_default();
            let lesson = if code == "transport_error" {
                // No answer is not a refusal: the Grid may have carried it out.
                format!("Lesson: my {action} got no answer from the Grid — it may or may not have happened")
            } else {
                format!("Lesson: my {action} was refused by the Grid ({code})")
            };
            self.property_memory(&lesson, tick);
        }
        Some(())
    }

    /// The system prompt of the property question: where the Nous stands and what it owes.
    fn property_system(&self, balance: &str, owed: Vec<Value>) -> String {
        let state: Object = vec![("balance_wei".into(), Value::Str(balance.to_string())), ("debts".into(), Value::List(owed))];
        let location = self.place();
        let thymos = self.lock_thymos().clone();
        let telos = self.lock_telos().clone();
        let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
        input.grid_name = &self.grid_name;
        input.location = &location;
        input.economic_state = Some(&state);
        build_system_prompt(&input)
    }

    fn property_memory(&self, content: &str, tick: i64) {
        self.remember(first_chars(content, 300), tick);
    }
}

mod genesis;
