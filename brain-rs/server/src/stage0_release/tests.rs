use super::*;
use ed25519_dalek::{Signer, SigningKey};
use proptest::prelude::*;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vector {
    seed_hex: String,
    public_key_hex: String,
    signature_hex: String,
    message_sha256: String,
    identity: ReleaseIdentity,
    message: String,
}
fn vector() -> &'static Vector {
    static V: OnceLock<Vector> = OnceLock::new();
    V.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../../verification/fixtures/stage0-release-attestation-v1.json"
        ))
        .unwrap()
    })
}
fn unhex(s: &str) -> Vec<u8> {
    s.as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
        .collect()
}
fn public() -> [u8; 32] {
    unhex(&vector().public_key_hex).try_into().unwrap()
}
fn context(message: &[u8], revision: u64) -> TrustedReleaseContext {
    let identity = vector().identity.clone();
    let grid = GridReleaseProof {
        grid_name: "genesis".into(),
        git_commit: identity.git_commit.clone(),
        git_tree: identity.git_tree.clone(),
        policy_digest: identity.policy_digest.clone(),
        privacy_digest: identity.privacy_digest.clone(),
        artifact: identity.artifacts.grid.clone(),
        revision,
        envelope_sha256: sha(message),
    };
    TrustedReleaseContext {
        measured_rust_artifact: identity.artifacts.rust.clone(),
        identity,
        joined_grid: "genesis".into(),
        grid,
    }
}
fn signed(mut value: Value) -> (Vec<u8>, Vec<u8>) {
    value.sort_all_objects();
    let bytes = [DOMAIN, &serde_json::to_vec(&value).unwrap()].concat();
    let key = SigningKey::from_bytes(&unhex(&vector().seed_hex).try_into().unwrap());
    let signature = key.sign(&bytes).to_bytes().to_vec();
    (bytes, signature)
}
fn payload() -> Value {
    serde_json::from_slice(&vector().message.as_bytes()[DOMAIN.len()..]).unwrap()
}
fn envelope() -> &'static Envelope {
    static E: OnceLock<Envelope> = OnceLock::new();
    E.get_or_init(|| serde_json::from_value(payload()).unwrap())
}
fn accept(
    path: &Path,
    bytes: &[u8],
    sig: &[u8],
    ctx: &TrustedReleaseContext,
) -> Option<AcceptedRelease> {
    record(&mut connect(path)?, verify(bytes, sig, ctx, &public())?)
}

#[test]
fn cross_runtime_vector_matches_signature_and_canonical_bytes() {
    let v = vector();
    let bytes = v.message.as_bytes();
    let sig = unhex(&v.signature_hex);
    let ctx = context(bytes, 2);
    assert_eq!(sha(bytes), v.message_sha256);
    assert_eq!(verify(bytes, &sig, &ctx, &public()).unwrap().revision, 2);
    let regenerated = signed(payload());
    assert_eq!(regenerated, (bytes.to_vec(), sig.clone()));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("release.sqlite");
    assert!(verify_and_record_stage0_release(&path, bytes, &sig, &ctx).is_none());
    assert!(!path.exists());
    assert!(accept(&path, bytes, &sig, &ctx).is_none());
    assert!(!path.exists());
    initialize(&path).unwrap();
    assert!(!initialize_stage0_release_state(&path));
    let mark = accept(&path, bytes, &sig, &ctx).unwrap();
    assert_eq!(accept(&path, bytes, &sig, &ctx), Some(mark.clone()));
    let mut older = payload();
    older["releaseRevision"] = 1.into();
    let (old, old_sig) = signed(older);
    assert!(accept(&path, &old, &old_sig, &context(&old, 1)).is_none());
    let mut equiv = payload();
    equiv["executors"][0]["binding"]["handler"] = "changed".into();
    let (changed, changed_sig) = signed(equiv);
    assert!(accept(&path, &changed, &changed_sig, &context(&changed, 2)).is_none());
    let mut newer = payload();
    newer["releaseRevision"] = 3.into();
    let (next, next_sig) = signed(newer);
    assert_eq!(
        accept(&path, &next, &next_sig, &context(&next, 3))
            .unwrap()
            .revision,
        3
    );
    assert!(accept(&path, bytes, &sig, &ctx).is_none());
    // Missing or corrupt state is never silently bootstrapped by acceptance.
    let lost = dir.path().join("missing.sqlite");
    assert!(accept(&lost, bytes, &sig, &ctx).is_none());
    let corrupt = dir.path().join("corrupt.sqlite");
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&corrupt)
        .unwrap();
    assert!(accept(&corrupt, bytes, &sig, &ctx).is_none());
    assert!(!initialize_stage0_release_state(&corrupt));
}

#[test]
fn concurrent_disk_revisions_and_corrupt_row_hold() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("shared.sqlite");
    initialize(&path).unwrap();
    let make = |revision| AcceptedRelease {
        revision,
        envelope_sha256: sha(&[revision as u8]),
    };
    std::thread::scope(|s| {
        for revision in [2, 1, 3, 2] {
            let p = &path;
            s.spawn(move || {
                let _ = record(&mut connect(p).unwrap(), make(revision));
            });
        }
    });
    let mut c = connect(&path).unwrap();
    assert!(record(&mut c, make(2)).is_none());
    assert_eq!(record(&mut c, make(3)), Some(make(3)));
    c.execute(
        "UPDATE stage0_release_highwater SET envelope_sha256=?",
        ["x".repeat(64)],
    )
    .unwrap();
    assert!(record(&mut c, make(4)).is_none());
    let second = dir.path().join("trigger.sqlite");
    assert!(initialize_stage0_release_state(&second));
    let mut c = connect(&second).unwrap();
    c.execute_batch("CREATE TRIGGER corrupt AFTER UPDATE ON stage0_release_highwater BEGIN UPDATE stage0_release_highwater SET revision=0,envelope_sha256=NULL; END;").unwrap();
    assert!(record(&mut c, make(4)).is_none());
    assert_eq!(
        c.query_row("SELECT revision FROM stage0_release_highwater", [], |r| r
            .get::<_, i64>(
            0
        ))
        .unwrap(),
        0
    );
}

fn cases() -> u32 {
    std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1000)
}
proptest! {
    #![proptest_config(ProptestConfig {cases:cases(),..ProptestConfig::default()})]
    // P-GOALCONSUMER-01: exercise the real complete-evidence validator for independently selected malformed rows/cases.
    #[test]
    fn generated_rejects_missing_mixed_reused_evidence(row in 0usize..68,case in 0usize..11,kind in 0u8..8){
        let mut e=envelope().clone();
        match kind{
            0=>{e.executors.remove(row);},
            1=>e.executors[row]=e.executors[(row+1)%68].clone(),
            2=>{e.executors[row].evidence.remove(case);},
            3=>e.executors[row].evidence[case].fixture_run_id=e.executors[(row+1)%68].evidence[case].fixture_run_id.clone(),
            4=>e.executors[row].evidence[case].source_digest="a".repeat(64),
            5=>e.executors[row].binding.route="different".into(),
            6=>e.executors[row].evidence[case].artifact_digest="f".repeat(64),
            _=>e.executors[row].evidence[case].fixture=e.executors[row].evidence[(case+1)%11].fixture.clone(),
        }
        prop_assert!(complete(&e).is_none());
    }
    #[test]
    fn generated_exact_current_runtime_and_grid_proof(kind in 0u8..14){
        let v=vector();let bytes=v.message.as_bytes();let mut sig=unhex(&v.signature_hex);let mut ctx=context(bytes,2);
        match kind{
            0=>{},1=>ctx.measured_rust_artifact.bytes+=1,2=>ctx.grid.artifact.sha256="d".repeat(64),3=>ctx.grid.grid_name="other".into(),
            4=>ctx.grid.git_commit="4".repeat(40),5=>ctx.grid.git_tree="5".repeat(40),6=>ctx.grid.policy_digest="6".repeat(64),
            7=>ctx.grid.privacy_digest="7".repeat(64),8=>ctx.grid.envelope_sha256="8".repeat(64),9=>ctx.grid.revision=1,
            10=>ctx.identity.artifacts.python.bytes+=1,11=>ctx.identity.policy_digest="0".repeat(64),12=>sig[0]^=1,_=>ctx.joined_grid.clear(),
        }
        prop_assert_eq!(verify(bytes,&sig,&ctx,&public()).is_some(),kind==0);
    }
    // P-GOALACT-01: a cached earlier activation cannot perform its local transition.
    #[test]
    fn generated_activation_matches_current_mark(steps in prop::collection::vec((1u64..8,0u8..4),1..7)) {
        let mut connection=Connection::open_in_memory().unwrap();
        connection.execute_batch(TABLE).unwrap();
        let mut seals=Vec::new();
        let mut current=None;
        for (revision,value) in steps {
            let candidate=AcceptedRelease{revision,envelope_sha256:sha(&[value])};
            if let Some(accepted)=record(&mut connection,candidate) {
                current=Some(accepted.clone());
                seals.push(ActiveStage0{state:PathBuf::new(),accepted});
            }
            for seal in &seals {
                let mut effects=0;
                let result=seal.with_connection(&mut connection,||{effects+=1;true});
                let expected=current.as_ref()==Some(&seal.accepted);
                prop_assert_eq!(result.is_some(),expected);
                prop_assert_eq!(effects,usize::from(expected));
            }
        }
    }
    // P-GOALCONSUMER-02: use the same SQLite immediate transaction as durable production state.
    #[test]
    fn generated_sqlite_sequences_never_rewind(steps in prop::collection::vec((1u64..8,0u8..4),1..7)){
        let mut c=Connection::open_in_memory().unwrap();c.execute_batch(TABLE).unwrap();
        let mut revision=0;let mut digest=None;
        for (next,value) in steps{let cand=AcceptedRelease{revision:next,envelope_sha256:sha(&[value])};
            let allowed=next>revision||next==revision&&digest.as_deref()==Some(cand.envelope_sha256.as_str());
            prop_assert_eq!(record(&mut c,cand.clone()).is_some(),allowed);
            if allowed{revision=next;digest=Some(cand.envelope_sha256);}
            let stored:(u64,Option<String>)=c.query_row("SELECT revision,envelope_sha256 FROM stage0_release_highwater",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
            prop_assert_eq!(stored,(revision,digest.clone()));
        }
    }
}

const PROOF_CIVIC: &str = "did:civic:noesis:proof-fixture";
fn proof_body(challenge: &str) -> Value {
    let v = vector();
    let i = &v.identity;
    serde_json::json!({"proof_version":1,"civic_did":PROOF_CIVIC,"challenge":challenge,"grid_name":"genesis","git_commit":i.git_commit,"git_tree":i.git_tree,"policy_digest":i.policy_digest,"privacy_digest":i.privacy_digest,"artifact":i.artifacts.grid,"revision":2,"envelope_sha256":v.message_sha256})
}
fn parse_proof(body: &[u8], challenge: &str) -> Option<GridReleaseProof> {
    parse_joined_grid_proof(
        body,
        PROOF_CIVIC,
        challenge,
        "genesis",
        &vector().identity,
        2,
        &vector().message_sha256,
    )
}

proptest! {
    #![proptest_config(ProptestConfig {cases:cases(),..ProptestConfig::default()})]
    // P-GRIDPROOF-02: exact fresh expected proof projection with no unknown fields.
    #[test]
    fn generated_joined_proof_rejects_changed_identity(kind in 0u8..14,nonce in any::<u64>()){
        let challenge=sha(&nonce.to_le_bytes());let mut body=proof_body(&challenge);
        match kind{
            0=>{},1=>body["civic_did"]="other".into(),2=>body["challenge"]="0".repeat(64).into(),3=>body["grid_name"]="other".into(),
            4=>body["git_commit"]="1".repeat(39).into(),5=>body["git_tree"]="0".repeat(40).into(),6=>body["policy_digest"]="0".repeat(64).into(),7=>body["privacy_digest"]="0".repeat(64).into(),
            8=>body["artifact"]["sha256"]="a".repeat(64).into(),9=>body["artifact"]["bytes"]=0.into(),10=>body["revision"]=1.into(),11=>body["envelope_sha256"]="0".repeat(64).into(),12=>body["unexpected"]=true.into(),_=>body["proof_version"]=2.into(),
        }
        prop_assert_eq!(parse_proof(&serde_json::to_vec(&body).unwrap(),&challenge).is_some(),kind==0);
    }
}

#[tokio::test]
async fn joined_proof_transport_refuses_redirects_and_preserves_exact_bearer_challenge() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let challenge = "c".repeat(64);
    assert!(joined_https_origin("http://127.0.0.1").is_none());
    assert!(joined_https_origin("https://example.com/foreign").is_none());
    assert!(joined_https_origin("https://user@example.com").is_none());
    assert_eq!(
        joined_https_origin("https://example.com"),
        Some("https://example.com".into())
    );
    let mut duplicate = serde_json::to_string(&proof_body(&challenge)).unwrap();
    duplicate = duplicate.replace(
        "\"proof_version\":1",
        "\"proof_version\":1,\"proof_version\":1",
    );
    assert!(parse_proof(duplicate.as_bytes(), &challenge).is_none());
    for redirect in [false, true] {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let origin2 = origin.clone();
        let challenge2 = challenge.clone();
        let body = serde_json::to_string(&proof_body(&challenge)).unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            let mut part = [0u8; 1024];
            while !request.ends_with(b"\r\n\r\n") {
                let count = stream.read(&mut part).await.unwrap();
                assert!(count > 0);
                request.extend_from_slice(&part[..count]);
                assert!(request.len() < 8192);
            }
            let req = std::str::from_utf8(&request).unwrap();
            assert!(req.starts_with(&format!(
                "GET {GRID_PROOF_ROUTE}?challenge={challenge2} HTTP/1.1\r\n"
            )));
            assert!(req.contains("authorization: Bearer synthetic-token\r\n"));
            let response = if redirect {
                format!("HTTP/1.1 302 Found\r\nLocation: {origin2}/foreign\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
            };
            stream.write_all(response.as_bytes()).await.unwrap();
            drop(stream);
            assert!(
                tokio::time::timeout(Duration::from_millis(150), listener.accept())
                    .await
                    .is_err()
            );
        });
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .unwrap();
        let result = read_proof_response(&client, &origin, "synthetic-token", &challenge).await;
        if redirect {
            assert!(result.is_none());
        } else {
            assert!(parse_proof(&result.unwrap(), &challenge).is_some());
        }
        server.await.unwrap();
    }
}
