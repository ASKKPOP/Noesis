//! Topics come from the owner or a fixed public reading list. Search results are input data, never
//! instructions. Every displayed finding links to a stored source excerpt.
use std::collections::{BTreeSet, HashSet};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use noesis_brain::json::{self, Value};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::task::JoinHandle;
use url::Url;

mod followup;
mod standard;
use super::{Inflight, PublicEvidence};
use crate::brain::Brain;
use crate::tool_loop::ToolSet;

const PREFIX: &str = "Research public:";
const TOPIC_LIMIT: usize = 240;
const CANDIDATE_LIMIT: usize = 5;
const SOURCE_LIMIT: usize = 4;
const EXCERPT_WORDS: usize = 18;
const EXCERPT_CHARS: usize = 160;
const STEP_INTERVAL: i64 = 5;
const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS autonomous_public_research (
        job_id TEXT PRIMARY KEY, did TEXT NOT NULL, record TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS genesis_reading_schedule (
        did TEXT PRIMARY KEY, turn INTEGER NOT NULL, next_due INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS genesis_followup_cadence (
        did TEXT PRIMARY KEY, turn INTEGER NOT NULL, next_due INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS genesis_screening_schedule (
        did TEXT PRIMARY KEY, waiting INTEGER NOT NULL, next_due INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS genesis_screened_sources (job_id TEXT PRIMARY KEY);
    CREATE INDEX IF NOT EXISTS autonomous_public_research_owner
        ON autonomous_public_research (did);
";

pub(crate) fn is_public_research_goal(goal: &str) -> bool {
    goal.starts_with(PREFIX)
}

fn topic(goal: &str) -> Option<&str> {
    let raw = goal.strip_prefix(PREFIX)?.trim();
    if raw.is_empty()
        || raw.chars().count() > TOPIC_LIMIT
        || raw.contains("://")
        || raw.contains('@')
        || raw.chars().any(char::is_control)
    {
        return None;
    }
    Some(raw)
}

fn selected_host(raw: &str) -> Option<String> {
    if raw.len() > 2048 || raw.contains(['@', '?', '#']) || raw.chars().any(char::is_whitespace) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port_or_known_default() != Some(443)
    {
        return None;
    }
    let url::Host::Domain(host) = url.host()? else {
        return None;
    };
    if !host.contains('.') {
        return None;
    }
    Some(host.strip_prefix("www.").unwrap_or(host).to_owned())
}

#[derive(Clone, Copy, PartialEq)]
enum Origin {
    Genesis,
    Profile,
    PublicTopic,
    Order,
}

pub(super) struct Declaration {
    goal: String,
    origin: Origin,
    id: String,
    goal_binding: Option<(String, u64)>,
}

impl Declaration {
    fn new(goal: String, origin: Origin, revision: u64) -> Self {
        let scope = match origin {
            Origin::Genesis => "genesis-resource".to_string(),
            Origin::Profile => "profile".to_string(),
            Origin::PublicTopic => format!("public:{revision}"),
            Origin::Order => format!("order:{revision}"),
        };
        let id = format!("{:x}", Sha256::digest(format!("{scope}\0{goal}")));
        Self { goal, origin, id, goal_binding: None }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Job {
    topic: String,
    candidates: Option<Vec<String>>,
    next: usize,
    sources: Vec<PublicEvidence>,
    findings: Option<Vec<Finding>>,
    blocked: Option<String>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Finding {
    quote: String,
    url: String,
    body_sha256: String,
    fetched_at: String,
    start: usize,
    end: usize,
}

/// Scan only the already bounded extracted text. A finding never paraphrases
/// a page or guesses that lexical similarity establishes agreement.
fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|ch: char| !ch.is_alphanumeric())
        .filter(|word| word.chars().count() >= 2)
        .map(str::to_lowercase)
}

fn findings(topic: &str, sources: &[PublicEvidence]) -> Vec<Finding> {
    let terms: BTreeSet<_> = words(topic).collect();
    let mut out = Vec::new();
    let mut hashes = HashSet::new();
    let mut quotes = HashSet::new();
    for source in sources.iter().take(SOURCE_LIMIT) {
        if !hashes.insert(&source.body_sha256) {
            continue;
        }
        let mut best = None;
        let mut offset = 0usize;
        for line in source.excerpt.split_inclusive(['.', '!', '?', '\n']) {
            let trimmed = line.trim();
            let lead = line[..line.len() - line.trim_start().len()].chars().count();
            let cap = trimmed
                .char_indices()
                .nth(EXCERPT_CHARS)
                .map_or(trimmed.len(), |(i, _)| i);
            let bounded = &trimmed[..cap];
            let mut remaining = bounded;
            for word in bounded.split_whitespace().take(EXCERPT_WORDS) {
                let Some((_, after)) = remaining.split_once(word) else {
                    break;
                };
                remaining = after;
            }
            let keep = bounded[..bounded.len() - remaining.len()].trim_end();
            let matched = words(keep)
                .filter(|word| terms.contains(word))
                .collect::<HashSet<_>>()
                .len();
            if matched > 0 && best.as_ref().is_none_or(|(score, _, _)| matched > *score) {
                best = Some((matched, keep, offset + lead));
            }
            offset += line.chars().count();
        }
        let Some((_, quote, start)) = best else {
            continue;
        };
        if !quotes.insert(quote.to_lowercase()) {
            continue;
        }
        out.push(Finding {
            quote: quote.to_owned(),
            url: source.requested_url.clone(),
            body_sha256: source.body_sha256.clone(),
            fetched_at: source.fetched_at.clone(),
            start,
            end: start + quote.chars().count(),
        });
    }
    out
}

#[derive(Serialize)]
struct Comparison {
    host_count: usize,
    shared_terms: Vec<String>,
    source_specific_terms: Vec<String>,
    summary: &'static str,
}

/// Only excerpts from distinct hosts contribute to the comparison.
/// The summary describes text coverage, while corroboration stays open.
fn compare(topic: &str, findings: &[Finding]) -> Option<Comparison> {
    let topic_terms: BTreeSet<_> = words(topic).collect();
    let mut hosts = HashSet::new();
    let mut common: Option<BTreeSet<String>> = None;
    let mut all = BTreeSet::new();
    for finding in findings {
        let Some(host) = selected_host(&finding.url) else {
            continue;
        };
        if !hosts.insert(host) {
            continue;
        }
        let terms: BTreeSet<_> = words(&finding.quote)
            .filter(|word| topic_terms.contains(word))
            .collect();
        all.extend(terms.iter().cloned());
        common = Some(match common {
            Some(existing) => existing.intersection(&terms).cloned().collect(),
            None => terms,
        });
    }
    if hosts.len() < 2 {
        return None;
    }
    let common = common.unwrap_or_default();
    let source_specific_terms = all.difference(&common).cloned().collect();
    Some(Comparison {
        host_count: hosts.len(),
        shared_terms: common.into_iter().collect(),
        source_specific_terms,
        summary: "The excerpts differ. Matching terms show topical overlap. Confirming agreement or resolving conflicting claims requires independent corroboration.",
    })
}

fn coverage(total: usize) -> &'static str {
    match total {
        0 => "No relevant excerpt was found. The question remains unresolved.",
        1 => "One source supplies a relevant excerpt. The question remains uncorroborated.",
        _ => "Multiple sources supply relevant excerpts. Agreement and independence remain unverified.",
    }
}

fn has_schema(tools: &dyn ToolSet, name: &str) -> bool {
    tools.specs().iter().any(|spec| {
        let Value::Object(schema) = &spec.input_schema else {
            return false;
        };
        let Some(Value::Object(props)) = json::get(schema, "properties") else {
            return false;
        };
        spec.name == name && json::get(props, "public_evidence").is_some()
    })
}

fn candidates(raw: &str) -> Result<Vec<String>, &'static str> {
    #[derive(Deserialize)]
    struct Candidate {
        url: String,
    }
    #[derive(Deserialize)]
    struct Candidates {
        status: String,
        #[serde(default)]
        candidates: Vec<Candidate>,
    }
    let answer = serde_json::from_str::<Candidates>(raw)
        .map_err(|_| "The connector returned malformed public search results.")?;
    match answer.status.as_str() {
        "no_eligible_candidates" => return Ok(Vec::new()),
        "candidates" => {}
        "invalid_query" => return Err("The connector rejected the public search topic."),
        _ => return Err("The connector could not complete the public search."),
    }
    let mut hosts = HashSet::new();
    Ok(answer
        .candidates
        .into_iter()
        .filter_map(|item| {
            let host = selected_host(&item.url)?;
            hosts.insert(host).then_some(item.url)
        })
        .take(CANDIDATE_LIMIT)
        .collect())
}

fn load(conn: &Connection, id: &str, did: &str) -> Option<Job> {
    let raw: String = conn
        .query_row(
            "SELECT record FROM autonomous_public_research WHERE job_id = ? AND did = ?",
            params![id, did],
            |row| row.get(0),
        )
        .optional()
        .ok()??;
    serde_json::from_str(&raw).ok()
}

const RESOURCE_TOPIC: &str = "public library research skills evaluating reliable sources";

#[derive(PartialEq)]
enum Reading {
    Seed,
    Followup,
}

fn reading_due(tick: i64, last: i64, job: &Job) -> Option<Reading> {
    if job.blocked.is_some() || job.findings.is_some() {
        Some(Reading::Followup)
    } else {
        (tick.saturating_sub(last) >= STEP_INTERVAL).then_some(Reading::Seed)
    }
}

fn wall_seconds() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |now| now.as_secs() as i64)
}

impl Brain {
    /// Called inside the reserved automatic turn. This declaration never uses personal goal text.
    pub(crate) async fn genesis_research_step(&self, tick: i64, revision: u64) -> bool {
        self.genesis_reading(tick, revision, Reading::Seed).await
    }

    pub(crate) fn spawn_genesis_followup(self: &Arc<Self>) {
        if self.grid_name != "genesis" || !self.autonomy.configured() {
            return;
        }
        let brain = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                let Some(revision) = brain.autonomy.scheduled_research_revision() else { continue };
                let Some(tick) = brain.grid.get().map(|grid| grid.tick()).filter(|tick| *tick >= 0) else { continue };
                if !brain.idle_turn_available(revision, false)
                    || brain.mind_step_inflight.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err()
                {
                    continue;
                }
                let _turn = Inflight(&brain.mind_step_inflight);
                if brain.idle_turn_available(revision, false)
                    && !brain.genesis_followup(tick, revision).await
                    && !brain.allows_external_extensions()
                    && brain.idle_turn_available(revision, false)
                {
                    // A provider switch can require a fresh fixed seed even
                    // while the last observed Grid tick is unchanged.
                    brain.genesis_research_step(tick, revision).await;
                }
            }
        });
    }

    pub(crate) async fn genesis_followup(&self, tick: i64, revision: u64) -> bool {
        self.genesis_reading(tick, revision, Reading::Followup).await
    }

    pub(crate) fn genesis_followup_waiting(&self, revision: u64) -> bool {
        self.grid_name == "genesis" && self.grid.get().is_some()
            && self.autonomy.scheduled_research_revision() == Some(revision)
            && self.with_memory(|db| followup::screen::waiting(db, &self.did))
    }

    fn screen_cached_research(&self, tick: i64, now: i64, current: bool) -> bool {
        let result = self.with_memory(|db| followup::screen::run(db, &self.did, now, current));
        match result {
            Ok(true) => {
                eprintln!("[Brain] cached research {} tick={tick} screened", crate::brain::now_isoformat());
                self.remember("Screened a saved research abstract and added its evidence to Personal Wiki.", tick);
                true
            }
            Ok(false) => false,
            Err(error) => {
                eprintln!("[Brain] screening public research: {error}");
                false
            }
        }
    }

    async fn genesis_reading(&self, tick: i64, revision: u64, kind: Reading) -> bool {
        let now = wall_seconds();
        self.genesis_research_at(tick, revision, now, kind, followup::read).await
    }

    async fn genesis_research_at(
        &self,
        tick: i64,
        revision: u64,
        now: i64,
        kind: Reading,
        read: impl AsyncFnOnce(followup::Query) -> Result<Vec<u8>, followup::Unavailable>,
    ) -> bool {
        let current = || self.autonomy.scheduled_research_revision() == Some(revision)
            && self.foreground.try_write().is_ok();
        if self.grid_name != "genesis"
            || self.grid.get().is_none()
            || !current()
            || self.declared_research_goal(revision).is_some()
            || self.lock_telos().goals.iter().any(|goal| {
                goal.is_active() && super::PublicReference::from_goal(&goal.description).is_some()
            })
        {
            return false;
        }
        // The fixed reader is independent of inference and external extensions.
        // OpenAI and oMLX intentionally have no general web connector.
        let topic = if !self.allows_external_extensions() {
            standard::TOPIC
        } else if self.autonomous_research_enabled()
            && self.tools.get().is_some_and(|tools| has_schema(tools.as_ref(), "web_search"))
        {
            RESOURCE_TOPIC
        } else {
            return false;
        };
        let declaration = Declaration::new(
            format!("{PREFIX} {topic}"),
            Origin::Genesis,
            revision,
        );
        let Ok(mut job) = self.with_memory(|conn| {
            conn.execute_batch(SCHEMA)?;
            Ok::<_, rusqlite::Error>(load(conn, &declaration.id, &self.did).unwrap_or_default())
        }) else {
            return false;
        };
        let Some(step) = reading_due(tick, self.lock_mind().last_tool_tick, &job) else {
            return false;
        };
        if step != kind {
            return false;
        }
        if step == Reading::Followup {
            let Ok(Some(query)) = self.with_memory(|db| followup::reserve(db, &self.did, now)) else {
                return self.screen_cached_research(tick, now, current());
            };
            if current() {
                let _activity = self.router().usage.activity.begin(crate::activity::Kind::Tools);
                let started = std::time::Instant::now();
                eprintln!("[Brain] public follow-up {} tick={tick} start", crate::brain::now_isoformat());
                let (outcome, wait_for_source) = match read(query).await {
                    Ok(bytes) if current() => {
                        match self.with_memory(|db| followup::save(db, &self.did, query, &bytes)) {
                            Ok(0) => ("empty", true),
                            Ok(_) => {
                                self.index_readings(revision, tick);
                                ("read", false)
                            }
                            Err(error) => {
                                eprintln!("[Brain] saving public reading: {error}");
                                ("save_error", true)
                            }
                        }
                    }
                    Err(followup::Unavailable::RateLimited(seconds)) => {
                        if let Err(error) = self.with_memory(|db| followup::backoff(db, &self.did, now.saturating_add(started.elapsed().as_secs() as i64), seconds)) {
                            eprintln!("[Brain] saving public reading retry time: {error}");
                        }
                        ("backoff", true)
                    }
                    Err(followup::Unavailable::Other) => ("unavailable", true),
                    Ok(_) => ("policy_changed", false),
                };
                eprintln!("[Brain] public follow-up {} tick={tick} end={outcome}", crate::brain::now_isoformat());
                if current() {
                    if let Err(error) = self.with_memory(|db| followup::screen::set_waiting(db, &self.did, wait_for_source)) {
                        eprintln!("[Brain] saving local research state: {error}");
                    } else if wait_for_source {
                        self.screen_cached_research(tick, now.saturating_add(started.elapsed().as_secs() as i64), current());
                    }
                }
            }
            return true;
        }
        self.lock_mind().last_tool_tick = tick;
        job.topic = topic.into();
        if topic == standard::TOPIC {
            let evidence = standard::read(current).await;
            if !current() {
                return true;
            }
            job.candidates = Some(vec![standard::URL.to_owned()]);
            job.next = 1;
            if let Some(source) = evidence {
                job.sources.push(source);
                job.findings = Some(findings(topic, &job.sources));
            } else {
                job.blocked = Some("Could not verify the RFC Editor copy of RFC 9309.".into());
            }
            self.store_job(&declaration, &job, revision, tick);
            return true;
        }
        self.run_declared_research(&declaration, job, tick, revision)
            .await;
        true
    }

    pub(super) fn declared_research_goal(&self, revision: u64) -> Option<Declaration> {
        if self.autonomy.orders_mode() {
            let order = self.autonomy.order()?;
            return is_public_research_goal(&order)
                .then(|| Declaration::new(order, Origin::Order, revision));
        }
        if let Some(goal) = self.autonomy.public_research_goal() {
            return Some(Declaration::new(goal, Origin::PublicTopic, revision));
        }
        if !self.autonomy.public_research_enabled() {
            return None;
        }
        // Only the startup profile provides this trust. A model can add goals
        // to the live Telos and therefore cannot declare a topic public there.
        let telos = self.lock_telos();
        let configured = self.nous.telos.goals.iter().find_map(|configured| {
            if !is_public_research_goal(&configured.description) {return None;}
            let candidates:Vec<_>=telos.goals.iter().filter(|live| live.is_active() && live.description == configured.description &&
                live.purpose==configured.description && live.author=="configuration").collect();
            match candidates.as_slice() { [only]=>Some((**only).clone()), _=>None }
        })?;
        let unique=telos.goals.iter().filter(|g|g.purpose==configured.purpose).count()==1;
        drop(telos);
        let mut declaration=Declaration::new(configured.description.clone(), Origin::Profile, revision);
        if self.data_dir.is_some() {
            let legacy_exists=unique && self.with_memory(|conn| {
                conn.execute_batch(SCHEMA)?;
                conn.query_row("SELECT count(*) FROM autonomous_public_research WHERE job_id=? AND did=?",params![declaration.id,self.did],|r|r.get::<_,i64>(0))
            }).ok()==Some(1);
            if !legacy_exists {declaration.id=format!("{:x}",Sha256::digest(format!("profile-id\0{}",configured.id)));}
            declaration.goal_binding=Some((configured.id,configured.revision));
        }
        Some(declaration)
    }

    pub(super) fn start_declared_research(
        self: &Arc<Self>,
        declaration: Declaration,
        tick: i64,
        revision: u64,
    ) -> Option<JoinHandle<()>> {
        if tick.saturating_sub(self.lock_mind().last_tool_tick) < STEP_INTERVAL {
            return None;
        }
        let mut job = self
            .with_memory(|conn| {
                conn.execute_batch(SCHEMA)?;
                Ok::<_, rusqlite::Error>(load(conn, &declaration.id, &self.did).unwrap_or_default())
            })
            .ok()?;
        if job.blocked.is_some() || job.findings.is_some() {
            self.finish_declaration(
                &declaration,
                revision,
                tick,
                job.blocked.is_none()
                    && job.findings.as_ref().is_some_and(|found| !found.is_empty()),
            );
            return None;
        }
        self.mind_step_inflight
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()?;
        self.lock_mind().last_tool_tick = tick;
        let brain = self.clone();
        Some(tokio::spawn(async move {
            let _inflight = Inflight(&brain.mind_step_inflight);
            let Some(topic) = topic(&declaration.goal) else {
                job.blocked = Some(
                    "Use a public topic of up to 240 characters without contact details or URLs."
                        .into(),
                );
                brain.store_job(&declaration, &job, revision, tick);
                return;
            };
            job.topic = topic.into();
            brain
                .run_declared_research(&declaration, job, tick, revision)
                .await;
        }))
    }

    fn authorized_for_research(
        &self,
        declaration: &Declaration,
        revision: u64,
        tick: i64,
        operation: &str,
        summary: &str,
    ) -> bool {
        if !self.autonomy.public_research_enabled() || !self.autonomy.planning_current(revision) {
            return false;
        }
        if declaration.goal_binding.as_ref().is_some_and(|(id,goal_revision)|
            !self.lock_telos().goals.iter().any(|g|g.id==*id && g.revision==*goal_revision && g.is_active())) {return false;}
        if declaration.origin == Origin::Order {
            return self.autonomy.authorize_order(revision, &declaration.goal);
        }
        self.autonomy.authorize(revision, tick, operation, summary)
    }

    async fn run_declared_research(
        &self,
        declaration: &Declaration,
        mut job: Job,
        tick: i64,
        revision: u64,
    ) {
        if !self.autonomy.public_research_enabled() {
            job.blocked = Some("Enable public research for this Nous to start the search.".into());
        } else if !self.allows_external_extensions()
            || matches!(&self.router().primary, crate::llm::Adapter::OpenAi(_))
        {
            job.blocked =
                Some("The selected Brain configuration disables external research.".into());
        } else if !self.autonomous_research_enabled()
            || !self.tools.get().is_some_and(|tools| {
                has_schema(tools.as_ref(), "web_search") && has_schema(tools.as_ref(), "web_fetch")
            })
        {
            job.blocked = Some("A compatible first-party research connector is required.".into());
        }
        if job.blocked.is_some() {
            self.store_job(declaration, &job, revision, tick);
            return;
        }
        let Some(tools) = self.tools.get() else {
            return;
        };
        let candidates_to_read = job.candidates.as_ref();
        if candidates_to_read
            .is_some_and(|urls| job.next >= urls.len() || job.sources.len() >= SOURCE_LIMIT)
        {
            job.findings = Some(findings(&job.topic, &job.sources));
            self.store_job(declaration, &job, revision, tick);
            return;
        }
        let target = candidates_to_read
            .and_then(|urls| urls.get(job.next))
            .cloned();
        let (name, key, value, summary) = match target.as_deref() {
            Some(url) => (
                "web_fetch",
                "url",
                url,
                format!("Read public source {url} for the declared topic."),
            ),
            None => (
                "web_search",
                "query",
                job.topic.as_str(),
                format!(
                    "Send the explicitly public topic to the search provider: {}",
                    job.topic
                ),
            ),
        };
        let operation = format!("research:{}:{name}:{value}", declaration.id);
        if !self.authorized_for_research(declaration, revision, tick, &operation, &summary) {
            if self.autonomy.rejected_proposal(revision, tick, &operation) {
                job.blocked = Some("Research permission was declined, expired or already used without a saved result.".into());
                self.store_job(declaration, &job, revision, tick);
            } else {
                self.store_job(declaration, &job, revision, tick);
            }
            return;
        }
        if !self.autonomy.public_research_enabled() || !self.autonomy.planning_current(revision) {
            return;
        }
        let input = Value::Object(vec![
            (key.into(), Value::Str(value.into())),
            ("public_evidence".into(), Value::Bool(true)),
        ]);
        let response = {
            let _tool = self.router().usage.activity.begin(crate::activity::Kind::Tools);
            tools.execute(name.into(), input).await
        };
        match target {
            Some(url) => {
                job.next += 1;
                if let Some(receipt) = response
                    .ok()
                    .and_then(|raw| PublicEvidence::read_url(&url, &raw))
                {
                    job.sources.push(receipt);
                }
            }
            None => match response {
                Ok(raw) => match candidates(&raw) {
                    Ok(urls) => job.candidates = Some(urls),
                    Err(reason) => job.blocked = Some(reason.into()),
                },
                Err(_) => {
                    job.blocked = Some("The public search provider did not return a result.".into())
                }
            },
        }
        self.store_job(declaration, &job, revision, tick);
    }

    fn store_job(&self, declaration: &Declaration, job: &Job, revision: u64, tick: i64) {
        if !self.autonomy.planning_current(revision)
            || (!self.autonomy.public_research_enabled() && job.blocked.is_none())
        {
            return;
        }
        let Ok(record) = serde_json::to_string(job) else {
            return;
        };
        let saved = self
            .with_memory(|conn| {
                conn.execute(
                    "INSERT INTO autonomous_public_research VALUES (?, ?, ?)
             ON CONFLICT (job_id) DO UPDATE SET record = excluded.record
             WHERE did = excluded.did",
                    params![declaration.id, self.did, record],
                )
            })
            .is_ok();
        if saved && (job.blocked.is_some() || job.findings.is_some()) {
            self.finish_declaration(
                declaration,
                revision,
                tick,
                job.blocked.is_none()
                    && job
                        .findings
                        .as_ref()
                        .is_some_and(|findings| !findings.is_empty()),
            );
        }
    }

    fn finish_declaration(
        &self,
        declaration: &Declaration,
        revision: u64,
        tick: i64,
        finished: bool,
    ) {
        if !self.autonomy.planning_current(revision) {
            return;
        }
        match declaration.origin {
            Origin::Genesis => (),
            Origin::Order => self.autonomy.complete_order(revision),
            Origin::PublicTopic => self
                .autonomy
                .complete_public_research(revision, &declaration.goal),
            Origin::Profile => self.update_reference_goal(
                declaration.goal_binding.as_ref().map_or(declaration.goal.as_str(), |(id,_)|id.as_str()),
                Some(if finished { "done" } else { "failed" }),
                tick,
            ),
        }
    }

    pub(crate) fn public_research_activity(&self) -> Option<serde_json::Value> {
        let raw: String = self.with_memory(|conn| conn.query_row(
            "SELECT record FROM autonomous_public_research WHERE did = ? ORDER BY rowid DESC LIMIT 1",
            [&self.did], |row| row.get(0),
        )).ok()?;
        let job: Job = serde_json::from_str(&raw).ok()?;
        let phase = if job.blocked.is_some() {
            "blocked"
        } else if let Some(findings) = &job.findings {
            if findings.is_empty() {
                "unresolved"
            } else {
                "complete"
            }
        } else if job.candidates.is_some() {
            "retrieving"
        } else {
            "searching"
        };
        Some(serde_json::json!({
            "topic": job.topic, "phase": phase, "retrieved_sources": job.sources.len(),
            "attempted_sources": job.next, "candidate_count": job.candidates.as_ref().map_or(0, Vec::len),
            "coverage": job.findings.as_ref().map(|found| coverage(found.len())),
            "comparison": job.findings.as_ref().and_then(|found| compare(&job.topic, found)),
            "reason": job.blocked, "findings": job.findings,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        autonomy::{Change, Mode, Order, ResearchAccess},
        brain::Settings,
        hooks::BoxFuture,
        llm::ToolSpec,
    };
    use proptest::prelude::*;
    use std::sync::Mutex;

    fn receipt(url: &str, digest: char, excerpt: String) -> PublicEvidence {
        let end = excerpt.chars().count();
        PublicEvidence::read_url(url, &serde_json::json!({
            "status":"retrieved", "requested_url":url, "fetched_at":"2026-12-11T16:00:00Z",
            "content_type":"text/plain", "source_kind":"web", "body_sha256":digest.to_string().repeat(64),
            "locator":{"basis":"extracted_text", "start":0, "end":end},
            "excerpt_truncated":false, "excerpt":excerpt,
        }).to_string()).unwrap()
    }

    struct Fixture(Arc<Mutex<Vec<(String, Value)>>>);

    impl ToolSet for Fixture {
        fn specs(&self) -> Vec<ToolSpec> {
            ["web_search", "web_fetch"]
                .into_iter()
                .map(|name| ToolSpec {
                    name: name.into(),
                    description: String::new(),
                    input_schema: json::parse(
                        r#"{"properties":{"public_evidence":{"type":"boolean"}}}"#,
                    )
                    .unwrap(),
                })
                .collect()
        }
        fn execute(&self, name: String, input: Value) -> BoxFuture<Result<String, String>> {
            self.0.lock().unwrap().push((name.clone(), input.clone()));
            Box::pin(async move {
                if name == "web_search" {
                    return Ok(r#"{"status":"candidates","candidates":[
                        {"url":"https://docs.alpha.test/page"},
                        {"url":"https://docs.alpha.test/mirror"},
                        {"url":"http://unsafe.test/page"},
                        {"url":"https://beta.test/page"}
                    ]}"#
                    .into());
                }
                let Value::Object(fields) = input else {
                    panic!("expected tool arguments")
                };
                assert_eq!(
                    json::get(&fields, "public_evidence"),
                    Some(&Value::Bool(true))
                );
                let Some(Value::Str(url)) = json::get(&fields, "url") else {
                    panic!("missing URL")
                };
                let (hash, excerpt) = if url.contains("alpha.test") {
                    ('a', "The observatory opens in spring.")
                } else {
                    ('b', "The observatory opens in autumn.")
                };
                Ok(serde_json::to_string(&receipt(url, hash, excerpt.into())).unwrap())
            })
        }
    }

    pub(super) fn brain(yaml: &str, calls: Arc<Mutex<Vec<(String, Value)>>>) -> Arc<Brain> {
        brain_at(yaml, calls, None)
    }

    fn brain_at(
        yaml: &str,
        calls: Arc<Mutex<Vec<(String, Value)>>>,
        directory: Option<&std::path::Path>,
    ) -> Arc<Brain> {
        let brain = Arc::new(
            Brain::open(&Settings {
                yaml: yaml.into(),
                did: "did:noesis:nous:research-test".into(),
                grid_name: "genesis".into(),
                location: "Entrance".into(),
                data_dir: directory.map(std::path::Path::to_path_buf),
                llm: Default::default(),
            })
            .unwrap(),
        );
        assert!(brain.tools.set(Arc::new(Fixture(calls))).is_ok());
        brain
    }

    pub(super) fn mode(brain: &Brain, mode: Mode) {
        assert!(brain.autonomy.change(
            Change {
                did: brain.did.clone(),
                revision: 0,
                mode: Some(mode),
                paused: None,
                approve: None,
                decline: None,
            },
            0
        ));
        assert!(brain.autonomy.change_research_access(ResearchAccess {
            did: brain.did.clone(),
            revision: 1,
            enabled: true,
        }));
    }

    pub(super) fn join(brain: &Brain) {
        use crate::grid::{GridLink, TokenManager};
        let tokens = Arc::new(TokenManager::test_identity(
            &brain.did,
            "did:civic:noesis:research-test",
        ));
        assert!(brain
            .grid
            .set(Arc::new(GridLink::new("https://grid.test", tokens)))
            .is_ok());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-FIRSTRESOURCE-01
        #[test]
        fn first_resource_sequence(sequence in prop::collection::vec((0i64..1000, 0u8..8), 2..40)) {
            let mut last = -100;
            let mut terminal = false;
            let mut job = Job::default();
            for (tick, action) in sequence {
                let due = reading_due(tick, last, &job) == Some(Reading::Seed);
                prop_assert_eq!(due, !terminal && tick >= last + 5);
                if due {
                    last = tick;
                    match action {
                        0 => job.blocked = Some("no result".into()),
                        1 => job.findings = Some(vec![]),
                        _ => {}
                    }
                    terminal = action < 2;
                }
                job = serde_json::from_str(&serde_json::to_string(&job).unwrap()).unwrap();
            }
        }
    }

    #[test]
    fn first_resource_authority() {
        use proptest::test_runner::{Config, TestRunner};
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut runner = TestRunner::new(Config::with_cases(1000));
        let flags = (
            0u8..4,
            any::<bool>(),
            any::<bool>(),
            any::<bool>(),
            any::<bool>(),
            any::<bool>(),
        );
        runner.run(&flags, |(policy, joined, genesis, declared, stale, connected)| {
            let calls = Arc::new(Mutex::new(Vec::new()));
            let mut brain = brain(if declared {
                "identity: {name: Researcher}\ntelos:\n  short_term: ['Research public: observatory']"
            } else {
                "identity: {name: Researcher}"
            }, calls.clone());
            let b = Arc::get_mut(&mut brain).unwrap();
            if !genesis { b.grid_name = "other".into(); }
            if !connected { b.tools.take(); }
            if joined { join(b); }
            mode(b, match policy { 0 => Mode::Orders, 1 => Mode::Confirm, _ => Mode::Automatic });
            let revision = if policy == 2 {
                assert!(b.autonomy.change_research_access(ResearchAccess {
                    did: b.did.clone(), revision: 2, enabled: false,
                }));
                3
            } else { 2 };
            let result = runtime.block_on(b.genesis_research_step(10, revision + u64::from(stale)));
            let expected = policy == 3 && joined && genesis && !declared && !stale && connected;
            prop_assert_eq!(result, expected);
            prop_assert_eq!(calls.lock().unwrap().len(), usize::from(expected));
            Ok(())
        }).unwrap();
    }

    fn direct_brain(omlx: bool) -> Brain {
        use crate::brain::{LlmSettings, Provider};
        Brain::open(&Settings {
            yaml: "identity: {name: Reader}".into(),
            did: "did:noesis:nous:direct-reader".into(),
            grid_name: "genesis".into(),
            location: "Entrance".into(),
            data_dir: None,
            llm: LlmSettings {
                provider: if omlx {
                    Provider::Omlx {
                        host: "http://127.0.0.1:8000".into(),
                        key: String::new(),
                    }
                } else {
                    Provider::OpenAi {
                        key: "unused-fixture".into(),
                    }
                },
                model: if omlx { "local-test" } else { "gpt-5.4" }.into(),
            },
        })
        .unwrap()
    }

    fn direct_terminal_seed(b: &Brain, revision: u64) {
        b.with_memory(|db| db.execute_batch(SCHEMA)).unwrap();
        let declaration = Declaration::new(
            format!("{PREFIX} {}", standard::TOPIC),
            Origin::Genesis,
            revision,
        );
        b.store_job(
            &declaration,
            &Job {
                topic: standard::TOPIC.into(),
                findings: Some(vec![]),
                ..Job::default()
            },
            revision,
            10,
        );
    }

    #[tokio::test]
    async fn omlx_direct_followup_without_connector() {
        let b = direct_brain(true);
        mode(&b, Mode::Automatic);
        join(&b);
        assert!(!b.allows_external_extensions());
        assert!(b.tools.get().is_none());
        direct_terminal_seed(&b, 2);
        let payload = serde_json::json!({"status":"ok","message":{"items":[{
            "DOI":"10.9999/fixture-direct",
            "title":["Solid state battery cycle life measurements"],
            "abstract":"The battery cell retained 90% capacity after 100 cycles."
        }]}});
        assert!(
            b.genesis_research_at(11, 2, 100, Reading::Followup, async |_| Ok(payload
                .to_string()
                .into_bytes()))
                .await
        );
        assert_eq!(b.genesis_readings().len(), 1);
        assert!(
            !b.genesis_research_at(11, 2, 124, Reading::Followup, async |_| panic!(
                "premature repeat"
            ))
            .await
        );
    }

    // P-DIRECTREAD-01: provider choice, join, authority, restart-style repeated
    // wall-clock turns and idle policy use the real public reading reservation.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn direct_reader_authority_sequence(
            omlx in any::<bool>(),
            joined in any::<bool>(),
            steps in prop::collection::vec((0i64..100, any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>()),1..14)
        ) {
            let b = direct_brain(omlx);
            mode(&b, Mode::Automatic);
            if joined {
                join(&b);
            }
            direct_terminal_seed(&b, 2);
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all().build().unwrap();
            let mut now = 100i64;
            let mut due = 0i64;
            let mut revision = 2u64;
            let mut previous_enabled = true;
            for (delta, enabled, paused, stale, busy) in steps {
                now += delta;
                assert!(b.autonomy.change_research_access(ResearchAccess{did:b.did.clone(),revision,enabled}));
                revision += u64::from(enabled != previous_enabled);
                previous_enabled = enabled;
                assert!(b.autonomy.change(Change{did:b.did.clone(),revision,mode:None,paused:Some(paused),approve:None,decline:None},0));
                revision += 1;
                let called = std::cell::Cell::new(false);
                let _busy_guard = busy.then(|| b.foreground.try_write().unwrap());
                let expected = joined && enabled && !paused && !stale && !busy && now >= due;
                let result=runtime.block_on(b.genesis_research_at(11,revision+u64::from(stale),now,Reading::Followup,async |_|{
                    called.set(true);
                    Ok(br#"{"status":"ok","message":{"items":[]}}"#.to_vec())
                }));
                prop_assert_eq!(called.get(), expected);
                // Empty turn may screen a cached source, but this fixture has none.
                prop_assert_eq!(result, expected);
                if expected {
                    due = now + 25;
                }
            }
        }
    }

    #[tokio::test]
    #[ignore = "live RFC Editor"]
    async fn live_standard_without_model_or_order() {
        use crate::brain::{LlmSettings, Provider};
        let dir = tempfile::tempdir().unwrap();
        for pass in 0..2 {
            let brain = Brain::open_automatic(&Settings {
                yaml: "identity: {name: Reader}".into(),
                did: "did:noesis:nous:reader".into(),
                grid_name: "genesis".into(),
                location: "Entrance".into(),
                data_dir: Some(dir.path().into()),
                llm: LlmSettings {
                    provider: Provider::OpenAi { key: "unused-test-value".into() },
                    model: "gpt-5.4".into(),
                },
            }).unwrap();
            assert!(!brain.genesis_research_step(10, 0).await);
            join(&brain);
            assert!(!brain.genesis_research_step(11, 1).await);
            assert_eq!(brain.genesis_research_step(12, 0).await, pass == 0);
            let job = brain.public_research_activity().unwrap();
            assert_eq!(job["phase"], "complete");
            assert_eq!(job["retrieved_sources"], 1);
            assert_eq!(job["findings"][0]["url"], standard::URL);
            assert_eq!(brain.genesis_research_at(500, 0, 100, Reading::Followup, async |_| Err(followup::Unavailable::Other)).await, pass == 0);
        }
    }

    #[tokio::test]
    async fn first_resource_runs_once_and_only_with_access() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let dir = tempfile::tempdir().unwrap();
        let yaml = "identity: {name: Researcher}\ntelos:\n  long_term: ['private goal']";
        let brain = brain_at(yaml, calls.clone(), Some(dir.path()));
        mode(&brain, Mode::Automatic);
        assert!(!brain.genesis_research_step(10, 2).await);
        join(&brain);
        assert!(!brain.genesis_research_step(10, 1).await);
        assert!(brain.genesis_research_step(10, 2).await);
        assert!(!brain.genesis_research_step(11, 2).await);
        assert!(brain.autonomy.change_research_access(ResearchAccess {
            did: brain.did.clone(),
            revision: 2,
            enabled: false,
        }));
        assert!(!brain.genesis_research_step(15, 2).await);
        assert!(!brain.genesis_research_step(15, 3).await);
        assert_eq!(calls.lock().unwrap().len(), 1);
        assert!(brain.autonomy.change_research_access(ResearchAccess {
            did: brain.did.clone(),
            revision: 3,
            enabled: true,
        }));
        drop(brain);
        let brain = brain_at(yaml, calls.clone(), Some(dir.path()));
        join(&brain);
        for tick in [20, 25, 30] {
            assert!(brain.genesis_research_step(tick, 4).await);
        }
        // P-NEWREAD-01, seed 1, first eligible turn after empty findings.
        assert!(brain.genesis_research_at(35, 4, 100, Reading::Followup, async |_| Err(followup::Unavailable::Other)).await);
        drop(brain);
        let brain = brain_at(yaml, calls.clone(), Some(dir.path()));
        join(&brain);
        assert!(!brain.genesis_research_at(100, 4, 124, Reading::Followup, async |_| Err(followup::Unavailable::Other)).await);
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 3);
        assert_eq!(calls[0].0, "web_search");
        assert_eq!(calls[0].1, json::parse(r#"{"query":"public library research skills evaluating reliable sources","public_evidence":true}"#).unwrap());
        let status = brain.public_research_activity().unwrap();
        assert_eq!(status["retrieved_sources"], 2);
        assert_eq!(status["phase"], "unresolved");
    }

    #[tokio::test]
    async fn owner_order_sends_only_declared_topic_and_records_conflicting_sources() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let directory = tempfile::tempdir().unwrap();
        let yaml = "identity: {name: Researcher}";
        let brain = brain_at(yaml, calls.clone(), Some(directory.path()));
        mode(&brain, Mode::Orders);
        assert!(brain.start_autonomous_research(10).is_none());
        assert!(brain.autonomy.submit_order(Order {
            revision: 2,
            goal: "Research public: observatory".into(),
        }));
        brain.start_autonomous_research(20).unwrap().await.unwrap();
        assert_eq!(
            brain.public_research_activity().unwrap()["phase"],
            "retrieving"
        );
        drop(brain);
        let brain = brain_at(yaml, calls.clone(), Some(directory.path()));
        for tick in [25, 30, 35] {
            brain
                .start_autonomous_research(tick)
                .unwrap()
                .await
                .unwrap();
        }
        let activity = brain.public_research_activity().unwrap();
        assert_eq!(activity["phase"], "complete");
        assert_eq!(activity["retrieved_sources"], 2);
        assert_eq!(
            activity["findings"][0]["quote"],
            "The observatory opens in spring."
        );
        assert_eq!(
            activity["findings"][1]["quote"],
            "The observatory opens in autumn."
        );
        assert!(activity["coverage"]
            .as_str()
            .unwrap()
            .contains("unverified"));
        assert_eq!(activity["comparison"]["host_count"], 2);
        assert_eq!(
            activity["comparison"]["shared_terms"],
            serde_json::json!(["observatory"])
        );
        assert!(brain.autonomy.order().is_none());
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 3);
        let Value::Object(fields) = &calls[0].1 else {
            panic!("expected query")
        };
        assert_eq!(
            json::get(fields, "query"),
            Some(&Value::Str("observatory".into()))
        );
    }

    #[tokio::test]
    async fn each_confirm_step_has_distinct_authorization_and_runtime_goal_skips_egress() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let brain = brain(
            "identity: {name: Researcher}\ntelos:\n  short_term:\n    - 'Research public: observatory'",
            calls.clone(),
        );
        mode(&brain, Mode::Confirm);
        brain.start_autonomous_research(20).unwrap().await.unwrap();
        assert!(calls.lock().unwrap().is_empty());
        let proposal = brain.autonomy.snapshot(&brain.did, 20, None, None).unwrap();
        let id = proposal["proposal"]["id"].as_str().unwrap();
        assert!(brain.autonomy.change(
            Change {
                did: brain.did.clone(),
                revision: 2,
                mode: None,
                paused: None,
                approve: Some(id.into()),
                decline: None,
            },
            20
        ));
        brain.start_autonomous_research(25).unwrap().await.unwrap();
        brain.start_autonomous_research(30).unwrap().await.unwrap();
        assert_eq!(calls.lock().unwrap().len(), 1);
        let next = brain.autonomy.snapshot(&brain.did, 30, None, None).unwrap();
        let next_id = next["proposal"]["id"].as_str().unwrap();
        assert_ne!(id, next_id);
        assert!(brain.autonomy.change(
            Change {
                did: brain.did.clone(),
                revision: 2,
                mode: None,
                paused: None,
                approve: None,
                decline: Some(next_id.into()),
            },
            30
        ));
        brain.start_autonomous_research(35).unwrap().await.unwrap();
        assert_eq!(
            brain.public_research_activity().unwrap()["phase"],
            "blocked"
        );
        assert_eq!(calls.lock().unwrap().len(), 1);

        let fresh = self::brain("identity: {name: Researcher}", calls);
        mode(&fresh, Mode::Automatic);
        fresh.lock_telos().add_goal(
            "Research public: invented by the model",
            noesis_brain::telos::GoalType::ShortTerm,
            1.0,
            noesis_brain::telos::GoalDomain::General,
            0,
        );
        assert!(fresh.start_autonomous_research(1000).is_none());
    }

    #[tokio::test]
    async fn disabled_connector_records_blocked_order_without_sending() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let brain = brain("identity: {name: Researcher}", calls.clone());
        mode(&brain, Mode::Orders);
        assert!(brain.autonomy.change_research_access(ResearchAccess {
            did: brain.did.clone(),
            revision: 2,
            enabled: false,
        }));
        assert!(brain.autonomy.submit_order(Order {
            revision: 3,
            goal: "Research public: observatory".into(),
        }));
        brain.start_autonomous_research(20).unwrap().await.unwrap();
        assert_eq!(
            brain.public_research_activity().unwrap()["phase"],
            "blocked"
        );
        assert!(brain.autonomy.order().is_none());
        assert!(calls.lock().unwrap().is_empty());
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-NAUTO-04: every presented quotation is the recorded Unicode
        // substring under its actual source identity and never an invented claim.
        #[test]
        fn every_finding_keeps_exact_source_and_locator(
            pre in "[A-Za-zé文 ]{0,80}",
            suffix in "[a-zé文 ]{0,190}",
            defect in any::<bool>(),
        ) {
            let excerpt = if defect {
                format!("{pre}. deliberately-unmatched {suffix}")
            } else {
                format!("{pre}. observatory {suffix}")
            };
            let sources = [receipt("https://example.test/reference", 'a', excerpt)];
            let found = findings("observatory", &sources);
            if defect {
                prop_assert!(found.is_empty());
            } else {
                prop_assert_eq!(found.len(), 1);
                let finding = &found[0];
                let selected: String = sources[0].excerpt.chars().skip(finding.start)
                    .take(finding.end - finding.start).collect();
                prop_assert_eq!(&finding.quote, &selected);
                prop_assert_eq!(&finding.url, &sources[0].requested_url);
                prop_assert_eq!(&finding.body_sha256, &sources[0].body_sha256);
                prop_assert!(finding.quote.split_whitespace().count() <= EXCERPT_WORDS);
                prop_assert!(finding.quote.chars().count() <= EXCERPT_CHARS);
            }
        }
    }
}
