//! The work cycle on a Grid (port piece P4 PR 6b), as the Python Brain's `WorkCycle` and
//! `BrainHandler._run_work_cycle`: read the Works this Nous builds and the ones waiting for a
//! verifier, take the step that is its own on each, and send it naming the version of the card that
//! was read (P-NOUSWORK-03). The model judges; for building and testing it works with its built-in
//! tools. A step that could not be taken is left alone for a while.
//!
//! One cycle at a time. Grid-only Build/Test uses evidence from the joined Grid and
//! records progress only after the Grid acknowledges the same versioned Work Card.
//! `brain/parity/fixtures/ticks_grid_work.json`.

mod setup;
mod verify;
pub(crate) mod progress;
pub mod deploy_receipt;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use noesis_brain::json::{self, get, Object, Value};
use noesis_brain::pytext::{first_chars, py_str, truthy};
use noesis_brain::system_prompt::{build_system_prompt, SystemPromptInput};
use noesis_brain::work_logic::{self as work, Step};
use sha2::{Digest, Sha256};

use crate::brain::Brain;
use crate::grid::{GridLink, HttpGrid};
use crate::grid_tools::{GridCaller, GridTools, Request, CATALOG_PATH};
use crate::hooks::BoxFuture;
use crate::llm::{Options, ToolSpec};
use crate::tool_loop::{run_public_tools_with, run_tools, run_tools_with, RunHooks, ToolSet};

/// `_WORK_COOLDOWN_TICKS`.
pub const WORK_EVERY: i64 = 5;
/// `WorkCycle(per_cycle=…, retry_after_ticks=…)`.
pub const WRITES_PER_CYCLE: usize = 2;
pub const RETRY_AFTER: i64 = 120;
/// `fetch_works(role, limit=20)`.
const READ_LIMIT: usize = 20;
/// `_work_act`'s `max_iterations`.
const ACT_TURNS: usize = 6;
const EVIDENCE_REFS_MAX: usize = ACT_TURNS;

#[derive(Clone, Copy)]
enum WorkMode {
    Legacy,
    ConfiguredAutomatic(u64),
}

impl WorkMode {
    fn active(self, brain: &Brain) -> bool {
        match self {
            Self::Legacy => crate::autonomy::legacy_dispatch_allowed(),
            Self::ConfiguredAutomatic(revision) => brain.autonomy.current(revision) && brain.foreground.try_write().is_ok(),
        }
    }
}

pub(crate) fn joined_caller(link: &GridLink) -> Option<HttpGrid> {
    link.restricted_caller()
}

fn evidence_route(tool: &Value) -> bool {
    let Value::Object(fields) = tool else { return false };
    let tag = |key| match get(fields, key) {
        Some(Value::Str(s)) => Some(s.as_str()),
        _ => None,
    };
    tag("kind") == Some("read") && tag("method") == Some("GET") && get(fields, "wire_action").is_none()
        && matches!(tag("path"), Some(
            "/api/v1/grid/clock" | "/api/v1/grid/regions" | "/api/v1/grid/regions/:id"
            | "/api/v1/zoning/zones" | "/api/v1/physics/environments" | "/api/v1/eais/records"
            | "/api/v1/library/entries" | "/api/v1/library/entries/:entryId"
        ))
}

/// This new background inference path only exposes public simulation evidence.
struct JoinedWorkReads(GridTools);

struct EvidenceCaller {
    restricted: bool,
    grid: Arc<HttpGrid>,
    references: Arc<Mutex<Vec<String>>>,
}

fn has_evidence_record(path: &str, value: &Value) -> bool {
    let Value::Object(fields) = value else { return false };
    if get(fields, "denied") == Some(&Value::Bool(true))
        || get(fields, "ok") == Some(&Value::Bool(false))
        || !matches!(get(fields, "error"), None | Some(Value::Null))
    {
        return false;
    }
    let collection = match path {
        "/api/v1/physics/environments" => "environments",
        "/api/v1/grid/regions" => "regions",
        "/api/v1/zoning/zones" => "zones",
        "/api/v1/eais/records" => "records",
        "/api/v1/library/entries" => "entries",
        "/api/v1/grid/clock" => return matches!(get(fields, "tick"), Some(Value::Int(tick)) if *tick >= 0),
        _ => {
            let (id, actual) = if let Some(id) = path.strip_prefix("/api/v1/grid/regions/") {
                (id, get(fields, "id"))
            } else if let Some(id) = path.strip_prefix("/api/v1/library/entries/") {
                let Some(Value::Object(entry)) = get(fields, "entry") else { return false };
                (id, get(entry, "entry_id"))
            } else {
                return false;
            };
            return !id.is_empty() && matches!(actual, Some(Value::Str(actual)) if crate::grid_tools::quote(actual) == id);
        }
    };
    if get(fields, "count") == Some(&Value::Int(0)) {
        return false;
    }
    matches!(get(fields, collection), Some(Value::List(records))
        if records.iter().any(|record| matches!(record, Value::Object(record) if !record.is_empty())))
}

// P-GOALWORKDRAFT-02: configured model reads cannot send arbitrary query or path strings.
fn parameterless_evidence_path(path: &str) -> bool {
    matches!(path, "/api/v1/grid/clock" | "/api/v1/grid/regions" | "/api/v1/zoning/zones"
        | "/api/v1/physics/environments" | "/api/v1/eais/records" | "/api/v1/library/entries")
}

fn configured_evidence_request(request: &Request) -> bool {
    request.method == "GET" && parameterless_evidence_path(&request.path)
        && request.query.is_empty() && request.body.is_none()
}

// P-GOALWORKDRAFT-01: configured free-form model output is a local draft, even
// when a genuine read reference was returned. Typed workflows have a separate provenance boundary.
fn publication_allowed(mode: WorkMode, typed: bool) -> bool {
    matches!(mode, WorkMode::Legacy) || typed
}

fn save_local_draft(db: &rusqlite::Connection, current: bool, title: &str, content: &str) -> rusqlite::Result<bool> {
    if !current || content.trim().is_empty() { return Ok(false); }
    let now = crate::brain::now_isoformat();
    Ok(db.execute("INSERT INTO wiki_pages(title,category,content,source,updated_at,created_at)
        VALUES (?1,'research',?2,'work-draft',?3,?3)
        ON CONFLICT(title) DO UPDATE SET content=excluded.content,version=version+1,updated_at=excluded.updated_at
        WHERE source='work-draft' AND content<>excluded.content",
        rusqlite::params![title, content, now])? == 1)
}

fn retain_work_draft(brain: &Brain, revision: u64, id: &str, version: i64, stage: &str, content: &str) -> bool {
    if !is_work_id(id) || !(1..9_007_199_254_740_991).contains(&version) { return false; }
    let title = format!("Private Work draft · {id} · v{version} · {stage}");
    brain.with_memory(|db| save_local_draft(db, WorkMode::ConfiguredAutomatic(revision).active(brain), &title, content)).unwrap_or(false)
}

impl GridCaller for EvidenceCaller {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        if self.restricted && !configured_evidence_request(&request) {
            return Box::pin(async { Err("Configured Work requires a parameterless public read.".into()) });
        }
        let path = request.path.split(['?', '#']).next().unwrap_or_default().to_owned();
        let references = self.references.clone();
        let response = self.grid.call(request);
        Box::pin(async move {
            let (status, text) = response.await?;
            if !(200..300).contains(&status) {
                return Ok((status, text));
            }
            if !json::parse(&text).is_some_and(|value| has_evidence_record(&path, &value)) {
                return Err("The joined Grid did not return an evidence record for this read.".into());
            }
            // P-JOINWORK-03: record what was really read, independent of the model's claims.
            let digest = format!("{:x}", Sha256::digest(text.as_bytes()));
            let reference = format!("{path} (SHA-256 prefix {})", &digest[..16]);
            let mut refs = references.lock().unwrap_or_else(|e| e.into_inner());
            if refs.len() < EVIDENCE_REFS_MAX && !refs.contains(&reference) {
                refs.push(reference);
            }
            Ok((status, text))
        })
    }
}

fn append_references(mut body: Object, field: &str, references: Vec<String>) -> Option<Object> {
    if references.is_empty() {
        return Some(body);
    }
    let heading = "\nJoined Grid references:";
    let mut appendix = heading.to_owned();
    for reference in references {
        // Grid measures bounds in UTF-16. Leave space for at least one draft character.
        if appendix.encode_utf16().count() + reference.encode_utf16().count() + 3 <= work::FIELD_MAX {
            appendix.push('\n');
            appendix.push_str(&reference);
        }
    }
    if appendix == heading { return None; }
    let budget = work::FIELD_MAX - appendix.encode_utf16().count();
    let (_, Value::Str(draft)) = body.iter_mut().find(|(key, _)| key == field)? else { return None };
    let mut trimmed: String = draft.chars().scan(budget, |room, char| {
        *room = room.checked_sub(char.len_utf16())?;
        Some(char)
    }).collect();
    trimmed.push_str(&appendix);
    *draft = trimmed;
    Some(body)
}

impl ToolSet for JoinedWorkReads {
    fn specs(&self) -> Vec<ToolSpec> {
        self.0.specs()
    }

    fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
        self.0.execute(name, input)
    }

    fn skill(&self) -> bool { false }
}

/// The Works left alone, and which count of the Grid's clock they belong to.
#[derive(Debug, Default)]
pub struct Waits {
    pub(crate) follow_up: bool,
    pub(crate) epoch: u64,
    until: HashMap<String, i64>,
}

impl Waits {
    /// The Grid's clock started again: every wait was counted on the old one. A cycle still running
    /// holds the old epoch, so it writes no wait of the old count either.
    pub fn forget(&mut self) {
        self.epoch += 1;
        self.until.clear();
        self.follow_up = false;
    }

    /// The waits in order of Work id (for tests).
    pub fn list(&self) -> Vec<(String, i64)> {
        let mut out: Vec<_> = self.until.iter().map(|(k, v)| (k.clone(), *v)).collect();
        out.sort();
        out
    }
}

/// `_WORK_ID_RE.fullmatch`.
fn is_work_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == b'-' } else { c.is_ascii_hexdigit() })
}

impl GridLink {
    /// `post_work_step`: the new card when the Grid applied the step, else nothing.
    pub async fn post_work_step(&self, work_id: &str, step: Step, body: Object) -> bool {
        post_step(&self.caller(), work_id, step, body, false).await
    }
}

fn next_version(body: &Object) -> Option<i64> {
    match get(body, "version") {
        Some(Value::Int(version)) if *version > 0 => version.checked_add(1),
        _ => None,
    }
}

fn acknowledges(text: &str, work_id: &str, expected: Option<i64>) -> bool {
    let Some(Value::Object(answer)) = json::parse(text) else { return false };
    let Some(Value::Object(card)) = get(&answer, "work") else { return false };
    expected.is_none_or(|version| {
        matches!(get(card, "work_id"), Some(Value::Str(id)) if id == work_id)
            && get(card, "version") == Some(&Value::Int(version))
    })
}

async fn post_step(caller: &dyn GridCaller, work_id: &str, step: Step, body: Object, strict: bool) -> bool {
    post_route(caller, work_id, step.as_str(), body, strict).await
}

async fn post_route(caller: &dyn GridCaller, work_id: &str, route: &str, body: Object, strict: bool) -> bool {
    if !is_work_id(work_id) {
        return false;
    }
    let expected = if strict {
        let Some(version) = next_version(&body) else { return false };
        Some(version)
    } else {
        None
    };
    let path = format!("/api/v1/works/{work_id}/{route}");
    let request = Request { method: "POST".into(), path, query: Vec::new(), body: Some(Value::Object(body)) };
    match caller.call(request).await {
        Ok((status, text)) if (200..300).contains(&status) => acknowledges(&text, work_id, expected),
        Ok((status, _)) => {
            eprintln!("[Brain] work step {route} refused: status={status}");
            false
        }
        Err(e) => {
            eprintln!("[Brain] work step {route} error: {e}");
            false
        }
    }
}

/// Only a trusted Work projection may use this path. The card version is checked
/// by the Grid, and the current workflow is checked again immediately before sending.
pub(crate) async fn post_independent_work(
    caller: &dyn GridCaller, work_id: &str, route: &str, body: Object,
    current: impl FnOnce() -> bool,
) -> bool {
    if !is_work_id(work_id) { return false; }
    let Some(expected) = next_version(&body) else { return false };
    let operation = match route {
        "plan/approve" => "work_plan_approve".to_owned(),
        _ => format!("work_{route}"),
    };
    let request = Request {
        method: "POST".into(), path: format!("/api/v1/works/{work_id}/{route}"),
        query: Vec::new(), body: Some(Value::Object(body)),
    };
    let Some(permit) = crate::stage0_dispatch::IndependentPermit::issue(
        crate::stage0_dispatch::Workflow::Work, &operation, Some(work_id), request.clone(),
    ) else { return false; };
    matches!(permit.send(caller, request, current).await,
        Ok((200..=299, text)) if acknowledges(&text, work_id, Some(expected)))
}

/// `WorkCycle._memory_of`.
fn memory_of(step: Step, card: &Object, body: &Object) -> String {
    let goal = get(card, "goal").map_or_else(String::new, |v| py_str(Some(v)));
    let goal = first_chars(&goal, 200);
    let said = |key: &str, blank: &str| get(body, key).map_or_else(|| blank.to_string(), |v| py_str(Some(v)));
    let yes = |key: &str| truthy(get(body, key));
    let text = match step {
        Step::Answer => {
            let verb = if yes("accept") { "accepted" } else { "declined" };
            format!("I {verb} the request to build: {goal}. {}", said("reason", ""))
        }
        Step::Build => format!("Working on \"{goal}\", I did step {}: {}", said("step", "None"), said("note", "")),
        Step::Test => {
            let verdict = if yes("passed") { "passed" } else { "failed" };
            format!("Testing \"{goal}\", check {} {verdict}: {}", said("check", "None"), said("evidence", ""))
        }
        Step::Verify => {
            let verb = if yes("confirm") { "confirmed" } else { "refused" };
            format!("I {verb} another Nous's work \"{goal}\": {}", said("reason", ""))
        }
        Step::Deploy => format!("I deployed \"{goal}\" at {}", said("where", "")),
        Step::Notice => format!("I announced my finished work: {goal}"),
    };
    first_chars(&text, 1_000).to_string()
}

impl Brain {
    /// `_should_run_work_cycle`: on a Grid, five ticks since the last, and the last one finished.
    /// The marker is taken only when the mind is awake ([`Brain::start_work`]).
    pub(crate) fn work_due(&self, tick: i64) -> Option<Arc<GridLink>> {
        let link = self.grid.get()?.clone();
        let due = !self.work_inflight.load(Ordering::SeqCst) && tick - self.lock_mind().last_work_tick >= WORK_EVERY;
        due.then_some(link)
    }

    pub(crate) fn start_work(&self, tick: i64) {
        self.lock_mind().last_work_tick = tick;
        self.work_inflight.store(true, Ordering::SeqCst);
    }

    /// `_run_work_cycle`.
    pub(crate) async fn work_cycle(&self, tick: i64, link: Arc<GridLink>) {
        self.work(tick, &link, WorkMode::Legacy).await;
        self.work_inflight.store(false, Ordering::SeqCst);
    }

    /// Report actual Work attempts so an empty poll leaves time for a local goal.
    pub(crate) async fn configured_joined_work(&self, tick: i64, link: &GridLink, revision: u64) -> bool {
        self.configured_work_protocol(tick, link, revision).await
    }

    #[cfg(test)]
    async fn configured_joined_work_preflight(&self,tick:i64,link:&GridLink,revision:u64)->bool { self.work(tick,link,WorkMode::ConfiguredAutomatic(revision)).await }

    /// `WorkCycle.run`.
    async fn work(&self, tick: i64, link: &GridLink, mode: WorkMode) -> bool {
        if !self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link)) || !mode.active(self) {
            return false;
        }
        let me = link.tokens.civic_did().to_string();
        let epoch = self.lock_mind().work_waits.epoch;
        let use_grid_evidence = matches!(mode, WorkMode::ConfiguredAutomatic(_)) || self.tools.get().is_none();
        let caller = if use_grid_evidence {
            let Some(caller) = joined_caller(link) else { return false };
            Some(Arc::new(caller))
        } else {
            None
        };
        let cards = work_cards(link, caller.as_deref(), matches!(mode, WorkMode::ConfiguredAutomatic(_))).await;
        let mut applied = 0;
        let mut attempted = false;
        for card in &cards {
            if applied >= WRITES_PER_CYCLE || !mode.active(self) {
                break;
            }
            let Value::Object(fields) = card else { continue };
            let Some(Value::Str(work_id)) = get(fields, "work_id") else { continue };
            if self.lock_mind().work_waits.until.get(work_id).is_some_and(|until| *until > tick) {
                continue;
            }
            if let WorkMode::ConfiguredAutomatic(revision) = mode {
                if matches!(get(fields, "goal"), Some(Value::Str(goal)) if crate::autonomy_peer::is_clock_work_goal(goal)) {
                    continue;
                }
                if progress::prepare(self,link,card,tick,revision).await {return true}
                if let Some(confirmed) = setup::prepare(self, link, card, tick, revision).await {
                    let mut mind = self.lock_mind();
                    if mind.work_waits.epoch == epoch {
                        mind.work_waits.follow_up = true;
                        if confirmed {
                            mind.work_waits.until.remove(work_id);
                        } else {
                            mind.work_waits.until.insert(work_id.clone(), tick.saturating_add(20));
                        }
                    }
                    return true;
                }
            }
            let Some(step) = work::my_step(card, &me) else { continue };
            if let (WorkMode::ConfiguredAutomatic(revision), Step::Verify) = (mode,step) {
                if verify::review(self,link,card,tick,revision).await.is_some() {return true}
                continue;
            }
            if let (WorkMode::ConfiguredAutomatic(revision), Step::Deploy) = (mode, step) {
                // The dedicated receipt rereads this exact card version and verifies the
                // assigned builder, recorded evidence and current owner authorization.
                let Some(Value::Int(version)) = work::card_version(card) else { continue };
                let outcome = deploy_receipt::record_card_receipt(self, link, work_id, version, revision).await;
                use deploy_receipt::ReceiptOutcome;
                let dispatched = outcome != ReceiptOutcome::Refused;
                if dispatched {
                    // Unacknowledged writes may have committed on the Grid, so count
                    // them toward this cycle's write budget as well.
                    applied += 1;
                    attempted = true;
                }
                let mut mind = self.lock_mind();
                if mind.work_waits.epoch == epoch {
                    if outcome == ReceiptOutcome::Recorded {
                        mind.work_waits.until.remove(work_id);
                        mind.work_waits.follow_up = true;
                    } else {
                        // The next attempt must read a new list and signed card detail;
                        // never retry a possibly committed write from this snapshot.
                        mind.work_waits.until.insert(work_id.clone(), tick.saturating_add(RETRY_AFTER));
                    }
                }
                drop(mind);
                if outcome == ReceiptOutcome::Recorded {
                    self.remember(&format!("Grid confirmed Work Card receipt {work_id} at version {}.", version + 1), tick);
                }
                continue;
            }
            let grid_work = matches!(step, Step::Build | Step::Test);
            if matches!(mode, WorkMode::ConfiguredAutomatic(_)) && !grid_work {
                continue;
            }
            let step_caller = caller.as_ref().filter(|_| grid_work);
            let specialized = match mode {
                WorkMode::ConfiguredAutomatic(revision) => progress::execute(self,link,card,step,revision).await,
                WorkMode::Legacy => None,
            };
            let real_work = specialized.is_some();
            let body = match specialized {
                Some(result) => result,
                None => self.body_for(step, card, fields, step_caller.cloned(), tick, mode).await,
            };
            attempted |= !real_work || body.is_some();
            if !mode.active(self) { return true };
            let mut done = false;
            if let (WorkMode::ConfiguredAutomatic(revision), false, Some(body), Some(Value::Int(version))) =
                (mode, publication_allowed(mode, real_work), &body, work::card_version(card)) {
                let content = json::dumps_python(&Value::Object(body.clone()));
                retain_work_draft(self, revision, work_id, version, step.as_str(), &content);
            }
            if let (true, Some(body), Some(version)) = (publication_allowed(mode, real_work), &body, work::card_version(card)) {
                let mut sent = vec![("version".to_string(), version)];
                sent.extend(body.iter().cloned());
                done = match (mode, step_caller) {
                    (WorkMode::ConfiguredAutomatic(_), Some(caller)) => post_independent_work(
                        caller.as_ref(), work_id, step.as_str(), sent, || {
                            mode.active(self) && self.grid.get().is_some_and(|joined| std::ptr::eq(joined.as_ref(), link))
                        },
                    ).await,
                    (_, Some(caller)) => post_step(caller.as_ref(), work_id, step, sent, true).await,
                    (_, None) => link.post_work_step(work_id, step, sent).await,
                };
            }
            let mut mind = self.lock_mind();
            let same_count = mind.work_waits.epoch == epoch;
            if !done {
                if same_count {
                    mind.work_waits.until.insert(work_id.clone(), tick.saturating_add(if real_work { 6 } else { RETRY_AFTER }));
                }
                continue;
            }
            applied += 1;
            mind.work_waits.until.remove(work_id);
            if matches!(mode, WorkMode::ConfiguredAutomatic(_)) && same_count { mind.work_waits.follow_up = true; }
            drop(mind);
            if let Some(body) = &body {
                self.remember(&memory_of(step, fields, body), tick);
            }
        }
        attempted
    }

    /// `WorkCycle._body_for`: let the mind take the step. Nothing when it did not, could not, or
    /// made no sense.
    async fn body_for(&self, step: Step, card: &Value, fields: &Object, caller: Option<Arc<HttpGrid>>, tick: i64, mode: WorkMode) -> Option<Object> {
        match step {
            Step::Build => {
                let todo = work::next_plan_step(card)?;
                let (said, refs) = self.work_act(&work::prompt_for(step, fields, Some(&todo)), caller, tick, mode).await?;
                append_references(work::build_body(todo.number, &said)?, "note", refs)
            }
            Step::Test => {
                let check = work::next_check(card)?;
                let (said, refs) = self.work_act(&work::prompt_for(step, fields, Some(&check)), caller, tick, mode).await?;
                append_references(work::parse_test(&said, check.number)?, "evidence", refs)
            }
            _ => {
                let said = self.work_think(&work::prompt_for(step, fields, None)).await?;
                match step {
                    Step::Answer => work::parse_answer(&said),
                    Step::Verify => work::parse_verify(&said),
                    Step::Deploy => work::parse_deploy(&said),
                    _ => work::parse_notice(&said),
                }
            }
        }
    }

    /// `_work_system_prompt`.
    pub(crate) fn work_system(&self) -> String {
        let location = self.place();
        let intent = self.lock_mind().intent.clone();
        let telos = self.lock_telos().clone();
        let thymos = self.lock_thymos().clone();
        let mut input = SystemPromptInput::new(&self.nous.psyche, &thymos, &telos);
        input.grid_name = &self.grid_name;
        input.location = &location;
        input.intent = &intent;
        build_system_prompt(&input)
    }

    /// `_work_think`.
    async fn work_think(&self, prompt: &str) -> Option<Value> {
        let options = Options { system_prompt: Some(self.with_home(&self.work_system())), temperature: 0.4, max_tokens: 900, json_mode: true, ..Options::default() };
        Some(self.automatic_router().generate(prompt, &options).await.ok()?.text)
    }

    async fn work_act(&self, prompt: &str, caller: Option<Arc<HttpGrid>>, tick: i64, mode: WorkMode) -> Option<(Value, Vec<String>)> {
        if let Some(caller) = caller {
            return self.joined_work_evidence(prompt, caller, tick, mode).await;
        }
        let tools: Arc<dyn ToolSet> = self.tools.get()?.clone();
        let tick = self.lock_mind().last_tick_seen.unwrap_or(0).max(0);
        let result = run_tools(self, self.automatic_router(), tools.as_ref(), &self.work_system(), prompt, ACT_TURNS, tick).await.ok()?;
        Some((if truthy(Some(&result.final_text)) { result.final_text } else { Value::Str(String::new()) }, Vec::new()))
    }

    async fn joined_work_evidence(&self, prompt: &str, caller: Arc<HttpGrid>, tick: i64, mode: WorkMode) -> Option<(Value, Vec<String>)> {
        let request = Request { method: "GET".into(), path: CATALOG_PATH.into(), query: Vec::new(), body: None };
        let (200, response) = caller.call(request).await.ok()? else { return None };
        let Value::Object(mut catalog) = json::parse(&response)? else { return None };
        let (_, Value::List(entries)) = catalog.iter_mut().find(|(key, _)| key == "tools")? else { return None };
        let restricted = matches!(mode, WorkMode::ConfiguredAutomatic(_));
        entries.retain(|entry| evidence_route(entry) && (!restricted || matches!(entry,
            Value::Object(fields) if matches!(get(fields, "path"), Some(Value::Str(path)) if parameterless_evidence_path(path)))));
        if entries.is_empty() || !mode.active(self) { return None };
        let references = Arc::new(Mutex::new(Vec::new()));
        let evidence = Arc::new(EvidenceCaller { restricted, grid: caller, references: references.clone() });
        let reads = JoinedWorkReads(GridTools::from_catalog(&Value::Object(catalog), evidence, Arc::new(move || tick)));
        let guide = "Use only public evidence from the joined Grid for this step. The runner appends references for actual Grid reads. You cannot make changes through these tools. If the requested step requires changes or cannot be completed from that evidence, answer CANNOT and state what is missing. Never report an action or result that did not happen on this Grid.";
        let stop = || !mode.active(self);
        let hooks = RunHooks { should_stop: Some(&stop), ..RunHooks::default() };
        let prompt = prompt.replace(work::ABILITIES, "");
        let result = if matches!(mode, WorkMode::ConfiguredAutomatic(_)) {
            run_public_tools_with(self, self.automatic_router(), &reads, guide, &prompt, ACT_TURNS, tick, &hooks).await
        } else {
            let system = format!("{}\n{}", self.work_system(), guide);
            run_tools_with(self, self.automatic_router(), &reads, &system, &prompt, ACT_TURNS, tick, &hooks).await
        }.ok()?;
        let refs = std::mem::take(&mut *references.lock().unwrap_or_else(|e| e.into_inner()));
        (!result.stopped && !result.truncated && !refs.is_empty()).then_some((result.final_text, refs))
    }
}

/// `WorkCycle._cards`: the Works this Nous builds, then the ones waiting for a verifier; each once.
async fn work_cards(link: &GridLink, caller: Option<&HttpGrid>, automatic: bool) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut cards = Vec::new();
    for role in ["builder", "verify"] {
        let limit = if automatic { 200 } else { READ_LIMIT };
        let path = format!("/api/v1/works?role={role}&limit={limit}");
        let rows = if let Some(caller) = caller {
            let request = Request { method: "GET".into(), path, query: Vec::new(), body: None };
            let Ok((200..=299, response)) = caller.call(request).await else { continue };
            let Some(Value::Object(body)) = json::parse(&response) else { continue };
            let Some(Value::List(rows)) = get(&body, "works") else { continue };
            rows.clone()
        } else {
            link.fetch_list(&path, "works").await
        };
        for row in rows {
            let id = match &row {
                Value::Object(fields) => match get(fields, "work_id") {
                    Some(Value::Str(id)) => id.clone(),
                    _ => continue,
                },
                _ => continue,
            };
            if seen.insert(id) {
                cards.push(row);
            }
        }
    }
    if automatic {
        // Give approved executable work a turn ahead of new invitations and proposals.
        cards.sort_by_key(|card| match card {
            Value::Object(fields) if matches!(get(fields,"stage"),Some(Value::Str(stage)) if stage=="build" || stage=="test") => 0,
            _ => 1,
        });
    }
    cards
}

#[cfg(test)]
mod reference_tests {
    use super::*;

    #[test]
    fn joined_work_reference_fits_the_grid_utf16_bound() {
        let reference = "/api/v1/library/entries/another (SHA-256 prefix bca0f0e0dfaa1111)";
        let long_draft = vec![("note".into(), Value::Str("🌱".repeat(work::FIELD_MAX)))];
        let delivered = append_references(long_draft, "note", vec![reference.into()]).unwrap();
        let Some(Value::Str(note)) = get(&delivered, "note") else { panic!("Build note") };
        assert!(note.starts_with('🌱'));
        assert!(note.ends_with(reference));
        assert!(note.encode_utf16().count() <= work::FIELD_MAX);
    }
}

#[cfg(test)]
mod draft_boundary_properties {
    use super::*;
    use proptest::prelude::*;

    fn config() -> ProptestConfig {
        let seed = std::env::var("PBT_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(921731);
        let cases = std::env::var("PBT_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(10_000);
        eprintln!("[P-GOALWORKDRAFT-01/02] PBT_SEED={seed} PBT_CASES={cases}");
        ProptestConfig { cases, rng_seed: proptest::test_runner::RngSeed::Fixed(seed), ..ProptestConfig::default() }
    }

    // P-GOALWORKDRAFT-01: model drafts remain local across arbitrary origin/mode transitions.
    proptest! {
        #![proptest_config(config())]
        #[test]
        fn configured_drafts_never_gain_publication(events in prop::collection::vec((any::<bool>(), any::<bool>()), 1..32)) {
            for (configured, typed) in events {
                let mode = if configured { WorkMode::ConfiguredAutomatic(1) } else { WorkMode::Legacy };
                prop_assert_eq!(publication_allowed(mode, typed), !configured || typed);
            }
        }

        // P-GOALWORKDRAFT-02: arbitrary model query, body, path suffix or method cannot reach the Grid.
        #[test]
        fn configured_reads_are_exact_parameterless_paths(
            i in 0usize..6, marker in "[a-zA-Z0-9_%/?#-]{1,32}",
            suffix in any::<bool>(), query in any::<bool>(), body in any::<bool>(), write in any::<bool>()
        ) {
            let path = ["/api/v1/grid/clock", "/api/v1/grid/regions", "/api/v1/zoning/zones",
                "/api/v1/physics/environments", "/api/v1/eais/records", "/api/v1/library/entries"][i];
            let request = Request {
                method: if write { "POST" } else { "GET" }.into(),
                path: if suffix { format!("{path}/{marker}") } else { path.into() },
                query: if query { vec![("search".into(), marker.clone())] } else { Vec::new() },
                body: body.then_some(Value::Str(marker)),
            };
            prop_assert_eq!(configured_evidence_request(&request), !suffix && !query && !body && !write);
        }
    }

    #[test]
    fn draft_store_does_not_override_owner_or_stale_revision() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE wiki_pages(title TEXT UNIQUE, category TEXT, content TEXT, source TEXT, updated_at TEXT, created_at TEXT, version INTEGER DEFAULT 1);").unwrap();
        assert!(!save_local_draft(&db, false, "draft", "secret").unwrap());
        assert!(save_local_draft(&db, true, "draft", "secret").unwrap());
        assert!(!save_local_draft(&db, true, "draft", "secret").unwrap());
        db.execute("UPDATE wiki_pages SET source='owner' WHERE title='draft'", []).unwrap();
        assert!(!save_local_draft(&db, true, "draft", "overwrite").unwrap());
        assert_eq!(db.query_row("SELECT content FROM wiki_pages", [], |row| row.get::<_,String>(0)).unwrap(), "secret");
    }
}
