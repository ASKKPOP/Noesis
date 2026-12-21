//! Offline Stage 0 consumer. The installer must supply a measured artifact and authenticated live Grid proof.
//! The live activation gate verifies the pair; it has no release signing capability.
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{params, Connection, OpenFlags, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};

const DOMAIN: &[u8] = b"NOESIS-STAGE0-RELEASE-v1\n";
const MAX: usize = 2 * 1024 * 1024;
const LIMIT: u64 = 9_007_199_254_740_991;
const KEY: [u8; 32] = [
    0x82, 0x62, 0x5f, 0x40, 0x90, 0x07, 0x9f, 0xb8, 0x8c, 0xf3, 0xcf, 0x7c, 0xf1, 0xd4, 0x49, 0x96,
    0x75, 0xff, 0x84, 0x7d, 0xe6, 0xf5, 0x21, 0x42, 0x9b, 0x12, 0x2e, 0x22, 0x51, 0x5a, 0xc3, 0x2b,
];
const POLICY: &[u8] = include_bytes!("stage0_policy.generated.json");
const PRIVACY: &[u8] = include_bytes!("stage0_privacy.generated.json");
const CASES: [&str; 10] = [
    "eligible",
    "wrong-role",
    "unavailable",
    "pause",
    "restart",
    "retry",
    "rollback",
    "alert-delivery",
    "expiry",
    "reconciliation",
];
const TABLE: &str = "CREATE TABLE stage0_release_highwater (singleton INTEGER PRIMARY KEY CHECK (singleton=1), revision INTEGER NOT NULL CHECK (revision>=0 AND revision<=9007199254740991), envelope_sha256 TEXT, CHECK ((revision=0 AND envelope_sha256 IS NULL) OR (revision>0 AND envelope_sha256 IS NOT NULL AND length(envelope_sha256)=64))); INSERT INTO stage0_release_highwater VALUES(1,0,NULL);";

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ArtifactIdentity {
    pub sha256: String,
    pub bytes: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Artifacts {
    pub grid: ArtifactIdentity,
    pub rust: ArtifactIdentity,
    pub python: ArtifactIdentity,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ReleaseIdentity {
    pub git_commit: String,
    pub git_tree: String,
    pub policy_digest: String,
    pub privacy_digest: String,
    pub artifacts: Artifacts,
}
/// Obtained from the authenticated current joined Grid, not supplied by the signed document itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GridReleaseProof {
    pub grid_name: String,
    pub git_commit: String,
    pub git_tree: String,
    pub policy_digest: String,
    pub privacy_digest: String,
    pub artifact: ArtifactIdentity,
    pub revision: u64,
    pub envelope_sha256: String,
}
#[derive(Debug, Clone)]
pub struct TrustedReleaseContext {
    pub identity: ReleaseIdentity,
    pub measured_rust_artifact: ArtifactIdentity,
    pub joined_grid: String,
    pub grid: GridReleaseProof,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcceptedRelease {
    pub revision: u64,
    pub envelope_sha256: String,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Envelope {
    format: u8,
    design_revision: u8,
    release_revision: u64,
    git_commit: String,
    git_tree: String,
    policy_digest: String,
    privacy_digest: String,
    artifacts: Artifacts,
    runtime_sources: Sources,
    executors: Vec<Row>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sources {
    rust: String,
    python: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    binding: Binding,
    evidence: Vec<Evidence>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Binding {
    runtime: String,
    mode: String,
    executor_id: String,
    action: String,
    route: String,
    schema_hash: String,
    handler: String,
    role: String,
    trigger: String,
    deadline: Deadline,
    receipt_check: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Deadline {
    kind: String,
    source: String,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Evidence {
    case: String,
    fixture: String,
    source_digest: String,
    artifact_digest: String,
    fixture_run_id: String,
    output_digest: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PolicyRow {
    name: String,
    route: String,
    schema_hash: String,
    classification: String,
    executor: Option<Executor>,
}
#[derive(Deserialize)]
struct Executor {
    id: String,
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn hash(s: &str) -> bool {
    hex(s, 64)
}
fn git(s: &str) -> bool {
    hex(s, 40) && s.bytes().any(|b| b != b'0')
}
fn uuid(s: &str) -> bool {
    let parts: Vec<_> = s.split('-').collect();
    parts.len() == 5
        && parts.iter().zip([8, 4, 4, 4, 12]).all(|(p, n)| hex(p, n))
        && s.as_bytes()[14] == b'4'
        && matches!(s.as_bytes()[19], b'8' | b'9' | b'a' | b'b')
}
fn nonempty(s: &str) -> bool {
    !s.trim().is_empty() && s.encode_utf16().count() <= 2048
}
fn positive(n: u64) -> bool {
    n > 0 && n <= LIMIT
}
fn policy() -> Option<&'static [PolicyRow]> {
    static ROWS: OnceLock<Option<Vec<PolicyRow>>> = OnceLock::new();
    ROWS.get_or_init(|| serde_json::from_slice(POLICY).ok())
        .as_deref()
}
fn exact_generated(identity: &ReleaseIdentity) -> bool {
    static DIGESTS: OnceLock<(String, String)> = OnceLock::new();
    let (policy_digest, privacy_digest) = DIGESTS.get_or_init(|| (sha(POLICY), sha(PRIVACY)));
    git(&identity.git_commit)
        && git(&identity.git_tree)
        && &identity.policy_digest == policy_digest
        && &identity.privacy_digest == privacy_digest
        && [
            &identity.artifacts.grid,
            &identity.artifacts.rust,
            &identity.artifacts.python,
        ]
        .iter()
        .all(|a| hash(&a.sha256) && positive(a.bytes))
        && HashSet::from([
            &identity.artifacts.grid.sha256,
            &identity.artifacts.rust.sha256,
            &identity.artifacts.python.sha256,
        ])
        .len()
            == 3
}

// P-GOALCONSUMER-01: no partial, duplicate or differently bound evidence qualifies.
fn complete(envelope: &Envelope) -> Option<()> {
    if envelope.executors.len() != 68
        || !hash(&envelope.runtime_sources.rust)
        || !hash(&envelope.runtime_sources.python)
    {
        return None;
    }
    let mut rows = HashMap::new();
    for row in policy()?.iter().filter(|r| r.classification == "outside") {
        if rows.insert(&row.executor.as_ref()?.id, row).is_some() {
            return None;
        }
    }
    if rows.len() != 34 {
        return None;
    }
    let mut identities = HashSet::new();
    let mut runs = HashSet::new();
    let mut selectors = HashSet::new();
    for row in &envelope.executors {
        let b = &row.binding;
        let source = match b.runtime.as_str() {
            "rust" => &envelope.runtime_sources.rust,
            "python" => &envelope.runtime_sources.python,
            _ => return None,
        };
        let action = rows.get(&b.executor_id)?;
        if !identities.insert((&b.runtime, &b.executor_id))
            || b.mode != "configured-autonomy"
            || b.action != action.name
            || b.route != action.route
            || b.schema_hash != action.schema_hash
            || ![
                &b.handler,
                &b.role,
                &b.trigger,
                &b.deadline.source,
                &b.receipt_check,
            ]
            .iter()
            .all(|s| nonempty(s))
        {
            return None;
        }
        let deadline = match b.deadline.kind.as_str() {
            "bounded" => "near-deadline",
            "not-applicable" => "no-applicable-deadline",
            _ => return None,
        };
        let mut required = HashSet::from(CASES);
        required.insert(deadline);
        if row.evidence.len() != required.len() {
            return None;
        }
        let artifact = &row.evidence.first()?.artifact_digest;
        for e in &row.evidence {
            if !required.remove(e.case.as_str())
                || e.source_digest != *source
                || e.artifact_digest != *artifact
                || !hash(&e.artifact_digest)
                || !hash(&e.output_digest)
                || !uuid(&e.fixture_run_id)
                || !runs.insert(&e.fixture_run_id)
                || !nonempty(&e.fixture)
                || !selectors.insert((&b.runtime, &e.fixture))
            {
                return None;
            }
        }
        if !required.is_empty() {
            return None;
        }
    }
    (identities.len() == 68 && runs.len() == 68 * 11).then_some(())
}

fn verify(
    bytes: &[u8],
    signature: &[u8],
    trusted: &TrustedReleaseContext,
    key: &[u8; 32],
) -> Option<AcceptedRelease> {
    if bytes.len() > MAX
        || !bytes.starts_with(DOMAIN)
        || !exact_generated(&trusted.identity)
        || trusted.measured_rust_artifact != trusted.identity.artifacts.rust
    {
        return None;
    }
    let grid = &trusted.grid;
    let expected = &trusted.identity;
    if !nonempty(&trusted.joined_grid)
        || grid.grid_name != trusted.joined_grid
        || grid.git_commit != expected.git_commit
        || grid.git_tree != expected.git_tree
        || grid.policy_digest != expected.policy_digest
        || grid.privacy_digest != expected.privacy_digest
        || grid.artifact != expected.artifacts.grid
        || !positive(grid.revision)
    {
        return None;
    }
    let envelope_sha256 = sha(bytes);
    if grid.envelope_sha256 != envelope_sha256 {
        return None;
    }
    VerifyingKey::from_bytes(key)
        .ok()?
        .verify_strict(bytes, &Signature::from_slice(signature).ok()?)
        .ok()?;
    let body = &bytes[DOMAIN.len()..];
    let mut value: serde_json::Value = serde_json::from_slice(body).ok()?;
    value.sort_all_objects();
    if serde_json::to_vec(&value).ok()? != body {
        return None;
    }
    let payload: Envelope = serde_json::from_value(value).ok()?;
    let identity = ReleaseIdentity {
        git_commit: payload.git_commit.clone(),
        git_tree: payload.git_tree.clone(),
        policy_digest: payload.policy_digest.clone(),
        privacy_digest: payload.privacy_digest.clone(),
        artifacts: payload.artifacts.clone(),
    };
    if payload.format != 1
        || payload.design_revision != 9
        || !positive(payload.release_revision)
        || identity != trusted.identity
    {
        return None;
    }
    complete(&payload)?;
    if grid.revision != payload.release_revision {
        return None;
    }
    Some(AcceptedRelease {
        revision: payload.release_revision,
        envelope_sha256,
    })
}

fn canonical_state_path(path: &Path) -> Option<PathBuf> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    Some(fs::canonicalize(parent).ok()?.join(path.file_name()?))
}
fn connect(path: &Path) -> Option<Connection> {
    let path = canonical_state_path(path)?;
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.permissions().mode() & 0o077 != 0 {
        return None;
    }
    let c = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .ok()?;
    c.busy_timeout(Duration::from_secs(5)).ok()?;
    c.pragma_update(None, "synchronous", "FULL").ok()?;
    Some(c)
}
/// Explicit first-install operation only. Existing, missing-after-install or damaged state is never recreated by verification.
pub fn initialize_stage0_release_state(path: &Path) -> bool {
    initialize(path).is_ok()
}

fn initialize(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let path = canonical_state_path(path).ok_or("state parent unavailable")?;
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)?
        .sync_all()?;
    let mut c = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    c.busy_timeout(Duration::from_secs(5))?;
    c.pragma_update(None, "synchronous", "FULL")?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(TABLE)?;
    tx.commit()?;
    let parent = fs::File::open(
        path.parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new(".")),
    )?;
    use std::os::fd::AsRawFd;
    // SAFETY: `parent` owns the open directory descriptor throughout this fsync(2) call.
    if unsafe { libc::fsync(parent.as_raw_fd()) } != 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
// P-GOALCONSUMER-02: a single transaction serializes both engines against the same installation database.
fn record(c: &mut Connection, candidate: AcceptedRelease) -> Option<AcceptedRelease> {
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .ok()?;
    let (revision, digest) = {
        let mut stmt = tx
            .prepare("SELECT singleton, revision, envelope_sha256 FROM stage0_release_highwater")
            .ok()?;
        let mut rows = stmt.query([]).ok()?;
        let r = rows.next().ok()??;
        let id: i64 = r.get(0).ok()?;
        let revision: u64 = r.get(1).ok()?;
        let digest: Option<String> = r.get(2).ok()?;
        if id != 1
            || rows.next().ok()?.is_some()
            || !(revision == 0 && digest.is_none()
                || positive(revision) && digest.as_deref().is_some_and(hash))
        {
            return None;
        }
        (revision, digest)
    };
    if candidate.revision < revision
        || candidate.revision == revision
            && digest.as_deref() != Some(candidate.envelope_sha256.as_str())
    {
        return None;
    }
    if candidate.revision > revision {
        let changed = tx.execute("UPDATE stage0_release_highwater SET revision=?, envelope_sha256=? WHERE singleton=1",params![candidate.revision,candidate.envelope_sha256]).ok()?;
        if changed != 1 {
            return None;
        }
    }
    let saved: (i64, u64, Option<String>) = tx
        .query_row(
            "SELECT singleton,revision,envelope_sha256 FROM stage0_release_highwater",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok()?;
    if saved
        != (
            1,
            candidate.revision,
            Some(candidate.envelope_sha256.clone()),
        )
        || tx
            .query_row("SELECT COUNT(*) FROM stage0_release_highwater", [], |r| {
                r.get::<_, u64>(0)
            })
            .ok()?
            != 1
    {
        return None;
    }
    tx.commit().ok()?;
    Some(candidate)
}
/// Returns only an atomically persisted, exact signed receipt. A rejection preserves the existing mark.
pub fn verify_and_record_stage0_release(
    path: &Path,
    bytes: &[u8],
    signature: &[u8],
    trusted: &TrustedReleaseContext,
) -> Option<AcceptedRelease> {
    let accepted = verify(bytes, signature, trusted, &KEY)?;
    record(&mut connect(path)?, accepted)
}

/// P-GOALACT-01. A verified activation is scoped to this exact durable receipt. Its
/// fields are private and an older process cannot use it after a newer release wins.
pub(crate) struct ActiveStage0 {
    state: PathBuf,
    accepted: AcceptedRelease,
}
impl ActiveStage0 {
    /// A local scheduler may perform a synchronous transition only while the same
    /// installation mark remains locked. Network effects still need their own current
    /// independent permission and exact Grid receipt checks.
    pub(crate) fn with_current<T>(&self, transition: impl FnOnce() -> T) -> Option<T> {
        let mut connection = connect(&self.state)?;
        self.with_connection(&mut connection, transition)
    }

    fn with_connection<T>(&self, connection: &mut Connection, transition: impl FnOnce() -> T) -> Option<T> {
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).ok()?;
        let saved: (i64, u64, Option<String>) = transaction.query_row(
            "SELECT singleton,revision,envelope_sha256 FROM stage0_release_highwater", [],
            |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
        ).ok()?;
        if saved != (1,self.accepted.revision,Some(self.accepted.envelope_sha256.clone()))
            || transaction.query_row("SELECT COUNT(*) FROM stage0_release_highwater", [], |row| row.get::<_,u64>(0)).ok()? != 1 {
            return None;
        }
        let result = transition();
        transaction.commit().ok()?;
        Some(result)
    }
}

/// Reads signed companion files from the trusted installer provenance location,
/// measures the running executable, and obtains a fresh authenticated Grid proof.
/// No fixture key, caller-supplied digest or missing-state fallback is accepted.
pub(crate) async fn activate_current_stage0(
    state: &Path, link: &crate::grid::GridLink, joined_grid: &str,
) -> Option<ActiveStage0> {
    let measured = runtime_provenance::measured_current_release()?;
    let manifest = PathBuf::from(std::env::var_os("NOESIS_STAGE0_PROVENANCE_FILE")?);
    let bytes = runtime_provenance::read_small(&manifest.with_file_name("stage0-release.json"), MAX as u64)?;
    let signature = runtime_provenance::read_small(&manifest.with_file_name("stage0-release.sig"), 64)?;
    if !bytes.starts_with(DOMAIN) { return None; }
    VerifyingKey::from_bytes(&KEY).ok()?.verify_strict(&bytes, &Signature::from_slice(&signature).ok()?).ok()?;
    let envelope: Envelope = serde_json::from_slice(&bytes[DOMAIN.len()..]).ok()?;
    let proof = fetch_joined_grid_release_proof(link,joined_grid,measured.identity(),envelope.release_revision,&sha(&bytes)).await?;
    let context = measured.context(joined_grid.to_owned(),proof);
    let accepted = verify_and_record_stage0_release(state,&bytes,&signature,&context)?;
    let active = ActiveStage0 { state: canonical_state_path(state)?, accepted };
    active.with_current(|| ())?;
    Some(active)
}

const GRID_PROOF_ROUTE: &str = "/api/v1/brain/stage0-release-proof";
const GRID_PROOF_MAX: usize = 4096;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireGridProof {
    proof_version: u8,
    civic_did: String,
    challenge: String,
    grid_name: String,
    git_commit: String,
    git_tree: String,
    policy_digest: String,
    privacy_digest: String,
    artifact: ArtifactIdentity,
    revision: u64,
    envelope_sha256: String,
}

/// Exact response from the single authenticated joined Grid challenge. This is only a
/// proof input to `verify_and_record_stage0_release`, never a permission or activation.
fn parse_joined_grid_proof(
    body: &[u8],
    civic: &str,
    challenge: &str,
    joined_grid: &str,
    expected: &ReleaseIdentity,
    revision: u64,
    envelope_sha256: &str,
) -> Option<GridReleaseProof> {
    if body.len() > GRID_PROOF_MAX
        || !exact_generated(expected)
        || !positive(revision)
        || !hash(challenge)
        || !hash(envelope_sha256)
        || !nonempty(joined_grid)
    {
        return None;
    }
    let wire: WireGridProof = serde_json::from_slice(body).ok()?;
    if wire.proof_version != 1
        || wire.civic_did != civic
        || wire.challenge != challenge
        || wire.grid_name != joined_grid
        || wire.git_commit != expected.git_commit
        || wire.git_tree != expected.git_tree
        || wire.policy_digest != expected.policy_digest
        || wire.privacy_digest != expected.privacy_digest
        || wire.artifact != expected.artifacts.grid
        || wire.revision != revision
        || wire.envelope_sha256 != envelope_sha256
    {
        return None;
    }
    Some(GridReleaseProof {
        grid_name: wire.grid_name,
        git_commit: wire.git_commit,
        git_tree: wire.git_tree,
        policy_digest: wire.policy_digest,
        privacy_digest: wire.privacy_digest,
        artifact: wire.artifact,
        revision: wire.revision,
        envelope_sha256: wire.envelope_sha256,
    })
}

pub(crate) fn joined_https_origin(base: &str) -> Option<String> {
    let url = reqwest::Url::parse(base).ok()?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

async fn read_proof_response(
    client: &reqwest::Client,
    origin: &str,
    bearer: &str,
    challenge: &str,
) -> Option<Vec<u8>> {
    let mut response = client
        .get(format!("{origin}{GRID_PROOF_ROUTE}"))
        .query(&[("challenge", challenge)])
        .bearer_auth(bearer)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    if response.status().as_u16() != 200
        || response
            .content_length()
            .is_some_and(|n| n > GRID_PROOF_MAX as u64)
    {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if body.len().checked_add(chunk.len())? > GRID_PROOF_MAX {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    Some(body)
}

/// P-GRIDPROOF-02. The trusted installer calls this with the currently joined link,
/// its independently known paired identity and the exact signed envelope hash/revision.
/// No model-supplied URL, redirect, cached claim, or raw response establishes proof.
pub async fn fetch_joined_grid_release_proof(
    link: &crate::grid::GridLink,
    joined_grid: &str,
    expected: &ReleaseIdentity,
    revision: u64,
    envelope_sha256: &str,
) -> Option<GridReleaseProof> {
    if !exact_generated(expected)
        || !positive(revision)
        || !hash(envelope_sha256)
        || !nonempty(joined_grid)
    {
        return None;
    }
    let origin = joined_https_origin(&link.base_url)?;
    let mut random = [0u8; 32];
    std::io::Read::read_exact(&mut fs::File::open("/dev/urandom").ok()?, &mut random).ok()?;
    let challenge = random
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let client = crate::tls::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .ok()?;
    let body = read_proof_response(&client, &origin, &link.tokens.token(), &challenge).await?;
    parse_joined_grid_proof(
        &body,
        link.tokens.civic_did(),
        &challenge,
        joined_grid,
        expected,
        revision,
        envelope_sha256,
    )
}

#[cfg(test)]
mod tests;

pub mod runtime_provenance;
