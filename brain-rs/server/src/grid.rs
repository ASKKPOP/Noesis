//! Joining a Grid (port piece P2, D-V3-39), the I/O part, as the Python Brain's
//! `wire/enrollment.py` and `wire/token_manager.py` do it: the Brain's own key file, the cached
//! Civic-DID, the enrolment loop, the bearer-token manager, and the HTTP caller the Nous API relay
//! (`grid_tools.rs`) uses. What is signed and how each answer is read is `noesis_brain::enroll`.
//!
//! P-ENROLL-02: enrolling never ends on what time can fix — a pending approval, a busy Grid (429,
//! 5xx, an HTML error page) or an unreachable one makes the Brain ask again; only a refusal ends it,
//! with nothing cached.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ed25519_dalek::SigningKey;
use noesis_brain::clock::{follow_step, GRID_ERROR_WAIT};
use noesis_brain::enroll::{self, Outcome, PqBind, Registration};
use noesis_brain::suite::kem::KemKey;
use noesis_brain::suite::pq::PqKey;
use noesis_brain::json::{dumps_compact, Value};

use crate::activity::{Activity, Kind};
use crate::brain::Brain;
use crate::grid_tools::{GridCaller, Request};
use crate::hooks::BoxFuture;

pub mod genesis_duty;

pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

pub fn key_path(data_dir: &Path) -> PathBuf {
    data_dir.join(enroll::KEY_FILENAME)
}

/// `load_or_create_brain_key`: the Brain's Ed25519 seed, created on first use (mode 0600, never
/// overwritten). The same file the Python Brain writes, so an owner switching engines keeps it.
pub fn load_or_create_key(data_dir: &Path) -> std::io::Result<SigningKey> {
    let path = key_path(data_dir);
    if path.exists() {
        let bytes = std::fs::read(&path)?;
        let seed: [u8; 32] = bytes.as_slice().try_into().map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, format!("{} is not a 32-byte key", path.display()))
        })?;
        return Ok(enroll::key_from_seed(&seed));
    }
    std::fs::create_dir_all(data_dir)?;
    let mut seed = [0u8; 32];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut seed)?;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
    file.write_all(&seed)?;
    Ok(enroll::key_from_seed(&seed))
}

/// `load_or_create_pq_key` (D-PQC-06): the Brain's ML-DSA-44 token-key seed, created on first use
/// (mode 0600, never overwritten). The same file the Python Brain writes.
pub fn load_or_create_pq_key(data_dir: &Path) -> std::io::Result<PqKey> {
    let path = data_dir.join(enroll::PQ_KEY_FILENAME);
    if path.exists() {
        let bytes = std::fs::read(&path)?;
        let seed: [u8; 32] = bytes.as_slice().try_into().map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, format!("{} is not a 32-byte seed", path.display()))
        })?;
        return Ok(noesis_brain::suite::pq::key_from_seed(&seed));
    }
    std::fs::create_dir_all(data_dir)?;
    let mut seed = [0u8; 32];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut seed)?;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
    file.write_all(&seed)?;
    Ok(noesis_brain::suite::pq::key_from_seed(&seed))
}

/// `bind_pq_key` (D-PQC-06): bind the ML-DSA-44 token key (the same key again is accepted).
/// `Ok(true)`: sign tokens with it; `Ok(false)`: the Grid has no such route (keep Ed25519).
/// Waits while the Grid cannot answer; a refusal ends it.
pub async fn bind_pq_key(
    client: &reqwest::Client,
    grid_url: &str,
    nous_did: &str,
    key: &SigningKey,
    pq_key: &PqKey,
    poll: Duration,
    say: &(dyn Fn(String) + Send + Sync),
) -> Result<bool, Refused> {
    loop {
        let body = enroll::pq_bind_body(nous_did, key, pq_key, now_secs());
        let answer = match post(client, &format!("{grid_url}/api/v1/brain/token/register-pq"), &body).await {
            Ok((status, text)) => enroll::classify_pq_bind(status, &enroll::read_body(&text)),
            Err(unreachable) => PqBind::Wait(unreachable),
        };
        match answer {
            PqBind::Bound => return Ok(true),
            PqBind::Legacy => {
                say("[Brain] The Grid has no ML-DSA token-key route; bearer tokens stay Ed25519".into());
                return Ok(false);
            }
            PqBind::Refused(why) => return Err(Refused(format!("ML-DSA token key refused for {nous_did}: {why}"))),
            PqBind::Wait(why) => {
                say(format!("[Brain] Token-key binding must wait ({why}); trying again in {}s…", poll.as_secs()));
                tokio::time::sleep(poll).await;
            }
        }
    }
}

/// `load_or_create_kem_key` (D-PQC-09): the Brain's ML-KEM-768 seed d || z (64 bytes), created on
/// first use (mode 0600, never overwritten). The same file the Python Brain writes.
pub fn load_or_create_kem_key(data_dir: &Path) -> std::io::Result<KemKey> {
    let path = data_dir.join(enroll::KEM_KEY_FILENAME);
    if path.exists() {
        let bytes = std::fs::read(&path)?;
        let seed: [u8; 64] = bytes.as_slice().try_into().map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, format!("{} is not a 64-byte seed", path.display()))
        })?;
        return Ok(noesis_brain::suite::kem::key_from_seed(&seed));
    }
    std::fs::create_dir_all(data_dir)?;
    let mut seed = [0u8; 64];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut seed)?;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
    file.write_all(&seed)?;
    Ok(noesis_brain::suite::kem::key_from_seed(&seed))
}

/// `bind_kem_key` (D-PQC-09): bind the ML-KEM-768 key (the same key again is accepted), signed by
/// the Ed25519 key and by the ML-DSA token key when that one is bound. `true`: the Grid holds it;
/// `false`: a Grid without the route, or a refusal — said, and the Brain stays classical (unlike the
/// token key, a refused KEM key does not stop it). Waits while the Grid cannot answer.
#[allow(clippy::too_many_arguments)]
pub async fn bind_kem_key(
    client: &reqwest::Client,
    grid_url: &str,
    nous_did: &str,
    key: &SigningKey,
    pq_key: Option<&PqKey>,
    kem_key: &KemKey,
    poll: Duration,
    say: &(dyn Fn(String) + Send + Sync),
) -> bool {
    loop {
        let body = enroll::kem_bind_body(nous_did, key, pq_key, kem_key, now_secs());
        let answer = match post(client, &format!("{grid_url}/api/v1/brain/token/register-kem"), &body).await {
            Ok((status, text)) => enroll::classify_kem_bind(status, &enroll::read_body(&text)),
            Err(unreachable) => PqBind::Wait(unreachable),
        };
        match answer {
            PqBind::Bound => return true,
            PqBind::Legacy => {
                say("[Brain] The Grid has no ML-KEM key route; whispers and P2P stay classical".into());
                return false;
            }
            PqBind::Refused(why) => {
                say(format!("[Brain] ML-KEM key refused for {nous_did} ({why}); whispers and P2P stay classical"));
                return false;
            }
            PqBind::Wait(why) => {
                say(format!("[Brain] KEM-key binding must wait ({why}); trying again in {}s…", poll.as_secs()));
                tokio::time::sleep(poll).await;
            }
        }
    }
}

/// `load_cached_civic_did`.
pub fn load_cached_civic_did(data_dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(data_dir.join(enroll::CIVIC_DID_FILENAME)).ok()?;
    let did = text.trim();
    (!did.is_empty()).then(|| did.to_string())
}

/// The Grid refused enrolment for a reason waiting will not fix (`EnrollmentError`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused(pub String);

fn now_secs() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

async fn post(client: &reqwest::Client, url: &str, body: &Value) -> Result<(i64, String), String> {
    let response = client
        .post(url)
        .header("content-type", "application/json")
        .body(dumps_compact(body).unwrap_or_default())
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await
        .map_err(|e| format!("grid_unreachable ({})", if e.is_timeout() { "ReadTimeout" } else { "ConnectError" }))?;
    let status = i64::from(response.status().as_u16());
    Ok((status, response.text().await.unwrap_or_default()))
}

/// `write_key_code` (D-PQC-07): write the key code (public) where the app reads it; return it.
pub fn write_key_code(data_dir: &Path, key: &SigningKey, pq_key: &PqKey) -> std::io::Result<String> {
    let code = enroll::public_key_code(key, pq_key);
    let path = data_dir.join(enroll::KEY_CODE_FILENAME);
    if std::fs::read_to_string(&path).map(|s| s.trim() != code).unwrap_or(true) {
        std::fs::write(&path, format!("{code}\n"))?;
    }
    Ok(code)
}

/// `enroll`: obtain the Civic-DID and register the Brain key; returns the Civic-DID. Waits
/// (polling every `poll`) while approval is pending or the Grid cannot answer; `say` is told each
/// new reason once (the key code to file, when approval is pending). Caches the Civic-DID only
/// after the token key is registered. With `pq_key` the request carries the hybrid oath (D-PQC-07).
#[allow(clippy::too_many_arguments)]
pub async fn enroll_with(
    client: &reqwest::Client,
    grid_url: &str,
    nous_did: &str,
    data_dir: &Path,
    key: &SigningKey,
    pq_key: Option<&PqKey>,
    poll: Duration,
    say: &(dyn Fn(String) + Send + Sync),
) -> Result<String, Refused> {
    let mut civic_did = load_cached_civic_did(data_dir);
    let mut announced: Vec<String> = Vec::new();
    while civic_did.is_none() {
        let request = match pq_key {
            Some(pq) => enroll::civic_did_request_pq(nous_did, key, pq),
            None => enroll::civic_did_request(nous_did, key),
        };
        let outcome = match post(client, &format!("{grid_url}/api/v1/registry/civic-did/request"), &request).await {
            Ok((status, text)) => enroll::classify(status, &enroll::read_body(&text)),
            Err(unreachable) => Outcome::Wait(unreachable),
        };
        match outcome {
            Outcome::Issued(did) => civic_did = Some(did),
            Outcome::Refused(why) => return Err(Refused(format!("civic-did request refused for {nous_did}: {why}"))),
            Outcome::Wait(why) => {
                if !announced.contains(&why) {
                    say(if why == "portal_approval_required" {
                        format!(
                            "[Brain] {nous_did} has no approved registration yet. File one in Nous for Mac \
                             (My Nous → Register a Nous) with this Brain key code: {} — waiting for approval…",
                            pq_key.map_or_else(|| enroll::public_key_x(key), |pq| enroll::public_key_code(key, pq))
                        )
                    } else {
                        format!("[Brain] The Grid cannot answer now ({why}); trying again every {}s…", poll.as_secs())
                    });
                    announced.push(why);
                }
                tokio::time::sleep(poll).await;
            }
        }
    }
    let civic_did = civic_did.expect("set above");
    loop {
        let body = enroll::token_register_body(nous_did, &civic_did, key, now_secs());
        let answer = match post(client, &format!("{grid_url}/api/v1/brain/token/register"), &body).await {
            Ok((status, text)) => enroll::classify_registration(status, &enroll::read_body(&text)),
            Err(unreachable) => Registration::Wait(unreachable),
        };
        match answer {
            Registration::Done => break,
            Registration::Refused(why) => return Err(Refused(why)),
            Registration::Wait(why) => {
                say(format!("[Brain] Token registration must wait ({why}); trying again in {}s…", poll.as_secs()));
                tokio::time::sleep(poll).await;
            }
        }
    }
    let _ = std::fs::write(data_dir.join(enroll::CIVIC_DID_FILENAME), &civic_did);
    Ok(civic_did)
}

/// `TokenManager`: short-lived bearer tokens, replaced one hour before they end. Signed with the
/// ML-DSA-44 token key once the Grid has bound it (D-PQC-06), else with the Ed25519 key.
pub struct TokenManager {
    existence_did: String,
    civic_did: String,
    key: SigningKey,
    pq_key: Option<PqKey>,
    current: Mutex<Option<(String, i64)>>,
    clock: Arc<dyn Fn() -> i64 + Send + Sync>,
}

impl TokenManager {
    #[cfg(test)]
    pub(crate) fn test_identity(existence_did: &str, civic_did: &str) -> Self {
        Self::new(existence_did, civic_did, SigningKey::from_bytes(&[9; 32]))
    }

    pub fn new(existence_did: &str, civic_did: &str, key: SigningKey) -> TokenManager {
        TokenManager::with_clock(existence_did, civic_did, key, Arc::new(now_secs))
    }

    pub fn with_clock(existence_did: &str, civic_did: &str, key: SigningKey, clock: Arc<dyn Fn() -> i64 + Send + Sync>) -> TokenManager {
        TokenManager { existence_did: existence_did.into(), civic_did: civic_did.into(), key, pq_key: None, current: Mutex::new(None), clock }
    }

    /// D-PQC-06: sign tokens with the bound ML-DSA-44 key from now on.
    pub fn with_pq_key(mut self, pq_key: Option<PqKey>) -> TokenManager {
        self.pq_key = pq_key;
        self
    }

    pub fn civic_did(&self) -> &str {
        &self.civic_did
    }

    pub(crate) fn h4_recipient(&self, did: &str) -> Option<(String, [u8; 32])> {
        (self.existence_did == did).then(|| (enroll::public_key_x(&self.key), noesis_brain::hybrid::x25519_secret_of_ed25519(&self.key)))
    }

    /// `get_valid_token`.
    pub fn token(&self) -> String {
        let now = (self.clock)();
        let mut current = self.current.lock().unwrap_or_else(|e| e.into_inner());
        match &*current {
            Some((token, exp)) if !enroll::should_rotate(*exp, now) => token.clone(),
            _ => {
                let (token, exp) = match &self.pq_key {
                    Some(pq) => enroll::bearer_token_pq(&self.existence_did, &self.civic_did, pq, now),
                    None => enroll::bearer_token(&self.existence_did, &self.civic_did, &self.key, now),
                };
                *current = Some((token.clone(), exp));
                token
            }
        }
    }
}

/// The Nous API relay's HTTP caller: the Nous's own Grid, the Nous's own token (P-CHATCTL-01).
pub struct HttpGrid {
    pub(crate) activity: Activity,
    pub base_url: String,
    pub tokens: Arc<TokenManager>,
    pub client: reqwest::Client,
}

fn method_writes(method: &str) -> bool { !matches!(method, "GET" | "HEAD") }

// P-DOING-01. Classify the transport attempt once, even for a batch. No text,
// request payloads, addresses or identities go to the activity snapshot.
fn activity_flags(method: &str, path: &str, body: Option<&Value>) -> (bool, bool) {
    use noesis_brain::json::get;
    let path = path.split('?').next().unwrap_or_default();
    let mut social = path == "/api/v1/grid/relationships/graph"
        || (path.starts_with("/api/v1/nous/") && path.ends_with("/relationships"))
        || path.starts_with("/api/v1/civic/conversation/")
        || matches!(path, "/api/v1/civic/conversation-inbox" | "/api/v1/civic/conversation-inbox/reply"
            | "/api/v1/civic/inbox" | "/api/v1/civic/inbox/ack");
    let mut construction = false;
    if method == "POST" {
        if let Some((_, verb)) = path.strip_prefix("/api/v1/civic/parcels/").and_then(|p| p.split_once('/')) {
            construction = matches!(verb, "build" | "build-from-blueprint" | "interior/extend");
        }
        if let ("/api/v1/brain/actions", Some(Value::Object(fields))) = (path, body) {
            if let Some(Value::List(actions)) = get(fields, "actions") {
                for action in actions {
                    let Value::Object(row) = action else { continue };
                    let Some(Value::Str(verb)) = get(row, "action_type") else { continue };
                    social |= matches!(verb.as_str(), "direct_message" | "speak");
                    construction |= matches!(verb.as_str(), "build" | "build_from_blueprint" | "extend_interior" | "co_build");
                }
            }
        }
    }
    (social, construction)
}

impl GridCaller for HttpGrid {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
        if crate::stage0_policy::refuses(&request.method, &request.path, request.body.as_ref()) {
            return Box::pin(async { Ok((403, format!("{{\"error\": \"{}\"}}", crate::stage0_policy::REFUSED))) });
        }
        let activity = self.activity.clone();
        let url = format!("{}{}", self.base_url.trim_end_matches('/'), request.path);
        let (client, token) = (self.client.clone(), self.tokens.token());
        Box::pin(async move {
            let method = reqwest::Method::from_bytes(request.method.as_bytes()).map_err(|e| e.to_string())?;
            let mut builder = client.request(method, url).bearer_auth(token).timeout(Duration::from_secs(30));
            if !request.query.is_empty() {
                builder = builder.query(&request.query);
            }
            if let Some(body) = &request.body {
                builder = builder.header("content-type", "application/json").body(dumps_compact(body).unwrap_or_default());
            }
            if method_writes(&request.method) && !crate::autonomy::legacy_dispatch_allowed() {
                return Ok((409, "Automation policy changed before dispatch".into()));
            }
            let (social, construction) = activity_flags(&request.method, &request.path, request.body.as_ref());
            let _grid = activity.begin(Kind::Grid);
            let _social = social.then(|| activity.begin(Kind::Social));
            let _construction = construction.then(|| activity.begin(Kind::Construction));
            let response = builder.send().await.map_err(|e| format!("the Grid could not be reached: {e}"))?;
            let status = i64::from(response.status().as_u16());
            Ok((status, response.text().await.unwrap_or_default()))
        })
    }
}

/// Port piece P3a: what a Brain on a Grid holds — the Grid's address, the token manager, and the
/// last Grid tick it has seen (the Grid is the only clock; the Brain never invents a tick).
pub struct GridLink {
    pub(crate) activity: Activity,
    pub base_url: String,
    pub tokens: Arc<TokenManager>,
    pub client: reqwest::Client,
    /// The last Grid tick read from `GET /api/v1/grid/clock`; -1 before the first.
    pub tick: std::sync::atomic::AtomicI64,
    /// The Nous API catalog last read, and when (`GridTools.refresh`, a 600 s TTL).
    pub catalog: Mutex<Option<(std::time::Instant, noesis_brain::json::Value)>>,
    /// The actions a post could not deliver (`GridWireClient._queue`); none until the program opens it.
    pub outbox: std::sync::OnceLock<crate::queue::Outbox>,
    pub(crate) h4_kem: Option<KemKey>,
    pub(crate) h4_inflight: std::sync::atomic::AtomicBool,
}

/// `CATALOG_TTL_SECONDS`.
pub const CATALOG_TTL: Duration = Duration::from_secs(600);

/// `HEARTBEAT_SECONDS`: the presence keep-alive (Phase 41 SLEEP-01).
pub const HEARTBEAT_SECONDS: u64 = 60;

impl GridLink {
    pub fn new(base_url: &str, tokens: Arc<TokenManager>) -> GridLink {
        GridLink { activity: Activity::default(), base_url: base_url.trim_end_matches('/').to_string(), tokens, client: crate::tls::client(), tick: std::sync::atomic::AtomicI64::new(-1), catalog: Mutex::new(None), outbox: std::sync::OnceLock::new(), h4_kem:None,h4_inflight:std::sync::atomic::AtomicBool::new(false) }
    }

    pub fn caller(&self) -> HttpGrid {
        HttpGrid { activity: self.activity.clone(), base_url: self.base_url.clone(), tokens: self.tokens.clone(), client: self.client.clone() }
    }

    /// Authorized projections must reach the joined Grid at the exact approved destination.
    pub(crate) fn restricted_caller(&self) -> Option<HttpGrid> {
        Some(HttpGrid {
            activity: self.activity.clone(),
            base_url: self.base_url.clone(),
            tokens: self.tokens.clone(),
            client: crate::tls::client_builder().redirect(reqwest::redirect::Policy::none()).build().ok()?,
        })
    }

    /// `GridTools.refresh`: the catalog, read again when never read or older than the TTL; a read
    /// that fails keeps the old one (none before the first success).
    pub async fn catalog(&self) -> Option<noesis_brain::json::Value> {
        if let Some((at, c)) = &*self.catalog.lock().unwrap_or_else(|e| e.into_inner()) {
            if at.elapsed() < CATALOG_TTL {
                return Some(c.clone());
            }
        }
        if let Ok((200, text)) = self.get(crate::grid_tools::CATALOG_PATH).await {
            if let Some(v @ noesis_brain::json::Value::Object(_)) = noesis_brain::json::parse(&text) {
                *self.catalog.lock().unwrap_or_else(|e| e.into_inner()) = Some((std::time::Instant::now(), v));
            }
        }
        self.catalog.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|(_, c)| c.clone())
    }

    pub fn tick(&self) -> i64 {
        self.tick.load(std::sync::atomic::Ordering::SeqCst)
    }

    async fn get(&self, path: &str) -> Result<(u16, String), String> {
        let _social = activity_flags("GET", path, None).0.then(|| self.activity.begin(Kind::Social));
        self.get_with_client(&self.client, &format!("{}{path}", self.base_url)).await
    }

    async fn get_with_client(&self, client: &reqwest::Client, url: &str) -> Result<(u16, String), String> {
        let _grid = self.activity.begin(Kind::Grid);
        let response = client
            .get(url)
            .bearer_auth(self.tokens.token())
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = response.status().as_u16();
        Ok((status, response.text().await.unwrap_or_default()))
    }

    /// A GET with the Nous's own token: the status and the body read as JSON (`None` for a body that
    /// is not JSON, or when the Grid cannot be reached).
    pub async fn get_json(&self, path: &str) -> Option<(u16, noesis_brain::json::Value)> {
        let (status, text) = self.get(path).await.ok()?;
        Some((status, noesis_brain::json::parse(&text)?))
    }

    /// An Explorer read sends the same signed Grid request and declines redirects.
    pub(crate) async fn get_explorer_json(&self, path: &'static str) -> Option<(u16, noesis_brain::json::Value)> {
        let (status, text) = self.get_explorer_text(path).await?;
        Some((status, noesis_brain::json::parse(&text)?))
    }

    pub(crate) async fn get_explorer_text(&self, path: &str) -> Option<(u16, String)> {
        let _social = activity_flags("GET", path, None).0.then(|| self.activity.begin(Kind::Social));
        static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
        let client = CLIENT.get_or_init(|| {
            crate::tls::client_builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("the Grid Explorer's TLS client configuration is valid")
        });
        let origin = reqwest::Url::parse(&self.base_url).ok()?.origin().ascii_serialization();
        self.get_with_client(client, &format!("{origin}{path}")).await.ok()
    }

    /// `fetch_parcels` / `fetch_objects`: the list under `key`, empty when the answer is not a 2xx
    /// JSON object holding one.
    pub async fn fetch_list(&self, path: &str, key: &str) -> Vec<noesis_brain::json::Value> {
        use noesis_brain::json::{get, Value};
        let Some((200..=299, Value::Object(body))) = self.get_json(path).await else { return Vec::new() };
        match get(&body, key) {
            Some(Value::List(items)) => items.clone(),
            _ => Vec::new(),
        }
    }

    /// `_fetch_operator_settings`: the owner's settings for this Brain. `Err` stops the start, as
    /// the Python Brain exits when the Grid does not answer 200.
    pub async fn operator_settings(&self) -> Result<noesis_brain::json::Object, String> {
        let path = "/api/v1/operator/me/brain-settings";
        match self.get(path).await {
            Ok((200, text)) => Ok(enroll::read_body(&text)),
            Ok((status, _)) => Err(format!("settings_fetch_failed: http_{status} {}{path}", self.base_url)),
            Err(e) => Err(format!("settings_fetch_failed: {e} {}{path}", self.base_url)),
        }
    }

    /// `post_presence_heartbeat`: keep this Nous present. Errors are said, never raised: the Grid's
    /// grace timer is the safety net.
    pub async fn heartbeat(&self, say: &(dyn Fn(String) + Send + Sync)) {
        let _grid = self.activity.begin(Kind::Grid);
        let sent = self
            .client
            .post(format!("{}/api/v1/civic/presence", self.base_url))
            .bearer_auth(self.tokens.token())
            .header("content-type", "application/json")
            .body("{}")
            .timeout(REQUEST_TIMEOUT)
            .send()
            .await;
        match sent {
            Ok(r) if r.status().is_success() => {}
            Ok(r) => say(format!("[Brain] presence heartbeat non-2xx: status={}", r.status().as_u16())),
            Err(e) => say(format!("[Brain] presence heartbeat error: {e}")),
        }
    }

    /// `_see_places`: where the Nous stands and where it can walk to, from the public roster and
    /// region feeds; a feed that cannot be read counts as empty.
    pub async fn see_places(&self, did: &str) -> Option<noesis_brain::prompts::Places> {
        use noesis_brain::json::{get, Value};
        let roster = self.fetch_list("/api/v1/grid/nous", "nous").await;
        let body = match self.get_json("/api/v1/grid/regions").await {
            Some((200..=299, Value::Object(body))) => body,
            _ => Vec::new(),
        };
        let list = |key: &str| match get(&body, key) {
            Some(Value::List(items)) => items.clone(),
            _ => Vec::new(),
        };
        noesis_brain::prompts::places_from(did, &roster, &list("regions"), &list("connections"))
    }

    /// `post_actions`: actions for the Grid to carry out and audit. Errors are said, never raised. With an
    /// outbox (`queue.rs`) a batch the Grid did not take (a transport error or a 5xx) is kept and sent again
    /// after the next one it takes.
    pub async fn post_actions(&self, tick: i64, actions: Vec<noesis_brain::json::Value>) {
        crate::queue::post_actions(&self.caller(), self.outbox.get(), tick, actions).await;
    }

    /// `post_conversation_reply`: the Nous's answer into a waiting thread; true when the Grid took
    /// it. Never raises, and nothing is queued: the thread is listed again on a later tick.
    pub async fn post_reply(&self, human_did: &str, text: &str) -> bool {
        use noesis_brain::json::Value;
        let body = Value::Object(vec![("human_did".into(), Value::Str(human_did.into())), ("text".into(), Value::Str(text.into()))]);
        let path = "/api/v1/civic/conversation-inbox/reply";
        let request = crate::grid_tools::Request { method: "POST".into(), path: path.into(), query: Vec::new(), body: Some(body) };
        match crate::grid_tools::GridCaller::call(&self.caller(), request).await {
            Ok((status, _)) if (200..300).contains(&status) => true,
            Ok((status, _)) => {
                eprintln!("[Brain] conversation reply rejected: status={status}");
                false
            }
            Err(e) => {
                eprintln!("[Brain] conversation reply error: {e}");
                false
            }
        }
    }

    /// Read the Grid's clock once (`fetch_clock`): its tick, kept as the Brain's, and the wait
    /// before the next look. `None` on any error, a non-2xx answer or an unreadable clock, which
    /// leaves the kept tick as it was.
    pub async fn read_clock(&self) -> Option<(i64, f64)> {
        let (status, text) = self.get("/api/v1/grid/clock").await.ok()?;
        if !(200..300).contains(&status) {
            return None;
        }
        let (tick, wait) = noesis_brain::clock::grid_clock(&enroll::read_body(&text))?;
        self.tick.store(tick, std::sync::atomic::Ordering::SeqCst);
        Some((tick, wait))
    }
}

/// One look at the Grid's clock (`follow_once`): deliver at most one tick to the Brain, after a
/// restart of the Grid starting its cycle markers over. Returns the seconds to wait before the
/// next look. The Python follower also waits 2 s for a socket bridge to deliver first; nothing
/// else delivers ticks to a Rust Brain on a Grid, so there is nothing to wait for.
pub async fn follow_once(brain: &Arc<Brain>, last: &mut Option<i64>, say: &(dyn Fn(String) + Send + Sync)) -> f64 {
    let Some(link) = brain.grid.get() else { return GRID_ERROR_WAIT };
    let clock = link.read_clock().await;
    let before = *last;
    let step = follow_step(last, clock);
    if step.restarted {
        say(format!("[Brain] Grid clock went back ({} -> {}): the Grid restarted; cooldowns reset", before.unwrap_or(-1), link.tick()));
        brain.reset_tick_markers();
    }
    if let Some(tick) = step.deliver {
        if brain.data_dir.is_some() && (before.is_none() || step.restarted) {
            let _=crate::activity_comparison::reset_clock_if_regressed(&brain.lock_ledger(),&brain.did,&format!("grid:{}",brain.grid_name),tick);
        }
        brain.tick(tick).await;
    }
    step.wait
}

/// D-APP-19 ("Nous is local AI engine, always must be chat with user", operator 2026-12-09): joining a Grid
/// runs in the background while the Brain already answers its owner's chat, as a Brain with no Grid does.
/// The steps are the ones the start took before the Brain opened (port piece P3a): the Brain's keys, its
/// Civic-DID (enrolling when it has none), the token and KEM keys, the offline queue and the owner's
/// settings. Waits while the Grid cannot answer (the same lines); a refusal or a key that cannot be read
/// ends joining, said, and the Brain stays local. Only then is the link attached: the Grid's model choice
/// first, then the link (ticks, presence, the Grid's tools in chat). Until then nothing but these join
/// requests reaches the Grid (P-CHATFIRST-02). `true` when the Nous is on the Grid.
pub fn spawn_join(brain: Arc<Brain>, launch: crate::env::Launch, env_model: Option<String>, poll: Duration, say: Arc<dyn Fn(String) + Send + Sync>) -> tokio::task::JoinHandle<bool> {
    tokio::spawn(async move {
        let Some(g) = launch.grid.clone() else { return false };
        let (link, tiers) = match join(&g, &launch.settings, brain.llm.usage.activity.clone(), env_model.as_deref(), poll, say.as_ref()).await {
            Ok(joined) => joined,
            Err(Ended::Refused(why)) => {
                // The line the Mac app reads (BrainExit.swift); the Brain keeps answering chat (P-CHATFIRST-03).
                say(format!("GRID_REFUSED: {why}"));
                return false;
            }
            Err(Ended::Said) => return false,
        };
        if brain.desktop_model {
            if brain.grid.set(link).is_err() {
                return false;
            }
        } else {
            let router = match crate::brain::grid_router(&launch.settings, &tiers, launch.context_tokens) {
                Ok(router) => router,
                Err(why) => {
                    say(format!("[Brain] cannot think with the Grid's models, so it stays off the Grid: {why}"));
                    return false;
                }
            };
            brain.check_automatic_model(&router, env_model.as_deref()).await;
            if !brain.attach_grid(link, router) {
                return false;
            }
        }
        let name = brain.nous.psyche.name.clone();
        spawn_loops(brain, launch.follow_clock, say.clone());
        let ticks = if launch.follow_clock { "it acts on each Grid tick" } else { "no tick (BRAIN_CLOCK_FOLLOW=off)" };
        say(format!("[Brain:{name}] on a Grid: present; {ticks}; it plans, decides, reflects, researches, works on its Works, reads its inbox and votes there; pays its dues and debts and bids on notices; uses its Grid's own tools in a decision and in research; in Stage 0 it does not speak, write to others, answer visitors, add lore, join Groups or handle property"));
        true
    })
}

/// Why joining ended without the Grid: its refusal, or a key on this Mac that cannot be read (already said).
enum Ended {
    Refused(String),
    Said,
}

impl From<Refused> for Ended {
    fn from(Refused(why): Refused) -> Ended {
        Ended::Refused(why)
    }
}

/// The join steps of `spawn_join`, in order: the link and the Grid's model choice, or why they ended.
async fn join(g: &crate::env::GridLaunch, settings: &crate::brain::Settings, activity: Activity, env_model: Option<&str>, poll: Duration, say: &(dyn Fn(String) + Send + Sync)) -> Result<(Arc<GridLink>, [Value; 3]), Ended> {
    let data_dir = settings.data_dir.clone().expect("checked by launch");
    let key = load_or_create_key(&data_dir).map_err(|e| {
        say(format!("[Brain] cannot read or make the Brain key, so it stays off the Grid: {e}"));
        Ended::Said
    })?;
    // D-PQC-07: the ML-DSA-44 token key exists before enrolment — its thumbprint is half of the
    // key code the sponsor files, and the hybrid oath is signed with it.
    let pq_key = load_or_create_pq_key(&data_dir).map_err(|e| {
        say(format!("[Brain] cannot read or create the token key, so it stays off the Grid: {e}"));
        Ended::Said
    })?;
    if let Err(e) = write_key_code(&data_dir, &key, &pq_key) {
        say(format!("[Brain] cannot write the key code: {e}"));
    }
    let client = crate::tls::client();
    let civic_did = match &g.civic_did {
        Some(did) => did.clone(),
        None => enroll_with(&client, &g.url, &settings.did, &data_dir, &key, Some(&pq_key), poll, say).await?,
    };
    // D-PQC-06: bind the ML-DSA-44 token key and sign bearer tokens with it; a Grid without
    // the route keeps Ed25519 tokens.
    let bound = bind_pq_key(&client, &g.url, &settings.did, &key, &pq_key, poll, say).await?;
    // D-PQC-09: bind the ML-KEM-768 key for hybrid whispers and P2P offers; a Grid without the
    // route, or a refusal, keeps them classical (said; joining goes on).
    let h4_kem=match load_or_create_kem_key(&data_dir) {
        Ok(kem_key) => bind_kem_key(&client, &g.url, &settings.did, &key, bound.then_some(&pq_key), &kem_key, poll, say).await.then_some(kem_key),
        Err(e) => {say(format!("[Brain] cannot read or create the ML-KEM key, whispers and P2P stay classical: {e}"));None},
    };
    let tokens = Arc::new(TokenManager::new(&settings.did, &civic_did, key).with_pq_key(bound.then_some(pq_key)));
    let link = Arc::new(GridLink { activity, h4_kem, ..GridLink::new(&g.url, tokens) });
    // PR 9: the offline queue, in the data folder; without one (it will not open) a failed post is dropped, said.
    match crate::queue::WireQueue::open(&data_dir.join(crate::queue::QUEUE_FILE)) {
        Ok(queue) => {
            let _ = link.outbox.set(crate::queue::Outbox::new(queue, &settings.did));
        }
        Err(why) => say(format!("[Brain] the offline queue will not open, a failed post is dropped: {why}")),
    }
    // The owner's settings: asked again while the Grid does not give them (the start used to stop here).
    let operator = loop {
        match link.operator_settings().await {
            Ok(s) => break s,
            Err(why) => {
                say(format!("[Brain] The owner's settings must wait ({why}); trying again in {}s…", poll.as_secs()));
                tokio::time::sleep(poll).await;
            }
        }
    };
    let local_ai = match noesis_brain::json::get(&operator, "local_ai") {
        Some(Value::Object(o)) => o.clone(),
        _ => noesis_brain::json::Object::new(),
    };
    let claude = matches!(settings.llm.provider, crate::brain::Provider::Claude { .. });
    let tiers = enroll::models_for_provider(claude, &local_ai, env_model);
    say(format!("[Brain] on the Grid {} as {civic_did}", g.url));
    Ok((link, tiers))
}

/// The heartbeat and clock loops of a Brain on a Grid (until the process ends). With `deliver`
/// off (`BRAIN_CLOCK_FOLLOW=off`) the clock is still read, for chat, and no tick is delivered.
pub fn spawn_loops(brain: Arc<Brain>, deliver: bool, say: Arc<dyn Fn(String) + Send + Sync>) {
    let Some(link) = brain.grid.get().cloned() else { return };
    if deliver {
        genesis_duty::spawn(&brain, &link, say.clone());
        crate::room_pilot::spawn(brain.clone());
        brain.spawn_genesis_followup();
    }
    let (hb, s1) = (link.clone(), say.clone());
    tokio::spawn(async move {
        loop {
            hb.heartbeat(s1.as_ref()).await;
            tokio::time::sleep(Duration::from_secs(HEARTBEAT_SECONDS)).await;
        }
    });
    tokio::spawn(async move {
        let mut last = None;
        loop {
            let wait = if deliver {
                follow_once(&brain, &mut last, say.as_ref()).await
            } else {
                link.read_clock().await.map_or(GRID_ERROR_WAIT, |(_, wait)| wait)
            };
            tokio::time::sleep(Duration::from_secs_f64(wait)).await;
        }
    });
}

#[cfg(test)]
mod activity_tests {
    use super::*;
    use proptest::prelude::*;

    // P-DOING-01. One transport request can include several actions of one kind.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn activity_routes(id in "[a-zA-Z0-9:_-]{1,48}", actions in prop::collection::vec(0..4u8, 0..12)) {
            for tail in ["build", "build-from-blueprint", "interior/extend"] {
                let path = format!("/api/v1/civic/parcels/{id}/{tail}");
                prop_assert_eq!(activity_flags("POST", &path, None), (false, true));
                prop_assert_eq!(activity_flags("GET", &path, None), (false, false));
            }
            let work = format!("/api/v1/works/{id}/build");
            prop_assert_eq!(activity_flags("POST", &work, None), (false, false));
            let ties = format!("/api/v1/nous/{id}/relationships");
            prop_assert_eq!(activity_flags("GET", &ties, None), (true, false));
            let rows = actions.iter().map(|&i| Value::Object(vec![
                ("action_type".into(), Value::Str(["move","direct_message","build","speak"][i as usize].into())),
                ("text".into(), Value::Str("direct_message build".into())),
            ])).collect();
            let body = Value::Object(vec![("actions".into(), Value::List(rows))]);
            let flags = activity_flags("POST", "/api/v1/brain/actions", Some(&body));
            prop_assert_eq!(flags, (actions.contains(&1) || actions.contains(&3), actions.contains(&2)));
        }
    }
}
