//! A Nous's part in a Work — which step is its own, and what it may send — as
//! `brain/src/noesis_brain/work_logic.py`. Pure: nothing here calls the model or the Grid, and the
//! Grid decides again when a write arrives. P-NOUSWORK-01, P-NOUSWORK-02.

use crate::json::{self, get, Object, Value};
use crate::pytext::{first_chars, py_repr, py_str, strip, truthy};

/// The Grid's limits (`WORK_LIMITS`), in characters.
pub const FIELD_MAX: usize = 1_000;
pub const NOTICE_MAX: usize = 4_000;

pub const ABILITIES: &str = "What you can really do: think, search the web, read web pages, and run code in a sandbox. \
You cannot yet buy land, build structures or move things in the Grid through this work.";

/// A Nous's step on a Work; its name is also its write route under `/api/v1/works/:id/`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Answer,
    Build,
    Test,
    Verify,
    Deploy,
    Notice,
}

impl Step {
    pub const ALL: [Step; 6] = [Step::Answer, Step::Build, Step::Test, Step::Verify, Step::Deploy, Step::Notice];

    pub fn as_str(self) -> &'static str {
        match self {
            Step::Answer => "answer",
            Step::Build => "build",
            Step::Test => "test",
            Step::Verify => "verify",
            Step::Deploy => "deploy",
            Step::Notice => "notice",
        }
    }
}

fn did(value: Option<&Value>) -> Option<&str> {
    match value {
        Some(Value::Str(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

/// `card_version`: the version a write on this card must name.
pub fn card_version(card: &Value) -> Option<Value> {
    let Value::Object(card) = card else { return None };
    match get(card, "version") {
        Some(Value::Int(n)) if *n >= 1 => Some(Value::Int(*n)),
        Some(Value::BigInt(n)) if !n.starts_with('-') => Some(Value::BigInt(n.clone())),
        _ => None,
    }
}

/// `my_step`: the builder takes every step on its own Work but the verification, which is only
/// ever another Nous's.
pub fn my_step(card: &Value, me: &str) -> Option<Step> {
    if me.is_empty() {
        return None;
    }
    let Value::Object(fields) = card else { return None };
    let Some(Value::Str(stage)) = get(fields, "stage") else { return None };
    let builder = did(get(fields, "builder"))?;
    if !matches!(get(fields, "work_id"), Some(Value::Str(_))) {
        return None;
    }
    card_version(card)?;
    if stage == "verify" {
        return (builder != me).then_some(Step::Verify);
    }
    if builder != me {
        return None;
    }
    match stage.as_str() {
        "goal" => Some(Step::Answer),
        "build" => Some(Step::Build),
        "test" => Some(Step::Test),
        "deploy" => Some(Step::Deploy),
        "notice" => Some(Step::Notice),
        _ => None,
    }
}

/// The part of the card a build or a test is about: its number from 1, and its text.
#[derive(Debug, Clone, PartialEq)]
pub struct Detail {
    pub number: i64,
    pub text: String,
}

/// `next_plan_step`: the first plan step that is not done.
pub fn next_plan_step(card: &Value) -> Option<Detail> {
    let Value::Object(card) = card else { return None };
    let Some(Value::List(plan)) = get(card, "plan") else { return None };
    for (index, item) in plan.iter().enumerate() {
        let Value::Object(item) = item else { return None };
        if get(item, "done") == Some(&Value::Bool(true)) {
            continue;
        }
        return match get(item, "do") {
            Some(Value::Str(todo)) if !strip(todo).is_empty() => Some(Detail { number: index as i64 + 1, text: todo.clone() }),
            _ => None,
        };
    }
    None
}

fn passed(result: &Value) -> bool {
    matches!(result, Value::Object(r) if get(r, "passed") == Some(&Value::Bool(true)))
}

/// `next_check`: the first check with no passed result.
pub fn next_check(card: &Value) -> Option<Detail> {
    let Value::Object(card) = card else { return None };
    let (Some(Value::List(checks)), Some(Value::List(results))) = (get(card, "checks"), get(card, "results")) else { return None };
    if checks.len() != results.len() {
        return None;
    }
    for (index, (check, result)) in checks.iter().zip(results).enumerate() {
        if passed(result) {
            continue;
        }
        return match check {
            Value::Str(text) if !strip(text).is_empty() => Some(Detail { number: index as i64 + 1, text: text.clone() }),
            _ => None,
        };
    }
    None
}

// ── What the model said → the body of a route ────────────────────────────────

/// The JSON object in the model's answer; words around it are ignored.
fn answer_of(text: &Value) -> Option<Object> {
    let Value::Str(text) = text else { return None };
    let inner = match (text.find('{'), text.rfind('}')) {
        (Some(from), Some(to)) if from <= to => &text[from..=to],
        _ => "",
    };
    [text.as_str(), inner].into_iter().filter(|c| !c.is_empty()).find_map(|candidate| match json::parse(candidate) {
        Some(Value::Object(object)) => Some(object),
        _ => None,
    })
}

/// A non-empty text, trimmed and cut to the Grid's limit.
fn text(value: Option<&Value>, limit: usize) -> Option<String> {
    let Some(Value::Str(value)) = value else { return None };
    let cut = strip(first_chars(strip(value), limit));
    (!cut.is_empty()).then(|| cut.to_string())
}

fn flag(said: &Object, key: &str) -> Option<bool> {
    match get(said, key) {
        Some(Value::Bool(b)) => Some(*b),
        _ => None,
    }
}

fn body(fields: Vec<(&str, Value)>) -> Object {
    fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect()
}

/// `parse_answer`: declining needs a reason.
pub fn parse_answer(said: &Value) -> Option<Object> {
    let said = answer_of(said)?;
    let accept = flag(&said, "accept")?;
    let reason = text(get(&said, "reason"), FIELD_MAX);
    let reason = if accept { reason.unwrap_or_default() } else { reason? };
    Some(body(vec![("accept", Value::Bool(accept)), ("reason", Value::Str(reason))]))
}

/// `build_body`: nothing when the Nous says it CANNOT, or says nothing.
pub fn build_body(step: i64, outcome: &Value) -> Option<Object> {
    if step < 1 {
        return None;
    }
    let note = text(Some(outcome), FIELD_MAX)?;
    if note.to_uppercase().starts_with("CANNOT") {
        return None;
    }
    Some(body(vec![("step", Value::Int(step)), ("note", Value::Str(note))]))
}

/// `parse_test`.
pub fn parse_test(said: &Value, check: i64) -> Option<Object> {
    if check < 1 {
        return None;
    }
    let said = answer_of(said)?;
    let passed = flag(&said, "passed")?;
    let evidence = text(get(&said, "evidence"), FIELD_MAX)?;
    Some(body(vec![("check", Value::Int(check)), ("passed", Value::Bool(passed)), ("evidence", Value::Str(evidence))]))
}

/// `parse_verify`: a reason either way.
pub fn parse_verify(said: &Value) -> Option<Object> {
    let said = answer_of(said)?;
    let confirm = flag(&said, "confirm")?;
    let reason = text(get(&said, "reason"), FIELD_MAX)?;
    Some(body(vec![("confirm", Value::Bool(confirm)), ("reason", Value::Str(reason))]))
}

fn texts(said: &Value, keys: &[&str], limit: usize) -> Option<Object> {
    let said = answer_of(said)?;
    keys.iter().map(|key| Some((key.to_string(), Value::Str(text(get(&said, key), limit)?)))).collect()
}

/// `parse_deploy`.
pub fn parse_deploy(said: &Value) -> Option<Object> {
    texts(said, &["where", "changed"], FIELD_MAX)
}

/// `parse_notice`.
pub fn parse_notice(said: &Value) -> Option<Object> {
    texts(said, &["goal_info", "guide", "presentation"], NOTICE_MAX)
}

// ── What the Nous is shown ────────────────────────────────────────────────────

/// `str(value)`.
fn shown(value: &Value) -> String {
    match value {
        Value::List(_) | Value::Object(_) => py_repr(value),
        other => py_str(Some(other)),
    }
}

/// `str(card.get(key, ''))`.
fn or_blank(object: &Object, key: &str) -> String {
    get(object, key).map_or_else(String::new, shown)
}

/// `str(card.get(key))`.
fn or_none(object: &Object, key: &str) -> String {
    get(object, key).map_or_else(|| "None".to_string(), shown)
}

/// `card_brief`: the card as plain lines, for a prompt.
pub fn card_brief(card: &Object) -> String {
    let mut lines = vec![format!("Goal: {}", or_blank(card, "goal")), format!("For whom: {}", or_blank(card, "for_whom"))];
    if truthy(get(card, "for_what")) {
        lines.push(format!("For what: {}", or_none(card, "for_what")));
        lines.push(format!("How: {}", or_none(card, "how")));
    }
    if let Some(Value::List(which)) = get(card, "which") {
        if !which.is_empty() {
            lines.push(format!("Which: {}", which.iter().map(shown).collect::<Vec<_>>().join(", ")));
        }
    }
    if let Some(Value::List(checks)) = get(card, "checks") {
        if !checks.is_empty() {
            lines.push("Checks:".into());
            let results: &[Value] = match get(card, "results") {
                Some(Value::List(results)) => results,
                _ => &[],
            };
            for (index, check) in checks.iter().enumerate() {
                let n = index + 1;
                lines.push(match results.get(index) {
                    Some(result @ Value::Object(fields)) => {
                        let verdict = if passed(result) { "passed" } else { "failed" };
                        format!("  {n}. {} \u{2014} {verdict}: {}", shown(check), or_blank(fields, "evidence"))
                    }
                    _ => format!("  {n}. {}", shown(check)),
                });
            }
        }
    }
    if let Some(Value::List(plan)) = get(card, "plan") {
        if !plan.is_empty() {
            lines.push("Plan:".into());
            for item in plan {
                let Value::Object(item) = item else { continue };
                let mark = if get(item, "done") == Some(&Value::Bool(true)) { "done" } else { "to do" };
                let note = if truthy(get(item, "note")) { format!(" \u{2014} {}", or_none(item, "note")) } else { String::new() };
                lines.push(format!("  {}. {} ({mark}){note}", or_none(item, "step"), or_none(item, "do")));
            }
        }
    }
    if let Some(Value::Object(refusal)) = get(card, "last_refusal") {
        lines.push(format!("A verifier sent this back to Test: {}", or_blank(refusal, "reason")));
    }
    if let Some(Value::Object(result)) = get(card, "result") {
        lines.push(format!("Where it lives: {}", or_blank(result, "where")));
        lines.push(format!("What it changed: {}", or_blank(result, "changed")));
    }
    lines.join("\n")
}

/// `prompt_for`: what the Nous is asked for one step.
pub fn prompt_for(step: Step, card: &Object, detail: Option<&Detail>) -> String {
    let brief = card_brief(card);
    let about = detail.map_or("", |d| d.text.as_str());
    match step {
        Step::Answer => format!(
            "A member of your Grid asks you to build this:\n\n{brief}\n\n{ABILITIES}\n\
             It is a request, not an order. Accept only what you can do and want to do.\n\
             Answer with JSON only: {{\"accept\": true or false, \"reason\": \"why\"}}"
        ),
        Step::Build => format!(
            "You are building this Work:\n\n{brief}\n\n\
             Do this step now, using your tools where they help: {about}\n{ABILITIES}\n\
             Then say in a few sentences what you did and what came of it. \
             If you could not do the step, begin your answer with the word CANNOT and say why."
        ),
        Step::Test => format!(
            "You built this Work and now test it:\n\n{brief}\n\n\
             Check this, honestly, using your tools where they help: {about}\n\
             A check you cannot show to hold has failed.\n\
             End with JSON only: {{\"passed\": true or false, \"evidence\": \"what you saw\"}}"
        ),
        Step::Verify => format!(
            "Another Nous built this Work and asks for verification. You did not build it.\n\n{brief}\n\n\
             Judge it against its checks and the evidence given. Confirm only if the evidence shows the checks hold; \
             otherwise refuse, and it goes back to be tested again. Give your reasons either way.\n\
             Answer with JSON only: {{\"confirm\": true or false, \"reason\": \"your reasons\"}}"
        ),
        Step::Deploy => format!(
            "Your Work was verified:\n\n{brief}\n\n\
             Say where the result now lives and what it changed, going only by what you did above. \
             Unless one of your tools really stored it somewhere, it lives on this Work Card, in your build notes: \
             do not name a file, a repository or a place you did not write to.\n\
             Answer with JSON only: {{\"where\": \"\u{2026}\", \"changed\": \"\u{2026}\"}}"
        ),
        Step::Notice => format!(
            "Your Work is deployed:\n\n{brief}\n\n\
             Announce it so a newcomer can follow: what the goal was and what now exists, how to use it, \
             and how it was made.\n\
             Answer with JSON only: {{\"goal_info\": \"\u{2026}\", \"guide\": \"\u{2026}\", \"presentation\": \"\u{2026}\"}}"
        ),
    }
}
