//! P-CURDUTY-01, P-CURDUTY-02, P-CURDUTY-03: independent elected curator, exact approved editorial operation.
use crate::{
    brain::Brain,
    configured_obligations::{DutyOperation, DutyState},
    grid::GridLink,
    grid_tools::{GridCaller, Request},
    stage0_dispatch::{IndependentPermit, Workflow},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as J};
use sha2::{Digest, Sha256};
use std::sync::{atomic::Ordering, Arc};
const LIMIT: u64 = 9_007_199_254_740_991;
const MINE: &str = "/api/v1/library/curators";
fn uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b[14] == b'4'
        && b"89ab".contains(&b[19])
        && b.iter().enumerate().all(|(i, c)| {
            if [8, 13, 18, 23].contains(&i) {
                *c == b'-'
            } else {
                c.is_ascii_digit() || (b'a'..=b'f').contains(c)
            }
        })
}
fn digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn cat(s: &str) -> bool {
    !s.trim().is_empty() && s.encode_utf16().count() <= 32
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Grant {
    did: String,
    revision: u64,
    operation_key: String,
    term_key: String,
    entry_id: String,
    expected_entry_sha256: String,
    action: String,
    category: J,
    related_entry_id: J,
    expected_related_sha256: J,
}
impl Grant {
    fn valid(&self) -> bool {
        uuid(&self.operation_key)
            && uuid(&self.term_key)
            && uuid(&self.entry_id)
            && digest(&self.expected_entry_sha256)
            && match self.action.as_str() {
                "pin" | "flag" => {
                    self.category.is_null()
                        && self.related_entry_id.is_null()
                        && self.expected_related_sha256.is_null()
                }
                "categorize" => {
                    self.category.as_str().is_some_and(cat)
                        && self.related_entry_id.is_null()
                        && self.expected_related_sha256.is_null()
                }
                "link" => {
                    self.category.is_null()
                        && self
                            .related_entry_id
                            .as_str()
                            .is_some_and(|s| uuid(s) && s != self.entry_id)
                        && self.expected_related_sha256.as_str().is_some_and(digest)
                }
                _ => false,
            }
    }
    fn body(&self) -> J {
        json!({"curation_cas_version":1,"operation_key":self.operation_key,"term_key":self.term_key,"expected_entry_sha256":self.expected_entry_sha256,
        "action":self.action,"category":self.category,"related_entry_id":self.related_entry_id,"expected_related_sha256":self.expected_related_sha256})
    }
}
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct Entry {
    entry_id: String,
    content_hash: String,
    title: String,
    body: String,
    category: String,
    status: String,
    pinned: bool,
}
impl Entry {
    fn valid(&self) -> bool {
        uuid(&self.entry_id)
            && digest(&self.content_hash)
            && cat(&self.category)
            && matches!(self.status.as_str(), "published" | "flagged")
            && hash(format!("{}\n{}", self.title, self.body)) == self.content_hash
    }
    fn digest(&self) -> String {
        hash(serde_json::to_string(self).expect("entry"))
    }
}
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct Term {
    term_key: String,
    start_lifetime_tick: u64,
    end_lifetime_tick: u64,
}
impl Term {
    fn valid(&self, now: u64) -> bool {
        uuid(&self.term_key)
            && self.start_lifetime_tick <= now
            && now < self.end_lifetime_tick
            && self.end_lifetime_tick <= LIMIT
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    curation_cas_version: u32,
    civic_did: String,
    lifetime_tick: u64,
    term: Term,
    categories: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    entry: Option<Entry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    entry_sha256: Option<String>,
}
fn scoped(raw: &str, me: &str, target: Option<&str>) -> Option<Scope> {
    let s: Scope = serde_json::from_str(raw).ok()?;
    if s.curation_cas_version != 1
        || s.civic_did != me
        || !s.term.valid(s.lifetime_tick)
        || !s.categories.iter().all(|c| cat(c))
    {
        return None;
    }
    let ok = match target {
        Some(id) => s.entry.as_ref().is_some_and(|e| {
            e.valid()
                && e.status == "published"
                && e.entry_id == id
                && s.entry_sha256.as_deref() == Some(&e.digest())
        }),
        None => s.entry.is_none() && s.entry_sha256.is_none(),
    };
    ok.then_some(s)
}
fn eligible(g: &Grant, s: &Scope, related: Option<&Scope>) -> bool {
    if !g.valid()
        || s.term.term_key != g.term_key
        || s.entry_sha256.as_deref() != Some(&g.expected_entry_sha256)
    {
        return false;
    }
    let Some(e) = s.entry.as_ref() else {
        return false;
    };
    match g.action.as_str() {
        "pin" => !e.pinned,
        "flag" => true,
        "categorize" => g
            .category
            .as_str()
            .is_some_and(|c| c != e.category && s.categories.iter().any(|x| x == c)),
        "link" => related.is_some_and(|r| {
            r.term == s.term && r.entry_sha256.as_deref() == g.expected_related_sha256.as_str()
        }),
        _ => false,
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    curation_cas_version: u32,
    operation_key: String,
    term_key: String,
    expected_entry_sha256: String,
    action: String,
    category: J,
    related_entry_id: J,
    expected_related_sha256: J,
    civic_did: String,
    entry_id: String,
    applied_lifetime_tick: u64,
    result_entry_sha256: String,
}
fn receipt(g: &Grant, before: &Entry, term: &Term, floor: u64, me: &str, raw: &str) -> bool {
    let Ok(r) = serde_json::from_str::<Receipt>(raw) else {
        return false;
    };
    let mut after = before.clone();
    match g.action.as_str() {
        "pin" => after.pinned = true,
        "flag" => after.status = "flagged".into(),
        "categorize" => after.category = g.category.as_str().unwrap_or("").into(),
        _ => {}
    }
    r.curation_cas_version == 1
        && r.operation_key == g.operation_key
        && r.term_key == g.term_key
        && r.expected_entry_sha256 == g.expected_entry_sha256
        && r.action == g.action
        && r.category == g.category
        && r.related_entry_id == g.related_entry_id
        && r.expected_related_sha256 == g.expected_related_sha256
        && r.civic_did == me
        && r.entry_id == g.entry_id
        && r.applied_lifetime_tick >= floor
        && r.applied_lifetime_tick < term.end_lifetime_tick
        && r.result_entry_sha256 == after.digest()
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Job {
    grant: Grant,
    phase: String,
    before: Option<Entry>,
    term: Option<Term>,
    floor: Option<u64>,
}
fn table(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS local_curation(did TEXT,grid TEXT,civic TEXT,job TEXT NOT NULL,PRIMARY KEY(did,grid,civic))")
}
fn load(c: &Connection, did: &str, grid: &str, me: &str) -> rusqlite::Result<Option<Job>> {
    use rusqlite::OptionalExtension;
    table(c)?;
    let raw: Option<String> = c
        .query_row(
            "SELECT job FROM local_curation WHERE did=? AND grid=? AND civic=?",
            params![did, grid, me],
            |r| r.get(0),
        )
        .optional()?;
    let Some(raw) = raw else { return Ok(None) };
    let j: Job = serde_json::from_str(&raw).map_err(|_| rusqlite::Error::InvalidQuery)?;
    if !j.grant.valid() || !matches!(j.phase.as_str(), "ready" | "sent" | "held" | "done") {
        return Err(rusqlite::Error::InvalidQuery);
    }
    if j.phase != "ready"
        && !(j
            .before
            .as_ref()
            .is_some_and(|e| e.valid() && e.digest() == j.grant.expected_entry_sha256)
            && j.term.as_ref().is_some_and(|t| {
                t.term_key == j.grant.term_key && j.floor.is_some_and(|f| t.valid(f))
            }))
    {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(Some(j))
}
fn save(c: &Connection, did: &str, grid: &str, me: &str, j: &Job) -> rusqlite::Result<()> {
    c.execute("INSERT INTO local_curation VALUES(?,?,?,?) ON CONFLICT(did,grid,civic) DO UPDATE SET job=excluded.job",params![did,grid,me,serde_json::to_string(j).map_err(|_|rusqlite::Error::InvalidQuery)?])?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Missing {
    error: String,
}
fn read(path: String, key: Option<&str>) -> Request {
    let mut query = vec![("curation_cas".into(), "1".into())];
    if let Some(k) = key {
        query.push(("receipt_operation_key".into(), k.into()));
    }
    Request {
        method: "GET".into(),
        path,
        query,
        body: None,
    }
}
impl Brain {
    pub(crate) fn approve_curation(&self, g: Grant) -> bool {
        if g.did != self.did
            || !g.valid()
            || !self.autonomy.current(g.revision)
            || self
                .configured_curation_inflight
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_err()
        {
            return false;
        }
        struct Release<'a>(&'a std::sync::atomic::AtomicBool);
        impl Drop for Release<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst)
            }
        }
        let _release = Release(&self.configured_curation_inflight);
        let Some(link) = self.grid.get() else {
            return false;
        };
        let me = link.tokens.civic_did();
        self.with_memory(|c| {
            table(c)?;
            let tx =
                rusqlite::Transaction::new_unchecked(c, rusqlite::TransactionBehavior::Immediate)?;
            let old = load(&tx, &self.did, &self.grid_name, me)?;
            let job = if let Some(mut old) = old.filter(|j| j.phase != "done") {
                if old.grant.operation_key == g.operation_key {
                    old.grant.revision = g.revision;
                    if old.grant != g {
                        return Ok(false);
                    };
                    old
                } else if old.phase == "ready" {
                    Job {
                        grant: g,
                        phase: "ready".into(),
                        before: None,
                        term: None,
                        floor: None,
                    }
                } else {
                    return Ok(false);
                }
            } else {
                Job {
                    grant: g,
                    phase: "ready".into(),
                    before: None,
                    term: None,
                    floor: None,
                }
            };
            save(&tx, &self.did, &self.grid_name, me, &job)?;
            tx.commit()?;
            Ok::<bool, rusqlite::Error>(true)
        })
        .unwrap_or(false)
    }
    pub(crate) async fn curation_review(&self, query: &[(String, String)]) -> Option<J> {
        let link = self.grid.get()?;
        let caller = link.restricted_caller()?;
        let me = caller.tokens.civic_did();
        let (path, target) = match query {
            [(k, v)] if k == "entry_id" && uuid(v) => {
                (format!("/api/v1/library/entries/{v}"), Some(v.as_str()))
            }
            [(k, v)] if k == "term" && v == "1" => (MINE.into(), None),
            _ => return None,
        };
        let (200, raw) = caller.call(read(path, None)).await.ok()? else {
            return None;
        };
        Some(
            json!({"did":self.did,"revision":self.autonomy.started(),"observation":scoped(&raw,me,target)?}),
        )
    }
    pub(crate) fn start_configured_curation(
        self: &Arc<Self>,
        tick: i64,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if tick % 10 != 0 || !self.autonomy.configured() {
            return None;
        }
        let revision = self.autonomy.started()?;
        let link = self.grid.get()?.clone();
        if self
            .configured_curation_inflight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let pending = match self
            .with_memory(|c| load(c, &self.did, &self.grid_name, link.tokens.civic_did()))
        {
            Ok(Some(j)) if j.phase != "done" => j,
            _ => {
                self.configured_curation_inflight
                    .store(false, Ordering::SeqCst);
                return None;
            }
        };
        let brain = self.clone();
        Some(tokio::spawn(async move {
            struct Release(Arc<Brain>);
            impl Drop for Release {
                fn drop(&mut self) {
                    self.0
                        .configured_curation_inflight
                        .store(false, Ordering::SeqCst)
                }
            }
            let _release = Release(brain.clone());
            if brain
                .configured_curation(&link, revision, tick, pending)
                .await
                .is_none()
            {
                brain.duty_alert(
                    DutyOperation::Curation,
                    DutyState::Unavailable,
                    None,
                    None,
                    tick,
                );
            }
        }))
    }
    async fn configured_curation(
        &self,
        link: &Arc<GridLink>,
        revision: u64,
        tick: i64,
        mut job: Job,
    ) -> Option<()> {
        let caller = link.restricted_caller()?;
        let me = caller.tokens.civic_did();
        let current = || {
            self.autonomy.current(revision)
                && self.autonomy.configured()
                && self.grid.get().is_some_and(|g| Arc::ptr_eq(g, link))
                && caller.tokens.civic_did() == me
        };
        let g = job.grant.clone();
        if g.did != self.did || !current() {
            return None;
        }
        let (status, raw) = caller
            .call(read(MINE.into(), Some(&g.operation_key)))
            .await
            .ok()?;
        if !current() {
            return None;
        }
        if status == 200 {
            if receipt(
                &g,
                job.before.as_ref()?,
                job.term.as_ref()?,
                job.floor?,
                me,
                &raw,
            ) {
                job.phase = "done".into();
                self.with_memory(|c| save(c, &self.did, &self.grid_name, me, &job))
                    .ok()?;
                self.duty_alert(
                    DutyOperation::Curation,
                    DutyState::Recovered,
                    Some(&g.operation_key),
                    None,
                    tick,
                );
                return Some(());
            }
            return None;
        }
        if status != 404
            || !serde_json::from_str::<Missing>(&raw)
                .is_ok_and(|r| r.error == "curation_receipt_not_found")
            || g.revision != revision
            || job.phase == "held"
        {
            return None;
        }
        let (200, raw) = caller
            .call(read(
                format!("/api/v1/library/entries/{}", g.entry_id),
                None,
            ))
            .await
            .ok()?
        else {
            return None;
        };
        let view = scoped(&raw, me, Some(&g.entry_id))?;
        let related = if let Some(id) = g.related_entry_id.as_str() {
            let (200, raw) = caller
                .call(read(format!("/api/v1/library/entries/{id}"), None))
                .await
                .ok()?
            else {
                return None;
            };
            Some(scoped(&raw, me, Some(id))?)
        } else {
            None
        };
        if !eligible(&g, &view, related.as_ref()) || !current() {
            return None;
        }
        if job.before.is_some()
            && (job.before != view.entry
                || job.term.as_ref() != Some(&view.term)
                || job.floor.is_some_and(|f| view.lifetime_tick < f))
        {
            return None;
        }
        job.phase = "sent".into();
        job.before = view.entry;
        job.term = Some(view.term);
        job.floor = Some(job.floor.unwrap_or(view.lifetime_tick));
        self.with_memory(|c| save(c, &self.did, &self.grid_name, me, &job))
            .ok()?;
        let request = Request {
            method: "POST".into(),
            path: format!("/api/v1/library/curate/{}", g.entry_id),
            query: vec![],
            body: noesis_brain::json::parse(&g.body().to_string()),
        };
        let permit = IndependentPermit::issue(
            Workflow::Library,
            "library_curate",
            Some(&g.entry_id),
            request.clone(),
        )?;
        let response = permit.send(&caller, request, current).await;
        let accepted = response.as_ref().is_ok_and(|(s, r)| {
            *s == 201
                && receipt(
                    &g,
                    job.before.as_ref().unwrap(),
                    job.term.as_ref().unwrap(),
                    job.floor.unwrap(),
                    me,
                    r,
                )
        });
        if accepted {
            job.phase = "done".into()
        } else if response.is_ok() {
            job.phase = "held".into()
        }
        self.with_memory(|c| save(c, &self.did, &self.grid_name, me, &job))
            .ok()?;
        self.duty_alert(
            DutyOperation::Curation,
            if accepted {
                DutyState::Recovered
            } else {
                DutyState::Uncertain
            },
            Some(&g.operation_key),
            None,
            tick,
        );
        Some(())
    }
}

#[cfg(test)]
mod readiness {
    use super::*;
    use crate::{
        autonomy::Change,
        brain::{LlmSettings, Provider, Settings},
        grid::TokenManager,
    };
    use axum::{
        body::{to_bytes, Body},
        extract::Request as HttpRequest,
        http::StatusCode,
        response::IntoResponse,
    };
    use std::sync::Mutex;
    use tower::ServiceExt;
    const DID: &str = "did:noesis:nous:curator-fixture";
    const ME: &str = "did:civic:noesis:genesis:nous:curator";
    const ID: &str = "11111111-1111-4111-8111-111111111111";
    const OTHER: &str = "22222222-2222-4222-8222-222222222222";
    const TERM: &str = "33333333-3333-4333-8333-333333333333";
    const OP: &str = "44444444-4444-4444-8444-444444444444";
    fn term() -> Term {
        Term {
            term_key: TERM.into(),
            start_lifetime_tick: 10,
            end_lifetime_tick: 20,
        }
    }
    fn entry(id: &str) -> Entry {
        Entry {
            entry_id: id.into(),
            content_hash: hash("Public entry\nPublished content"),
            title: "Public entry".into(),
            body: "Published content".into(),
            category: "observation".into(),
            status: "published".into(),
            pinned: false,
        }
    }
    fn grant(a: &str) -> Grant {
        Grant {
            did: DID.into(),
            revision: 0,
            operation_key: OP.into(),
            term_key: TERM.into(),
            entry_id: ID.into(),
            expected_entry_sha256: entry(ID).digest(),
            action: a.into(),
            category: if a == "categorize" {
                json!("synthesis")
            } else {
                J::Null
            },
            related_entry_id: if a == "link" { json!(OTHER) } else { J::Null },
            expected_related_sha256: if a == "link" {
                json!(entry(OTHER).digest())
            } else {
                J::Null
            },
        }
    }
    fn view(e: Entry, now: u64, civic: &str) -> J {
        json!({"curation_cas_version":1,"civic_did":civic,"lifetime_tick":now,"term":term(),
   "categories":["cultural","historical","observation","synthesis"],"entry_sha256":e.digest(),"entry":e})
    }
    fn after(g: &Grant, mut e: Entry) -> Entry {
        match g.action.as_str() {
            "flag" => e.status = "flagged".into(),
            "pin" => e.pinned = true,
            "categorize" => e.category = g.category.as_str().unwrap().into(),
            _ => {}
        }
        e
    }
    fn ack(g: &Grant, e: Entry, now: u64) -> J {
        let mut r = g.body();
        r["entry_id"] = json!(ID);
        r["civic_did"] = json!(ME);
        r["applied_lifetime_tick"] = json!(now);
        r["result_entry_sha256"] = json!(after(g, e).digest());
        r
    }
    fn open(path: &std::path::Path, host: &str) -> Arc<Brain> {
        let b = Arc::new(
            Brain::open_automatic(&Settings {
                yaml: "identity: {name: Curation fixture}".into(),
                did: DID.into(),
                grid_name: "genesis".into(),
                location: "Here".into(),
                data_dir: Some(path.into()),
                llm: LlmSettings {
                    provider: Provider::Ollama { host: host.into() },
                    model: "never-call-model".into(),
                },
            })
            .unwrap(),
        );
        assert!(b
            .grid
            .set(Arc::new(GridLink::new(
                host,
                Arc::new(TokenManager::test_identity(DID, ME))
            )))
            .is_ok());
        b
    }
    fn pause(b: &Brain, paused: bool, revision: u64) {
        assert!(b.autonomy.change(
            Change {
                did: DID.into(),
                revision,
                mode: None,
                paused: Some(paused),
                approve: None,
                decline: None
            },
            1
        ));
    }
    fn router(b: Arc<Brain>) -> axum::Router {
        crate::http::router(Arc::new(crate::http::App {
            brain: b,
            secret: "fixture-secret".into(),
            streaming: Default::default(),
            cohere: crate::transcribe::Cohere::from_env(&|_| None),
        }))
    }
    async fn approve(b: Arc<Brain>, g: &Grant) {
        let r = router(b);
        let request = |secret: &str| {
            HttpRequest::builder()
                .method("POST")
                .uri("/local/autonomy/curation")
                .header("X-Brain-Secret", secret)
                .body(Body::from(serde_json::to_string(g).unwrap()))
                .unwrap()
        };
        assert_eq!(
            r.clone().oneshot(request("bad")).await.unwrap().status(),
            401
        );
        assert_eq!(
            r.oneshot(request("fixture-secret")).await.unwrap().status(),
            200
        );
    }
    async fn status(b: Arc<Brain>) -> J {
        let r = router(b);
        let q = |secret: &str| {
            HttpRequest::builder()
                .uri("/local/autonomy")
                .header("X-Brain-Secret", secret)
                .body(Body::empty())
                .unwrap()
        };
        assert_eq!(r.clone().oneshot(q("bad")).await.unwrap().status(), 401);
        let res = r.oneshot(q("fixture-secret")).await.unwrap();
        serde_json::from_slice(&to_bytes(res.into_body(), 200000).await.unwrap()).unwrap()
    }
    struct State {
        posts: usize,
        receipt: Option<J>,
        now: u64,
    }
    async fn run(case: &str, action: &str) {
        let path = tempfile::tempdir().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let mut brain = open(path.path(), &host);
        let mut g = grant(action);
        g.revision = brain.autonomy.started().unwrap();
        approve(brain.clone(), &g).await;
        let state = Arc::new(Mutex::new(State {
            posts: 0,
            receipt: None,
            now: if case == "expiry" {
                20
            } else if case == "near-deadline" {
                19
            } else {
                15
            },
        }));
        let calls = state.clone();
        let mode = case.to_owned();
        let expected = g.clone();
        let app = axum::Router::new().fallback(move |request: HttpRequest| {
            let calls = calls.clone();
            let mode = mode.clone();
            let expected = expected.clone();
            async move {
                assert!(request.headers().contains_key("authorization"));
                let path = request.uri().path().to_owned();
                let query = request.uri().query().unwrap_or("").to_owned();
                let method = request.method().clone();
                let bytes = to_bytes(request.into_body(), 10000).await.unwrap();
                let mut c = calls.lock().unwrap();
                if method == axum::http::Method::GET {
                    assert!(query.contains("curation_cas=1"));
                    if query.contains("receipt_operation_key=") {
                        return match &c.receipt {
                            Some(r) => (StatusCode::OK, r.to_string()),
                            None => (
                                StatusCode::NOT_FOUND,
                                r#"{"error":"curation_receipt_not_found"}"#.into(),
                            ),
                        }
                        .into_response();
                    }
                    if mode == "wrong-role" || mode == "unavailable" || mode == "alert-delivery" {
                        return (
                            if mode == "wrong-role" {
                                StatusCode::FORBIDDEN
                            } else {
                                StatusCode::SERVICE_UNAVAILABLE
                            },
                            "{}".to_owned(),
                        )
                            .into_response();
                    }
                    let id = path.rsplit('/').next().unwrap();
                    return (StatusCode::OK, view(entry(id), c.now, ME).to_string())
                        .into_response();
                }
                assert_eq!(path, format!("/api/v1/library/curate/{ID}"));
                assert_eq!(
                    serde_json::from_slice::<J>(&bytes).unwrap(),
                    expected.body()
                );
                c.posts += 1;
                if (mode == "retry" || mode == "rollback") && c.posts == 1 {
                    struct Broken;
                    impl futures_core::Stream for Broken {
                        type Item = Result<axum::body::Bytes, std::io::Error>;
                        fn poll_next(
                            self: std::pin::Pin<&mut Self>,
                            _: &mut std::task::Context<'_>,
                        ) -> std::task::Poll<Option<Self::Item>> {
                            std::task::Poll::Ready(Some(Err(std::io::Error::other(
                                "fixture dropped response",
                            ))))
                        }
                    }
                    return axum::response::Response::new(Body::from_stream(Broken));
                }
                let r = ack(&expected, entry(ID), c.now);
                c.receipt = Some(r.clone());
                if mode == "restart" || mode == "reconciliation" {
                    return (StatusCode::CREATED, "{}".to_owned()).into_response();
                }
                (StatusCode::CREATED, r.to_string()).into_response()
            }
        });
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        if case == "pause" {
            pause(&brain, true, g.revision);
            assert!(brain.start_configured_curation(100).is_none());
            assert!(status(brain.clone()).await["paused"].as_bool().unwrap());
        } else {
            brain.start_configured_curation(100).unwrap().await.unwrap();
            let blocked = ["wrong-role", "unavailable", "alert-delivery", "expiry"].contains(&case);
            assert_eq!(state.lock().unwrap().posts, usize::from(!blocked));
            if blocked {
                assert!(status(brain.clone())
                    .await
                    .to_string()
                    .contains("library_curate"));
            } else {
                if ["restart", "retry", "rollback", "reconciliation"].contains(&case) {
                    if case == "rollback" {
                        pause(&brain, true, g.revision);
                        assert!(brain.start_configured_curation(110).is_none());
                    }
                    if case == "restart" || case == "rollback" {
                        drop(brain);
                        brain = open(path.path(), &host);
                    }
                    if case == "rollback" {
                        let rev = status(brain.clone()).await["revision"].as_u64().unwrap();
                        pause(&brain, false, rev);
                        g.revision = rev + 1;
                        approve(brain.clone(), &g).await;
                    }
                    brain.start_configured_curation(120).unwrap().await.unwrap();
                    assert_eq!(
                        state.lock().unwrap().posts,
                        if case == "retry" || case == "rollback" {
                            2
                        } else {
                            1
                        }
                    );
                }
                let alerts = serde_json::to_string(&brain.duty_alerts().unwrap()).unwrap();
                assert!(alerts.contains("library_curate") && alerts.contains("recovered"));
            }
        }
        server.abort();
        println!("NOESIS_STAGE0_FIXTURE_PASS library_curate {case}");
    }
    macro_rules! fixture {
        ($n:ident,$c:literal) => {
            #[tokio::test]
            async fn $n() {
                run($c, "flag").await;
            }
        };
    }
    fixture!(eligible_case, "eligible");
    fixture!(wrong_role, "wrong-role");
    fixture!(unavailable, "unavailable");
    fixture!(pause_case, "pause");
    fixture!(restart, "restart");
    fixture!(retry, "retry");
    fixture!(rollback, "rollback");
    fixture!(alert, "alert-delivery");
    fixture!(expiry, "expiry");
    fixture!(reconciliation, "reconciliation");
    fixture!(deadline, "near-deadline");
    #[tokio::test]
    async fn other_actions() {
        for a in ["pin", "categorize", "link"] {
            run("eligible", a).await
        }
    }
    #[test]
    fn p_curduty_properties() {
        use proptest::{
            prelude::*,
            test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
        };
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(1729);
        let cases = std::env::var("PBT_CASES")
            .ok()
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(10000);
        eprintln!("P-CURDUTY seed={seed} cases={cases}");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        let mut runner = TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        );
        runner
            .run(
                &(0u64..40, any::<bool>(), any::<bool>(), 0usize..4),
                |(now, role, exact, a)| {
                    let action = ["flag", "pin", "categorize", "link"][a];
                    let mut g = grant(action);
                    if !exact {
                        g.expected_entry_sha256 = "0".repeat(64)
                    }
                    let v = scoped(
                        &view(
                            entry(ID),
                            now,
                            if role { ME } else { "did:civic:noesis:other" },
                        )
                        .to_string(),
                        ME,
                        Some(ID),
                    );
                    let rel = scoped(&view(entry(OTHER), now, ME).to_string(), ME, Some(OTHER));
                    prop_assert_eq!(
                        v.is_some_and(|s| eligible(&g, &s, rel.as_ref())),
                        (10..20).contains(&now) && role && exact
                    );
                    let g = grant(action);
                    let mut r = ack(&g, entry(ID), now);
                    if !role {
                        r["civic_did"] = json!("other")
                    }
                    if !exact {
                        r["result_entry_sha256"] = json!("0".repeat(64))
                    }
                    prop_assert_eq!(
                        receipt(&g, &entry(ID), &term(), 15, ME, &r.to_string()),
                        (15..20).contains(&now) && role && exact
                    );
                    Ok(())
                },
            )
            .unwrap()
    }
}
