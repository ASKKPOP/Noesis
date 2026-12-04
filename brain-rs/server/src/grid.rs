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
use noesis_brain::enroll::{self, Outcome, Registration};
use noesis_brain::json::{dumps_compact, Value};

use crate::grid_tools::{GridCaller, Request};
use crate::hooks::BoxFuture;

/// The exit status and log line the Mac app reads for a refusal (`EXIT_GRID_REFUSED`).
pub const EXIT_GRID_REFUSED: i32 = 78;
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

/// `enroll`: obtain the Civic-DID and register the Brain key; returns the Civic-DID. Waits
/// (polling every `poll`) while approval is pending or the Grid cannot answer; `say` is told each
/// new reason once (the public key to file, when approval is pending). Caches the Civic-DID only
/// after the token key is registered.
pub async fn enroll_with(
    client: &reqwest::Client,
    grid_url: &str,
    nous_did: &str,
    data_dir: &Path,
    key: &SigningKey,
    poll: Duration,
    say: &(dyn Fn(String) + Send + Sync),
) -> Result<String, Refused> {
    let mut civic_did = load_cached_civic_did(data_dir);
    let mut announced: Vec<String> = Vec::new();
    while civic_did.is_none() {
        let request = enroll::civic_did_request(nous_did, key);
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
                            "[Brain] {nous_did} has no approved registration yet. File one in the Portal \
                             (Account → Register a Nous) with this Brain public key: {} — waiting for approval…",
                            enroll::public_key_x(key)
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

/// `TokenManager`: short-lived EdDSA bearer tokens, replaced one hour before they end.
pub struct TokenManager {
    existence_did: String,
    civic_did: String,
    key: SigningKey,
    current: Mutex<Option<(String, i64)>>,
    clock: Arc<dyn Fn() -> i64 + Send + Sync>,
}

impl TokenManager {
    pub fn new(existence_did: &str, civic_did: &str, key: SigningKey) -> TokenManager {
        TokenManager::with_clock(existence_did, civic_did, key, Arc::new(now_secs))
    }

    pub fn with_clock(existence_did: &str, civic_did: &str, key: SigningKey, clock: Arc<dyn Fn() -> i64 + Send + Sync>) -> TokenManager {
        TokenManager { existence_did: existence_did.into(), civic_did: civic_did.into(), key, current: Mutex::new(None), clock }
    }

    pub fn civic_did(&self) -> &str {
        &self.civic_did
    }

    /// `get_valid_token`.
    pub fn token(&self) -> String {
        let now = (self.clock)();
        let mut current = self.current.lock().unwrap_or_else(|e| e.into_inner());
        match &*current {
            Some((token, exp)) if !enroll::should_rotate(*exp, now) => token.clone(),
            _ => {
                let (token, exp) = enroll::bearer_token(&self.existence_did, &self.civic_did, &self.key, now);
                *current = Some((token.clone(), exp));
                token
            }
        }
    }
}

/// The Nous API relay's HTTP caller: the Nous's own Grid, the Nous's own token (P-CHATCTL-01).
pub struct HttpGrid {
    pub base_url: String,
    pub tokens: Arc<TokenManager>,
    pub client: reqwest::Client,
}

impl GridCaller for HttpGrid {
    fn call(&self, request: Request) -> BoxFuture<Result<(i64, String), String>> {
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
            let response = builder.send().await.map_err(|e| format!("the Grid could not be reached: {e}"))?;
            let status = i64::from(response.status().as_u16());
            Ok((status, response.text().await.unwrap_or_default()))
        })
    }
}
