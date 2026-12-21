"""Offline Stage 0 consumer with an installation-wide durable revision mark.

The installer supplies a measured Python artifact and authenticated current Grid proof.
The live activation gate verifies the paired release without signing authority.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TYPE_CHECKING
from collections.abc import Callable

if TYPE_CHECKING:
    from noesis_brain.wire.client import GridWireClient

from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey

_DOMAIN = b"NOESIS-STAGE0-RELEASE-v1\n"
_KEY = bytes.fromhex("82625f4090079fb88cf3cf7cf1d4499675ff847de6f521429b122e22515ac32b")
_LIMIT = 9_007_199_254_740_991
_MAX = 2 * 1024 * 1024
_POLICY = (Path(__file__).parent / "tools/stage0_policy.generated.json").read_bytes()
_PRIVACY = (Path(__file__).parent / "tools/stage0_privacy.generated.json").read_bytes()
_CASES = {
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
}
_TABLE = """CREATE TABLE stage0_release_highwater (singleton INTEGER PRIMARY KEY CHECK (singleton=1), revision INTEGER NOT NULL CHECK (revision>=0 AND revision<=9007199254740991), envelope_sha256 TEXT, CHECK ((revision=0 AND envelope_sha256 IS NULL) OR (revision>0 AND envelope_sha256 IS NOT NULL AND length(envelope_sha256)=64))); INSERT INTO stage0_release_highwater VALUES(1,0,NULL);"""
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


@dataclass(frozen=True)
class ArtifactIdentity:
    sha256: str
    bytes: int

    def wire(self) -> dict[str, Any]:
        return {"sha256": self.sha256, "bytes": self.bytes}


@dataclass(frozen=True)
class ReleaseIdentity:
    git_commit: str
    git_tree: str
    policy_digest: str
    privacy_digest: str
    grid: ArtifactIdentity
    rust: ArtifactIdentity
    python: ArtifactIdentity

    def wire(self) -> dict[str, Any]:
        return {
            "gitCommit": self.git_commit,
            "gitTree": self.git_tree,
            "policyDigest": self.policy_digest,
            "privacyDigest": self.privacy_digest,
            "artifacts": {
                "grid": self.grid.wire(),
                "rust": self.rust.wire(),
                "python": self.python.wire(),
            },
        }


@dataclass(frozen=True)
class GridReleaseProof:
    grid_name: str
    git_commit: str
    git_tree: str
    policy_digest: str
    privacy_digest: str
    artifact: ArtifactIdentity
    revision: int
    envelope_sha256: str


@dataclass(frozen=True)
class TrustedReleaseContext:
    identity: ReleaseIdentity
    measured_python_artifact: ArtifactIdentity
    joined_grid: str
    grid: GridReleaseProof


@dataclass(frozen=True)
class AcceptedRelease:
    revision: int
    envelope_sha256: str


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hex(value: Any, width: int) -> bool:
    return (
        type(value) is str and len(value) == width and re.fullmatch(r"[0-9a-f]+", value) is not None
    )


def _positive(value: Any) -> bool:
    return type(value) is int and 0 < value <= _LIMIT


def _nonempty(value: Any) -> bool:
    return type(value) is str and bool(value.strip()) and len(value.encode("utf-16-le")) <= 4096


def _keys(value: Any, expected: set[str]) -> bool:
    return type(value) is dict and value.keys() == expected


def _canonical(value: Any) -> bytes:
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


_POLICY_DIGEST = _sha(_POLICY)
_PRIVACY_DIGEST = _sha(_PRIVACY)


def _generated(identity: ReleaseIdentity) -> bool:
    artifacts = (identity.grid, identity.rust, identity.python)
    return (
        _hex(identity.git_commit, 40)
        and identity.git_commit != "0" * 40
        and _hex(identity.git_tree, 40)
        and identity.git_tree != "0" * 40
        and identity.policy_digest == _POLICY_DIGEST
        and identity.privacy_digest == _PRIVACY_DIGEST
        and all(_hex(a.sha256, 64) and _positive(a.bytes) for a in artifacts)
        and len({a.sha256 for a in artifacts}) == 3
    )


_POLICY_ROWS = [row for row in json.loads(_POLICY) if row["classification"] == "outside"]
_ACTIONS = {row["executor"]["id"]: row for row in _POLICY_ROWS}


# P-GOALCONSUMER-01: every exact scoped row/case and execution is unique and complete.
def _complete(rows: Any, sources: Any) -> bool:
    if (
        type(rows) is not list
        or len(rows) != 68
        or len(_POLICY_ROWS) != 34
        or len(_ACTIONS) != 34
        or not _keys(sources, {"rust", "python"})
        or not all(_hex(v, 64) for v in sources.values())
    ):
        return False
    identities: set[tuple[str, str]] = set()
    selectors: set[tuple[str, str]] = set()
    runs: set[str] = set()
    for row in rows:
        if not _keys(row, {"binding", "evidence"}):
            return False
        b = row["binding"]
        if not _keys(
            b,
            {
                "runtime",
                "mode",
                "executorId",
                "action",
                "route",
                "schemaHash",
                "handler",
                "role",
                "trigger",
                "deadline",
                "receiptCheck",
            },
        ):
            return False
        runtime, eid = b["runtime"], b["executorId"]
        if (
            type(runtime) is not str
            or runtime not in sources
            or type(eid) is not str
            or eid not in _ACTIONS
            or (runtime, eid) in identities
        ):
            return False
        action = _ACTIONS[eid]
        if (
            b["mode"] != "configured-autonomy"
            or b["action"] != action["name"]
            or b["route"] != action["route"]
            or b["schemaHash"] != action["schemaHash"]
            or not _keys(b["deadline"], {"kind", "source"})
            or not all(
                _nonempty(v)
                for v in (
                    b["handler"],
                    b["role"],
                    b["trigger"],
                    b["receiptCheck"],
                    b["deadline"]["source"],
                )
            )
        ):
            return False
        identities.add((runtime, eid))
        kind = b["deadline"]["kind"]
        if kind not in ("bounded", "not-applicable"):
            return False
        required = _CASES | {"near-deadline" if kind == "bounded" else "no-applicable-deadline"}
        evidence = row["evidence"]
        if type(evidence) is not list or len(evidence) != len(required):
            return False
        artifacts: set[str] = set()
        for e in evidence:
            if not _keys(
                e,
                {
                    "case",
                    "fixture",
                    "sourceDigest",
                    "artifactDigest",
                    "fixtureRunId",
                    "outputDigest",
                },
            ):
                return False
            case, fixture, run = e["case"], e["fixture"], e["fixtureRunId"]
            if (
                type(case) is not str
                or case not in required
                or not _nonempty(fixture)
                or (runtime, fixture) in selectors
                or type(run) is not str
                or not _UUID.fullmatch(run)
                or run in runs
                or e["sourceDigest"] != sources[runtime]
                or not _hex(e["artifactDigest"], 64)
                or not _hex(e["outputDigest"], 64)
            ):
                return False
            required.remove(case)
            selectors.add((runtime, fixture))
            runs.add(run)
            artifacts.add(e["artifactDigest"])
        if required or len(artifacts) != 1:
            return False
    return len(identities) == 68 and len(runs) == 68 * 11


def _verify(
    message: bytes, signature: bytes, trusted: TrustedReleaseContext, key: bytes
) -> AcceptedRelease | None:
    try:
        identity = trusted.identity
        if (
            len(message) > _MAX
            or not message.startswith(_DOMAIN)
            or len(signature) != 64
            or not _generated(identity)
            or not _positive(trusted.measured_python_artifact.bytes)
            or trusted.measured_python_artifact != identity.python
        ):
            return None
        grid = trusted.grid
        if (
            not _nonempty(trusted.joined_grid)
            or grid.grid_name != trusted.joined_grid
            or grid.git_commit != identity.git_commit
            or grid.git_tree != identity.git_tree
            or grid.policy_digest != identity.policy_digest
            or grid.privacy_digest != identity.privacy_digest
            or not _positive(grid.artifact.bytes)
            or grid.artifact != identity.grid
            or not _positive(grid.revision)
        ):
            return None
        digest = _sha(message)
        if grid.envelope_sha256 != digest:
            return None
        VerifyKey(key).verify(message, signature)
        body = message[len(_DOMAIN) :]
        payload = json.loads(body)
        if (
            not _keys(
                payload,
                {
                    "format",
                    "designRevision",
                    "releaseRevision",
                    "gitCommit",
                    "gitTree",
                    "policyDigest",
                    "privacyDigest",
                    "artifacts",
                    "runtimeSources",
                    "executors",
                },
            )
            or type(payload["format"]) is not int
            or payload["format"] != 1
            or type(payload["designRevision"]) is not int
            or payload["designRevision"] != 9
            or not _positive(payload["releaseRevision"])
            or _canonical(payload) != body
        ):
            return None
        # Canonical comparison also avoids Python's bool/int equality for artifact byte counts.
        observed = {k: payload[k] for k in identity.wire()}
        if _canonical(observed) != _canonical(identity.wire()) or not _complete(
            payload["executors"], payload["runtimeSources"]
        ):
            return None
        if grid.revision != payload["releaseRevision"]:
            return None
        return AcceptedRelease(payload["releaseRevision"], digest)
    except (
        BadSignatureError,
        ValueError,
        TypeError,
        UnicodeError,
        RecursionError,
        AttributeError,
        OverflowError,
    ):
        return None


def _connect(path: Path) -> sqlite3.Connection:
    path = path.parent.resolve(strict=True) / path.name
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_mode & 0o077:
        raise ValueError("stage0_state_not_private")
    conn = sqlite3.connect(
        path.absolute().as_uri() + "?mode=rw", uri=True, timeout=5, isolation_level=None
    )
    try:
        conn.execute("PRAGMA synchronous=FULL")
        return conn
    except sqlite3.Error:
        conn.close()
        raise


def initialize_stage0_release_state(path: Path) -> bool:
    """Explicit trusted first-install action. Verification never calls this."""
    try:
        path = path.parent.resolve(strict=True) / path.name
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
        conn = _connect(path)
        try:
            conn.executescript("BEGIN IMMEDIATE;" + _TABLE + "COMMIT;")
        finally:
            conn.close()
        dir_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
        return True
    except (OSError, ValueError, sqlite3.Error):
        return False


# P-GOALCONSUMER-02: the exact same SQLite schema and transaction contract as Rust.
def _record(conn: sqlite3.Connection, candidate: AcceptedRelease) -> AcceptedRelease | None:
    try:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT singleton, revision, envelope_sha256 FROM stage0_release_highwater"
        ).fetchall()
        if len(rows) != 1:
            return None
        singleton, revision, digest = rows[0]
        if (
            type(singleton) is not int
            or singleton != 1
            or type(revision) is not int
            or not (revision == 0 and digest is None or _positive(revision) and _hex(digest, 64))
        ):
            return None
        if (
            candidate.revision < revision
            or candidate.revision == revision
            and candidate.envelope_sha256 != digest
        ):
            return None
        if (
            candidate.revision > revision
            and conn.execute(
                "UPDATE stage0_release_highwater SET revision=?, envelope_sha256=? WHERE singleton=1",
                (candidate.revision, candidate.envelope_sha256),
            ).rowcount
            != 1
        ):
            return None
        if conn.execute(
            "SELECT singleton, revision, envelope_sha256 FROM stage0_release_highwater"
        ).fetchall() != [(1, candidate.revision, candidate.envelope_sha256)]:
            return None
        conn.commit()
        return candidate
    except sqlite3.Error:
        return None
    finally:
        if conn.in_transaction:
            conn.rollback()


def verify_and_record_stage0_release(
    path: Path, message: bytes, signature: bytes, trusted: TrustedReleaseContext
) -> AcceptedRelease | None:
    """Verify the pinned release key and commit a monotonic receipt before returning."""
    accepted = _verify(message, signature, trusted, _KEY)
    if accepted is None:
        return None
    try:
        conn = _connect(path)
        try:
            return _record(conn, accepted)
        finally:
            conn.close()
    except (OSError, ValueError, sqlite3.Error):
        return None


# P-GOALACT-01. The same immediate transaction excludes concurrent release
# changes during a synchronous local scheduler transition.
class _ActiveStage0:
    def __init__(self, state: Path, accepted: AcceptedRelease) -> None:
        self._state = state
        self._accepted = accepted

    def with_current(self, transition: Callable[[], bool]) -> bool | None:
        try:
            conn = _connect(self._state)
            try:
                return self._with_connection(conn, transition)
            finally:
                conn.close()
        except (OSError, ValueError, sqlite3.Error):
            return None


    def _with_connection(self, conn: sqlite3.Connection, transition: Callable[[], bool]) -> bool | None:
        try:
            conn.execute("BEGIN IMMEDIATE")
            rows = conn.execute(
                "SELECT singleton,revision,envelope_sha256 FROM stage0_release_highwater"
            ).fetchall()
            if rows != [(1, self._accepted.revision, self._accepted.envelope_sha256)]:
                return None
            result = transition()
            conn.commit()
            return result
        finally:
            if conn.in_transaction:
                conn.rollback()


async def activate_current_stage0(state: Path, wire: GridWireClient, joined_grid: str) -> _ActiveStage0 | None:
    """Verify the installed runtime and current joined Grid before creating any local gate."""
    import sys
    from noesis_brain.runtime_provenance import measured_current_release, _stable_read

    try:
        measured = measured_current_release()
        if measured is None:
            return None
        provenance = Path(sys.prefix).parent.parent / "provenance"
        message = _stable_read(provenance / "stage0-release.json", _MAX)
        signature = _stable_read(provenance / "stage0-release.sig", 64)
        if not message.startswith(_DOMAIN):
            return None
        VerifyKey(_KEY).verify(message, signature)
        envelope = json.loads(message[len(_DOMAIN):])
        revision = envelope["releaseRevision"]
        proof = await wire.fetch_joined_grid_release_proof(
            joined_grid, measured._identity, revision, _sha(message)
        )
        if proof is None:
            return None
        accepted = verify_and_record_stage0_release(
            state, message, signature, measured.context(joined_grid, proof)
        )
        if accepted is None:
            return None
        active = _ActiveStage0(state.parent.resolve(strict=True) / state.name, accepted)
        return active if active.with_current(lambda: True) else None
    except (OSError, ValueError, KeyError, TypeError, BadSignatureError, sqlite3.Error):
        return None


GRID_PROOF_ROUTE = "/api/v1/brain/stage0-release-proof"
GRID_PROOF_MAX = 4096


def parse_joined_grid_proof(
    body: bytes,
    civic: str,
    challenge: str,
    joined_grid: str,
    expected: ReleaseIdentity,
    revision: int,
    envelope_sha256: str,
) -> GridReleaseProof | None:
    """P-GRIDPROOF-02: only the exact current typed proof may enter the consumer."""
    from noesis_brain.governance.configured_duties import strict_json

    try:
        if (
            len(body) > GRID_PROOF_MAX
            or not _generated(expected)
            or not _positive(revision)
            or not _hex(challenge, 64)
            or not _hex(envelope_sha256, 64)
            or not _nonempty(joined_grid)
        ):
            return None
        w = strict_json(body)
        if not _keys(
            w,
            {
                "proof_version",
                "civic_did",
                "challenge",
                "grid_name",
                "git_commit",
                "git_tree",
                "policy_digest",
                "privacy_digest",
                "artifact",
                "revision",
                "envelope_sha256",
            },
        ):
            return None
        artifact = w["artifact"]
        if (
            type(w["proof_version"]) is not int
            or w["proof_version"] != 1
            or w["civic_did"] != civic
            or w["challenge"] != challenge
            or w["grid_name"] != joined_grid
            or w["git_commit"] != expected.git_commit
            or w["git_tree"] != expected.git_tree
            or w["policy_digest"] != expected.policy_digest
            or w["privacy_digest"] != expected.privacy_digest
            or not _keys(artifact, {"sha256", "bytes"})
            or not _positive(artifact["bytes"])
            or artifact != expected.grid.wire()
            or not _positive(w["revision"])
            or w["revision"] != revision
            or w["envelope_sha256"] != envelope_sha256
        ):
            return None
        return GridReleaseProof(
            w["grid_name"],
            w["git_commit"],
            w["git_tree"],
            w["policy_digest"],
            w["privacy_digest"],
            expected.grid,
            w["revision"],
            w["envelope_sha256"],
        )
    except (TypeError, ValueError, AttributeError, RecursionError):
        return None
