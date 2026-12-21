"""P-GOALCONSUMER-01/02: synthetic vectors only, never release authority."""

import copy
import hashlib
import json
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

from hypothesis import given, settings, strategies as st
from nacl.signing import SigningKey

from noesis_brain import stage0_release as release

VECTOR = json.loads(
    (
        Path(__file__).parents[2] / "verification/fixtures/stage0-release-attestation-v1.json"
    ).read_text()
)
MESSAGE = VECTOR["message"].encode()
SIGNATURE = bytes.fromhex(VECTOR["signatureHex"])
KEY = bytes.fromhex(VECTOR["publicKeyHex"])
PAYLOAD = json.loads(MESSAGE[len(release._DOMAIN) :])
IDENTITY = VECTOR["identity"]
ARTS = {
    name: release.ArtifactIdentity(**artifact) for name, artifact in IDENTITY["artifacts"].items()
}
PAIR = release.ReleaseIdentity(
    IDENTITY["gitCommit"],
    IDENTITY["gitTree"],
    IDENTITY["policyDigest"],
    IDENTITY["privacyDigest"],
    ARTS["grid"],
    ARTS["rust"],
    ARTS["python"],
)
CONFIG = settings(
    max_examples=int(os.environ.get("PBT_CASES", "1000")), deadline=None, database=None
)


def context(message=MESSAGE, revision=2):
    return release.TrustedReleaseContext(
        PAIR,
        PAIR.python,
        "genesis",
        release.GridReleaseProof(
            "genesis",
            PAIR.git_commit,
            PAIR.git_tree,
            PAIR.policy_digest,
            PAIR.privacy_digest,
            PAIR.grid,
            revision,
            hashlib.sha256(message).hexdigest(),
        ),
    )


def sign(payload):
    message = release._DOMAIN + release._canonical(payload)
    return message, SigningKey(bytes.fromhex(VECTOR["seedHex"])).sign(message).signature


def accept(path, message, signature, trusted):
    candidate = release._verify(message, signature, trusted, KEY)
    if not candidate:
        return None
    try:
        conn = release._connect(path)
        try:
            return release._record(conn, candidate)
        finally:
            conn.close()
    except (OSError, ValueError, sqlite3.Error):
        return None


def test_cross_runtime_signed_sample_and_restart(tmp_path):
    assert hashlib.sha256(MESSAGE).hexdigest() == VECTOR["messageSha256"]
    assert sign(PAYLOAD) == (MESSAGE, SIGNATURE)
    assert release._verify(MESSAGE, SIGNATURE, context(), KEY).revision == 2
    path = tmp_path / "stage0.sqlite"
    assert release.verify_and_record_stage0_release(path, MESSAGE, SIGNATURE, context()) is None
    assert not path.exists()
    assert accept(path, MESSAGE, SIGNATURE, context()) is None
    assert not path.exists()
    assert release.initialize_stage0_release_state(path)
    assert not release.initialize_stage0_release_state(path)
    accepted = accept(path, MESSAGE, SIGNATURE, context())
    assert accepted == release.AcceptedRelease(2, VECTOR["messageSha256"])
    assert accept(path, MESSAGE, SIGNATURE, context()) == accepted
    old, sig = sign(dict(PAYLOAD, releaseRevision=1))
    assert accept(path, old, sig, context(old, 1)) is None
    altered = copy.deepcopy(PAYLOAD)
    altered["executors"][0]["binding"]["handler"] = "changed"
    changed, sig = sign(altered)
    assert accept(path, changed, sig, context(changed)) is None
    newer, sig = sign(dict(PAYLOAD, releaseRevision=3))
    assert accept(path, newer, sig, context(newer, 3)).revision == 3
    assert accept(path, MESSAGE, SIGNATURE, context()) is None
    corrupt = tmp_path / "corrupt.sqlite"
    corrupt.touch(mode=0o600)
    assert accept(corrupt, MESSAGE, SIGNATURE, context()) is None
    assert not release.initialize_stage0_release_state(corrupt)


def test_concurrent_disk_state_corruption_and_noncanonical(tmp_path):
    path = tmp_path / "shared.sqlite"
    assert release.initialize_stage0_release_state(path)

    def candidate(rev):
        return release.AcceptedRelease(rev, hashlib.sha256(bytes([rev])).hexdigest())

    def record(rev):
        conn = release._connect(path)
        try:
            return release._record(conn, candidate(rev))
        finally:
            conn.close()

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(record, [2, 1, 3, 2]))
    assert record(3) == candidate(3)
    assert record(2) is None
    conn = release._connect(path)
    try:
        conn.execute("UPDATE stage0_release_highwater SET envelope_sha256=?", ("x" * 64,))
        assert release._record(conn, candidate(4)) is None
    finally:
        conn.close()
    second = tmp_path / "trigger.sqlite"
    assert release.initialize_stage0_release_state(second)
    con = release._connect(second)
    try:
        con.executescript(
            "CREATE TRIGGER corrupt AFTER UPDATE ON stage0_release_highwater BEGIN UPDATE stage0_release_highwater SET revision=0,envelope_sha256=NULL; END;"
        )
        assert release._record(con, candidate(4)) is None
        assert con.execute("SELECT revision FROM stage0_release_highwater").fetchone() == (0,)
    finally:
        con.close()
    key = SigningKey(bytes.fromhex(VECTOR["seedHex"]))
    duplicate = MESSAGE.replace(b'"format":1', b'"format":1,"format":1')
    assert (
        release._verify(duplicate, key.sign(duplicate).signature, context(duplicate), KEY) is None
    )
    assert (
        release._verify(
            MESSAGE + b"\n", key.sign(MESSAGE + b"\n").signature, context(MESSAGE + b"\n"), KEY
        )
        is None
    )


# P-GOALCONSUMER-01: real shared evidence validator, generated row and case damage.
@CONFIG
@given(st.integers(0, 67), st.integers(0, 10), st.integers(0, 7), st.integers(0, 2**63 - 1))
def test_generated_rejects_missing_mixed_reused_evidence(row, case, kind, nonce):
    rows = list(PAYLOAD["executors"])
    current = copy.deepcopy(rows[row])
    rows[row] = current
    evidence = current["evidence"]
    if kind == 0:
        rows.pop(row)
    elif kind == 1:
        rows[row] = rows[(row + 1) % 68]
    elif kind == 2:
        evidence.pop(case)
    elif kind == 3:
        evidence[case]["fixtureRunId"] = rows[(row + 1) % 68]["evidence"][case]["fixtureRunId"]
    elif kind == 4:
        evidence[case]["sourceDigest"] = hashlib.sha256(str(nonce).encode()).hexdigest()
    elif kind == 5:
        current["binding"]["route"] = f"different-{nonce}"
    elif kind == 6:
        evidence[case]["artifactDigest"] = hashlib.sha256(str(nonce).encode()).hexdigest()
    else:
        evidence[case]["fixture"] = evidence[(case + 1) % 11]["fixture"]
    assert not release._complete(rows, PAYLOAD["runtimeSources"])


@CONFIG
@given(st.integers(0, 13), st.integers(0, 2**63 - 1))
def test_generated_exact_runtime_and_grid_proof(kind, nonce):
    ctx = context()
    sig = SIGNATURE
    wrong = hashlib.sha256(str(nonce).encode()).hexdigest()
    if kind == 1:
        ctx = replace(
            ctx, measured_python_artifact=replace(PAIR.python, bytes=PAIR.python.bytes + 1)
        )
    elif kind == 2:
        ctx = replace(ctx, grid=replace(ctx.grid, artifact=replace(PAIR.grid, sha256=wrong)))
    elif kind == 3:
        ctx = replace(ctx, grid=replace(ctx.grid, grid_name=f"other-{nonce}"))
    elif kind == 4:
        ctx = replace(ctx, grid=replace(ctx.grid, git_commit=wrong[:40]))
    elif kind == 5:
        ctx = replace(ctx, grid=replace(ctx.grid, git_tree=wrong[:40]))
    elif kind == 6:
        ctx = replace(ctx, grid=replace(ctx.grid, policy_digest=wrong))
    elif kind == 7:
        ctx = replace(ctx, grid=replace(ctx.grid, privacy_digest=wrong))
    elif kind == 8:
        ctx = replace(ctx, grid=replace(ctx.grid, envelope_sha256=wrong))
    elif kind == 9:
        ctx = replace(ctx, grid=replace(ctx.grid, revision=1))
    elif kind == 10:
        ctx = replace(
            ctx, identity=replace(PAIR, rust=replace(PAIR.rust, bytes=PAIR.rust.bytes + 1))
        )
    elif kind == 11:
        ctx = replace(ctx, identity=replace(PAIR, policy_digest=wrong))
    elif kind == 12:
        sig = bytes([sig[0] ^ 1]) + sig[1:]
    elif kind == 13:
        ctx = replace(ctx, joined_grid="")
    assert (release._verify(MESSAGE, sig, ctx, KEY) is not None) == (kind == 0)


# P-GOALACT-01: a cached earlier activation cannot produce a new local transition.
@CONFIG
@given(st.lists(st.tuples(st.integers(1, 8), st.binary(min_size=2, max_size=8)), min_size=1, max_size=7))
def test_generated_activation_matches_current_mark(steps):
    conn = sqlite3.connect(":memory:", isolation_level=None)
    try:
        conn.executescript(release._TABLE)
        seals = []
        current = None
        for revision, value in steps:
            candidate = release.AcceptedRelease(revision, hashlib.sha256(value).hexdigest())
            accepted = release._record(conn, candidate)
            if accepted is not None:
                current = accepted
                seals.append(release._ActiveStage0(Path("unused"), accepted))
            for seal in seals:
                effects = []
                result = seal._with_connection(conn, lambda: effects.append(True) or True)
                expected = seal._accepted == current
                assert (result is True) == expected
                assert len(effects) == int(expected)
    finally:
        conn.close()


# P-GOALCONSUMER-02: generated sequences use the exact real SQL transaction code.
@CONFIG
@given(
    st.lists(
        st.tuples(st.integers(1, 8), st.binary(min_size=2, max_size=8)), min_size=1, max_size=7
    )
)
def test_generated_sqlite_sequences_never_rewind(steps):
    conn = sqlite3.connect(":memory:", isolation_level=None)
    try:
        conn.executescript(release._TABLE)
        revision, digest = 0, None
        for next_rev, value in steps:
            cand = release.AcceptedRelease(next_rev, hashlib.sha256(value).hexdigest())
            allowed = next_rev > revision or next_rev == revision and cand.envelope_sha256 == digest
            assert (release._record(conn, cand) is not None) == allowed
            if allowed:
                revision, digest = next_rev, cand.envelope_sha256
            assert conn.execute(
                "SELECT revision,envelope_sha256 FROM stage0_release_highwater"
            ).fetchone() == (revision, digest)
    finally:
        conn.close()


PROOF_CIVIC = "did:civic:noesis:proof-fixture"


def proof_body(challenge):
    return {
        "proof_version": 1,
        "civic_did": PROOF_CIVIC,
        "challenge": challenge,
        "grid_name": "genesis",
        "git_commit": PAIR.git_commit,
        "git_tree": PAIR.git_tree,
        "policy_digest": PAIR.policy_digest,
        "privacy_digest": PAIR.privacy_digest,
        "artifact": PAIR.grid.wire(),
        "revision": 2,
        "envelope_sha256": VECTOR["messageSha256"],
    }


# P-GRIDPROOF-02: exact caller, challenge, installed pair, no extra fields.
@CONFIG
@given(st.integers(0, 13), st.integers(0, 2**63 - 1))
def test_generated_joined_proof_rejects_changed_identity(kind, nonce):
    challenge = hashlib.sha256(str(nonce).encode()).hexdigest()
    body = proof_body(challenge)
    if kind == 1:
        body["civic_did"] = "other"
    elif kind == 2:
        body["challenge"] = "0" * 64
    elif kind == 3:
        body["grid_name"] = "other"
    elif kind == 4:
        body["git_commit"] = "0" * 40
    elif kind == 5:
        body["git_tree"] = "1" * 39
    elif kind == 6:
        body["policy_digest"] = "0" * 64
    elif kind == 7:
        body["privacy_digest"] = "0" * 64
    elif kind == 8:
        body["artifact"]["sha256"] = "a" * 64
    elif kind == 9:
        body["artifact"]["bytes"] = True
    elif kind == 10:
        body["revision"] = 1
    elif kind == 11:
        body["envelope_sha256"] = "0" * 64
    elif kind == 12:
        body["unexpected"] = True
    elif kind == 13:
        body["proof_version"] = True
    result = release.parse_joined_grid_proof(
        json.dumps(body).encode(),
        PROOF_CIVIC,
        challenge,
        "genesis",
        PAIR,
        2,
        VECTOR["messageSha256"],
    )
    assert (result is not None) == (kind == 0)


def test_joined_proof_rejects_duplicate_fields():
    challenge = "c" * 64
    duplicate = json.dumps(proof_body(challenge), separators=(",", ":")).replace(
        '"proof_version":1', '"proof_version":1,"proof_version":1'
    )
    assert (
        release.parse_joined_grid_proof(
            duplicate.encode(), PROOF_CIVIC, challenge, "genesis", PAIR, 2, VECTOR["messageSha256"]
        )
        is None
    )


async def test_joined_proof_transport_refuses_redirects_and_binds_bearer_challenge():
    import httpx
    from noesis_brain.wire.client import GridWireClient

    class Tokens:
        _civic_did = PROOF_CIVIC

        def get_valid_token(self):
            return "synthetic-token"

    for redirect in (False, True):
        requests = []

        def handle(req):
            requests.append(req)
            assert req.url.host == "joined.example"
            assert req.url.path == release.GRID_PROOF_ROUTE
            assert req.headers["authorization"] == "Bearer synthetic-token"
            challenge = req.url.params["challenge"]
            assert len(challenge) == 64
            if redirect:
                return httpx.Response(302, headers={"location": "https://foreign.example/"})
            return httpx.Response(200, json=proof_body(challenge))

        wire = GridWireClient(
            grid_url="https://joined.example",
            token_manager=Tokens(),
            brain_did="did:noesis:nous:proof-fixture",
        )
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(handle), follow_redirects=True
        ) as http:
            wire._independent_client = http
            result = await wire.fetch_joined_grid_release_proof(
                "genesis", PAIR, 2, VECTOR["messageSha256"]
            )
            assert (result is not None) == (not redirect)
        assert len(requests) == 1
