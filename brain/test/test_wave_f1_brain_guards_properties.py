"""Property & regression tests for Wave-F1 Python Brain Guards:
  - P-SANDBOX-01: Bounded pipe drain caps buffered stdout/stderr in host memory to max_output_bytes.
  - P-SANDBOX-02: Named --init container + timeout -k 1s + docker rm -f cleanup on timeout/cancel.
  - P-FORKIMP-01: DID filename stem preserves ':' -> '_' on valid DIDs and rejects path traversal/bad segments;
                  manifest['nous_existence_did'] syntax guard in importer.py & standalone/factory.py.
  - P-FORKIMP-02: Fork-archive tar extraction rejects non-file/non-dir members (links, FIFOs, devices),
                  extracts with filter="data", and enforces 0o700 on data_dir.
  - P-QUARSKILL-01: QuarantineStore._promote omits created_at/last_used_at so SQLite populates ISO-8601 UTC
                    DEFAULT (datetime('now')); Skill.from_row falls back to UTC epoch on legacy integer ticks;
                    PeerSkillFilter.evaluate validates Skill.validate() before acceptance.
  - P-RPCSOCK-01: RPCServer.start unlinks only S_ISSOCK paths and binds 0o600 sockets; NOUS_NAME is slugified
                  across __main__.py and hermes/factory.py; BRAIN_DATA_DIR (0o700) & WireQueue (0o600) permissions.
  - P-MEMBOUND-01: Bounded file/PDF reads in NotebookProvider, O(1) _EVIDENCE_CHAR_CAP in tools/research.py
                   with exact excerpt_truncated equivalence, and bounded OUTPUT_MAX * 4 pipe drain in hooks/engine.py.

Formal twins:
  - TLA+: verification/tla/WaveF1BrainGuards.tla
  - Lean: verification/lean/Verification/WaveF1BrainGuards.lean
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import os
import random
import socket
import sqlite3
import stat
import sys
import tarfile
import tempfile
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from aiohttp.test_utils import TestClient, TestServer
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.__main__ import create_brain_app
from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.extractor import AAUExtractor
from noesis_brain.aau.types import FetchResult, SourceKind
from noesis_brain.bridge.journal import BridgeJournal
from noesis_brain.bridge.providers.notebook import (
    _MAX_PDF_PAGES,
    NotebookProvider,
    _max_pdf_file_bytes,
)
from noesis_brain.hermes.factory import create_hermes_brain_app
from noesis_brain.hooks.engine import OUTPUT_BYTE_MAX, OUTPUT_MAX, _drain_pipe_bounded, run_command
from noesis_brain.http.server import BrainHttpServer
from noesis_brain.identity import (
    MANIFEST_DID_RE,
    did_safe_stem,
    safe_nous_socket_slug,
    slugify_nous_name,
    validate_manifest_did,
)
from noesis_brain.memory.sqlite_store import MemoryStore
from noesis_brain.memory.stream import MemoryStream
from noesis_brain.rpc.server import RPCServer
from noesis_brain.sandbox.executor import (
    _drain_stream_bounded,
    build_docker_argv,
    run_python,
)
from noesis_brain.sandbox.types import SandboxConfig
from noesis_brain.scheduler.queue import TaskQueue
from noesis_brain.skills.peer_filter import PeerSkillFilter
from noesis_brain.skills.quarantine import QUARANTINE_TICKS, QuarantineStore
from noesis_brain.skills.store import SkillStore
from noesis_brain.skills.types import Skill
from noesis_brain.standalone.factory import create_brain_app_standalone
from noesis_brain.standalone.importer import verify_and_unpack
from noesis_brain.synopsis.store import SynopsisStore
from noesis_brain.telos.ledger import GoalLedger
from noesis_brain.tools.research import _EVIDENCE_CHAR_CAP, _FETCH_CHAR_CAP, build_research_tools
from noesis_brain.wire.queue import WireQueue

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)

pbt = settings(
    max_examples=CASES,
    deadline=None,
    database=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
)

_MINIMAL_CONFIG: dict[str, Any] = {
    "identity": {"name": "Sophia", "archetype": "Philosopher", "birth_date": "2026-04-15"},
    "psyche": {
        "personality": {
            "openness": "high",
            "conscientiousness": "medium",
            "extraversion": "medium",
            "agreeableness": "high",
            "resilience": "medium",
            "ambition": "medium",
        },
        "values": ["truth"],
        "communication_style": "thoughtful",
    },
    "thymos": {"baseline_mood": "neutral", "emotional_intensity": "low"},
    "telos": {"short_term": [], "medium_term": [], "long_term": [], "earn_money": False},
    "llm": {"provider": "ollama", "models": {"primary": "qwen3:4b"}},
}


@pytest.fixture(scope="module", autouse=True)
def _print_seed(pytestconfig: Any) -> None:
    pytestconfig.get_terminal_writer().line(
        f"\n[pbt] wave-f1 brain guards: seed={SEED} cases={CASES}"
    )


# ── P-SANDBOX-01: Bounded pipe drain ──────────────────────────────────────────

@seed(SEED)
@pbt
@given(
    chunks=st.lists(st.binary(min_size=0, max_size=512), max_size=16),
    max_bytes=st.integers(min_value=0, max_value=2048),
)
def test_p_sandbox_01_bounded_stream_drain_caps_memory_and_reaches_eof(
    chunks: list[bytes], max_bytes: int
) -> None:
    """P-SANDBOX-01: _drain_stream_bounded reads to EOF while buffering <= max_bytes."""
    async def _exercise() -> tuple[bytes, bool]:
        reader = asyncio.StreamReader()
        for c in chunks:
            if c:
                reader.feed_data(c)
        reader.feed_eof()
        drained = await _drain_stream_bounded(reader, max_bytes)
        return drained, reader.at_eof()

    loop = asyncio.new_event_loop()
    try:
        out, at_eof = loop.run_until_complete(_exercise())
    finally:
        loop.close()

    expected = b"".join(chunks)[:max_bytes]
    assert at_eof is True
    assert len(out) <= max_bytes
    assert out == expected


# ── P-SANDBOX-02: Docker --init/--name/timeout -k 1s & container cleanup ─────

_valid_cname = st.from_regex(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}", fullmatch=True)
_invalid_cname = st.sampled_from([
    "", "-bad", ".bad", "_bad", "bad name", "bad/name", "bad;rm", "a" * 129, "x\ny"
])


@seed(SEED)
@pbt
@given(
    memory_mb=st.integers(min_value=32, max_value=1024),
    cpu_timeout_s=st.integers(min_value=1, max_value=120),
    pids_limit=st.integers(min_value=16, max_value=512),
    network=st.booleans(),
    cname=st.one_of(st.none(), _valid_cname, _invalid_cname),
)
def test_p_sandbox_02_build_docker_argv_flags_and_name_validation(
    memory_mb: int,
    cpu_timeout_s: int,
    pids_limit: int,
    network: bool,
    cname: str | None,
) -> None:
    """P-SANDBOX-02: build_docker_argv enforces --init, --name validation, and timeout -k 1s."""
    cfg = SandboxConfig(
        memory_mb=memory_mb,
        cpu_timeout_s=cpu_timeout_s,
        pids_limit=pids_limit,
        network=network,
    )
    is_bad = cname is not None and (
        not cname
        or len(cname) > 128
        or not cname[0].isalnum()
        or any(not (ch.isalnum() or ch in "_.-") for ch in cname)
    )
    if is_bad:
        with pytest.raises(ValueError, match="Invalid container_name"):
            build_docker_argv(cfg, container_name=cname)
        return

    argv = build_docker_argv(cfg, container_name=cname)
    assert argv[:5] == ["docker", "run", "--rm", "-i", "--init"]
    if cname is not None:
        idx = argv.index("--name")
        assert argv[idx + 1] == cname
    else:
        assert "--name" not in argv
    t_idx = argv.index("timeout")
    assert argv[t_idx : t_idx + 6] == ["timeout", "-k", "1s", str(cpu_timeout_s), "python", "-"]


@pytest.mark.asyncio
async def test_p_sandbox_02_timeout_and_cancel_force_remove_named_container() -> None:
    """P-SANDBOX-02: On wall-clock timeout or task cancellation, run_python kills local CLI
    AND executes `docker rm -f <container_name>` for the exact container started."""
    recorded_calls: list[tuple[str, ...]] = []
    killed_pids: list[int] = []

    class _FakeRunProc:
        pid = 4242
        returncode: int | None = None

        def __init__(self) -> None:
            self.stdin = None
            self.stdout = asyncio.StreamReader()
            self.stderr = asyncio.StreamReader()
            self._done = asyncio.Event()

        def kill(self) -> None:
            killed_pids.append(self.pid)
            self.returncode = -9
            self.stdout.feed_eof()
            self.stderr.feed_eof()
            self._done.set()

        async def wait(self) -> int:
            await self._done.wait()
            return self.returncode if self.returncode is not None else -9

    class _FakeRmProc:
        returncode = 0

        def kill(self) -> None:
            pass

        async def wait(self) -> int:
            return 0

    async def _fake_exec(*argv: str, **_kwargs: Any) -> Any:
        recorded_calls.append(tuple(argv))
        if argv[:3] == ("docker", "rm", "-f"):
            return _FakeRmProc()
        return _FakeRunProc()

    # 1. Wall-clock timeout path
    with patch("noesis_brain.sandbox.executor.asyncio.create_subprocess_exec", side_effect=_fake_exec):
        res = await run_python("while True: pass", SandboxConfig(wall_timeout_s=0.03, cpu_timeout_s=2))

    assert res.timed_out is True
    assert killed_pids == [4242]
    assert len(recorded_calls) == 2
    run_argv, rm_argv = recorded_calls
    cname = run_argv[run_argv.index("--name") + 1]
    assert rm_argv == ("docker", "rm", "-f", cname)

    # 2. Task cancellation path
    recorded_calls.clear()
    killed_pids.clear()
    with patch("noesis_brain.sandbox.executor.asyncio.create_subprocess_exec", side_effect=_fake_exec):
        task = asyncio.create_task(
            run_python("while True: pass", SandboxConfig(wall_timeout_s=10.0, cpu_timeout_s=8))
        )
        await asyncio.sleep(0.02)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    assert killed_pids == [4242]
    assert len(recorded_calls) == 2
    run_argv2, rm_argv2 = recorded_calls
    cname2 = run_argv2[run_argv2.index("--name") + 1]
    assert rm_argv2 == ("docker", "rm", "-f", cname2)


# ── P-FORKIMP-01: DID stem parity & manifest DID validation ──────────────────

_valid_seg = st.from_regex(r"[a-z0-9][a-z0-9_-]{0,12}", fullmatch=True)
_valid_did = st.builds(
    lambda method, segs: "did:" + method + ":" + ":".join(segs),
    st.from_regex(r"[a-z0-9]{2,8}", fullmatch=True),
    st.lists(_valid_seg, min_size=1, max_size=4),
)
_bad_did = st.sampled_from([
    "../../etc/passwd",
    "did:noesis:../../etc/passwd",
    "did:noesis:nous/evil",
    "did:noesis:nous\\evil",
    "did:noesis:..:june",
    "did:noesis:.hidden",
    "did::june",
    ":noesis:june",
    "did:noesis:",
    "did:noesis:june\x00evil",
    "did:noesis:june\nevil",
    "did:noesis:june\x7fevil",
])


@seed(SEED)
@pbt
@given(did=st.one_of(_valid_did, _bad_did, st.text(max_size=30)))
def test_p_forkimp_01_did_safe_stem_preserves_parity_and_blocks_traversal(did: str) -> None:
    """P-FORKIMP-01: did_safe_stem preserves did.replace(':', '_') for valid DIDs and raises
    ValueError on '/', '\\', '..', NUL, control chars, or empty/leading-dot segments."""
    expected_bad = bool(
        did
        and (
            "/" in did
            or "\\" in did
            or ".." in did
            or "\x00" in did
            or any(ord(c) < 32 or ord(c) == 127 for c in did)
            or any(not seg or seg.startswith(".") for seg in did.split(":"))
        )
    )
    if expected_bad:
        with pytest.raises(ValueError):
            did_safe_stem(did)
    elif not did:
        assert did_safe_stem(did, empty="unknown") == "unknown"
        assert did_safe_stem(did, empty="") == ""
    else:
        stem = did_safe_stem(did)
        assert stem == did.replace(":", "_")
        assert "/" not in stem and "\\" not in stem and ".." not in stem


@seed(SEED)
@pbt
@given(candidate=st.one_of(_valid_did, _bad_did, st.text(max_size=40)))
def test_p_forkimp_01_validate_manifest_did_matches_strict_grammar(candidate: str) -> None:
    """P-FORKIMP-01: validate_manifest_did accepts iff ^did:[a-z0-9]+:[a-z0-9:_-]{1,128}$
    with no '..' and no empty colon segments."""
    ok = (
        bool(MANIFEST_DID_RE.fullmatch(candidate))
        and ".." not in candidate
        and all(bool(seg) and not seg.startswith(".") for seg in candidate.split(":"))
    )
    if ok:
        assert validate_manifest_did(candidate) == candidate
    else:
        with pytest.raises(ValueError):
            validate_manifest_did(candidate)


def test_p_forkimp_01_stores_and_standalone_factory_reject_traversal_did(tmp_path: Path) -> None:
    """P-FORKIMP-01: All SQLite stores and create_brain_app_standalone reject traversal DIDs."""
    evil = "did:noesis:../../escape"
    with pytest.raises(ValueError):
        BridgeJournal(db_path=tmp_path, nous_did=evil)
    with pytest.raises(ValueError):
        SynopsisStore(db_path=tmp_path, nous_did=evil)
    with pytest.raises(ValueError):
        TaskQueue(db_path=tmp_path, nous_did=evil)
    with pytest.raises(ValueError):
        GoalLedger(db_dir=tmp_path, did=evil)

    imp = tmp_path / "imp"
    imp.mkdir()
    (imp / "manifest.json").write_text(json.dumps({"nous_existence_did": evil}))
    loop = asyncio.new_event_loop()
    try:
        with pytest.raises(ValueError, match="Invalid manifest nous_existence_did"):
            loop.run_until_complete(create_brain_app_standalone(imp))
    finally:
        loop.close()


# ── P-FORKIMP-02: Safe tar extraction & 0o700 data_dir ───────────────────────

def _pack_fork_archive(
    archive_path: Path,
    *,
    did: str = "did:noesis:nous:june",
    extra_member: tarfile.TarInfo | None = None,
) -> None:
    cred = b'{"type":"VerifiableCredential"}'
    h = hashlib.sha256()
    h.update(b"credentials/civic-did.vc.json\x00")
    h.update(cred)
    manifest = json.dumps({
        "format_version": "2.0",
        "nous_existence_did": did,
        "nous_civic_did": "did:civic:noesis:june",
        "exported_at_tick": 10,
        "export_hash": h.hexdigest(),
    }).encode("utf-8")

    with tarfile.open(archive_path, "w:gz") as tf:
        if extra_member is not None:
            tf.addfile(extra_member, io.BytesIO(b"") if extra_member.isfile() else None)
        dir_info = tarfile.TarInfo("credentials")
        dir_info.type = tarfile.DIRTYPE
        dir_info.mode = 0o755
        tf.addfile(dir_info)

        vc_info = tarfile.TarInfo("credentials/civic-did.vc.json")
        vc_info.size = len(cred)
        tf.addfile(vc_info, io.BytesIO(cred))

        m_info = tarfile.TarInfo("manifest.json")
        m_info.size = len(manifest)
        tf.addfile(m_info, io.BytesIO(manifest))


@seed(SEED)
@pbt
@given(
    bad_kind=st.sampled_from([
        "none",
        "fifo",
        "chrdev",
        "blkdev",
        "symlink",
        "hardlink",
        "traversal",
        "bad_did",
    ]),
)
def test_p_forkimp_02_tar_member_filter_and_0o700_permissions(bad_kind: str) -> None:
    """P-FORKIMP-02: verify_and_unpack blocks FIFOs, devices, links, traversal, and bad DIDs,
    and sets 0o700 on data_dir for valid archives."""
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        archive = root / "pkg.tar.gz"
        out_dir = root / "unpacked"

        extra: tarfile.TarInfo | None = None
        did = "did:noesis:nous:june"
        if bad_kind == "fifo":
            extra = tarfile.TarInfo("evil.fifo")
            extra.type = tarfile.FIFOTYPE
        elif bad_kind == "chrdev":
            extra = tarfile.TarInfo("evil.chr")
            extra.type = tarfile.CHRTYPE
        elif bad_kind == "blkdev":
            extra = tarfile.TarInfo("evil.blk")
            extra.type = tarfile.BLKTYPE
        elif bad_kind == "symlink":
            extra = tarfile.TarInfo("evil.lnk")
            extra.type = tarfile.SYMTYPE
            extra.linkname = "/etc/passwd"
        elif bad_kind == "hardlink":
            extra = tarfile.TarInfo("evil.hlnk")
            extra.type = tarfile.LNKTYPE
            extra.linkname = "manifest.json"
        elif bad_kind == "traversal":
            extra = tarfile.TarInfo("../escape.txt")
            extra.size = 0
        elif bad_kind == "bad_did":
            did = "did:noesis:../../evil"

        _pack_fork_archive(archive, did=did, extra_member=extra)

        if bad_kind == "none":
            manifest = verify_and_unpack(archive, out_dir)
            assert manifest["nous_existence_did"] == "did:noesis:nous:june"
            assert stat.S_IMODE(out_dir.stat().st_mode) == 0o700
        else:
            with pytest.raises(ValueError):
                verify_and_unpack(archive, out_dir)


# ── P-QUARSKILL-01: Quarantine ISO-8601 promotion, legacy tick read & filter ─

@seed(SEED)
@pbt
@given(
    tick=st.integers(min_value=0, max_value=99_999_999),
    skill_idx=st.integers(min_value=1, max_value=999_999),
)
def test_p_quarskill_01_promoted_and_legacy_skills_parse_cleanly(
    tick: int, skill_idx: int
) -> None:
    """P-QUARSKILL-01: QuarantineStore._promote writes ISO-8601 timestamps (never integer tick)
    and Skill.from_row falls back to UTC epoch on legacy integer-tick strings."""
    mem = MemoryStore(":memory:")
    skill_store = SkillStore(mem._conn)
    q_store = QuarantineStore(mem._conn)

    instr = f"Greet peers calmly during trade step {skill_idx}."
    skill = Skill(
        name=f"skill_{skill_idx}",
        description="Polite trade greeting",
        instructions=instr,
        triggers=["greet"],
        tags=["peer"],
        source_did="did:noesis:nous:teacher",
    )
    shash = hashlib.sha256(instr.encode("utf-8")).hexdigest()
    q_store.enqueue(skill, source_did="did:noesis:nous:teacher", tick=tick, parent_hash=shash)
    results = q_store.sweep(current_tick=tick + QUARANTINE_TICKS, trust_fn=lambda _d: 0.9)
    assert len(results) == 1 and results[0].promoted is True

    raw_row = mem._conn.execute(
        "SELECT created_at, last_used_at FROM skills WHERE name = ?",
        (f"skill_{skill_idx}",),
    ).fetchone()
    assert raw_row is not None
    # Promoted timestamps must be ISO-8601 strings with '-', never raw integer tick
    assert "-" in raw_row["created_at"] and not raw_row["created_at"].lstrip("+-").isdigit()
    assert "-" in raw_row["last_used_at"] and not raw_row["last_used_at"].lstrip("+-").isdigit()

    loaded = skill_store.get_by_hash(shash)
    assert loaded is not None
    assert isinstance(loaded.created_at, datetime)

    # Simulate pre-fix legacy integer-tick row (including 8-digit YYYYMMDD ticks!)
    legacy_name = f"legacy_{skill_idx}"
    mem._conn.execute(
        """INSERT INTO skills (name, description, instructions, created_at, last_used_at)
           VALUES (?, 'legacy', ?, ?, ?)""",
        (legacy_name, f"Legacy instr {skill_idx}", str(tick), str(tick)),
    )
    mem._conn.commit()
    legacy_loaded = skill_store.get(legacy_name)
    assert legacy_loaded is not None
    epoch = datetime.fromtimestamp(0, tz=timezone.utc)
    assert legacy_loaded.created_at == epoch
    assert legacy_loaded.last_used_at == epoch


@seed(SEED)
@pbt
@given(
    name=st.one_of(
        st.from_regex(r"[a-zA-Z0-9_-]{1,24}", fullmatch=True),
        st.sampled_from(["", "bad name", "../evil", "a;drop", "---", "___", "bad/slug"]),
    ),
    desc_len=st.sampled_from([10, 200, 201, 250]),
    trig_count=st.sampled_from([0, 5, 20, 21, 25]),
    bad_triggers_type=st.booleans(),
)
def test_p_quarskill_01_peer_skill_filter_enforces_skill_validate(
    name: str, desc_len: int, trig_count: int, bad_triggers_type: bool
) -> None:
    """P-QUARSKILL-01: PeerSkillFilter.evaluate rejects any payload failing Skill.validate()."""
    mem = MemoryStore(":memory:")
    pf = PeerSkillFilter(SkillStore(mem._conn), relationship_weight_fn=lambda _d: 0.9)
    payload: dict[str, Any] = {
        "name": name,
        "description": "d" * desc_len,
        "instructions": "Offer a clear price and wait for confirmation.",
        "triggers": "not-a-list" if bad_triggers_type else [f"t{i}" for i in range(trig_count)],
    }
    res = pf.evaluate(payload, source_did="did:noesis:nous:peer1")

    name_valid = bool(name) and name.replace("_", "").replace("-", "").isalnum()
    expected_ok = (
        not bad_triggers_type
        and name_valid
        and desc_len <= 200
        and trig_count <= 20
    )
    assert (res is not None) is expected_ok


@pytest.mark.asyncio
async def test_p_quarskill_01_http_endpoints_return_200_for_promoted_and_legacy_rows() -> None:
    """P-QUARSKILL-01: /cognitive-snapshot/{did} and /skills/{hash} never HTTP 500 on
    quarantine-promoted or legacy integer-tick skill rows."""
    mem = MemoryStore(":memory:")
    stream = MemoryStream(mem)
    _ = SkillStore(mem._conn)
    qs = QuarantineStore(mem._conn)

    instr = "Coordinate peaceful resource sharing across decks."
    shash = hashlib.sha256(instr.encode("utf-8")).hexdigest()
    qs.enqueue(
        Skill(name="deck_share", description="Share resources", instructions=instr),
        source_did="did:noesis:nous:ally",
        tick=42,
        parent_hash=shash,
    )
    qs.sweep(current_tick=42 + QUARANTINE_TICKS, trust_fn=lambda _d: 0.9)

    legacy_instr = "Legacy tick row before Wave-F1 fix."
    legacy_hash = hashlib.sha256(legacy_instr.encode("utf-8")).hexdigest()
    mem._conn.execute(
        """INSERT INTO skills (name, description, instructions, created_at, last_used_at)
           VALUES ('legacy_skill', 'Legacy desc', ?, '5', '5')""",
        (legacy_instr,),
    )
    mem._conn.commit()

    class _StubHandler:
        _ananke_runtimes: dict[str, Any] = {}
        _last_sleep_tick = 7
        memory = stream

    secret = "wave-f1-secret"
    srv = BrainHttpServer(handler=_StubHandler(), secret=secret, port=0)  # type: ignore[arg-type]
    client = TestClient(TestServer(srv._app))
    await client.start_server()
    try:
        r_snap = await client.get(
            "/cognitive-snapshot/did:noesis:nous:test",
            headers={"X-Brain-Secret": secret},
        )
        assert r_snap.status == 200
        snap_body = await r_snap.json()
        assert set(snap_body["skill_titles_topk"]) >= {"deck_share", "legacy_skill"}

        for h, expected_name in ((shash, "deck_share"), (legacy_hash, "legacy_skill")):
            r_sk = await client.get(f"/skills/{h}", headers={"X-Brain-Secret": secret})
            assert r_sk.status == 200
            body = await r_sk.json()
            assert body["name"] == expected_name
    finally:
        await client.close()


# ── P-RPCSOCK-01: Unix socket 0o600, S_ISSOCK unlink guard & slugification ───

@seed(SEED)
@pbt
@given(raw_name=st.text(max_size=40))
def test_p_rpcsock_01_nous_name_slugification_blocks_socket_path_traversal(
    raw_name: str,
) -> None:
    """P-RPCSOCK-01: safe_nous_socket_slug, create_brain_app, and create_hermes_brain_app
    consistently slugify nous_name and reject names with zero alphanumeric chars."""
    expected_slug = slugify_nous_name(raw_name)
    if not expected_slug:
        with pytest.raises(ValueError):
            safe_nous_socket_slug(raw_name)
        return

    slug = safe_nous_socket_slug(raw_name)
    assert slug == expected_slug
    assert "/" not in slug and "\\" not in slug and ".." not in slug

    app_std = create_brain_app(
        nous_name=raw_name,
        config_data=_MINIMAL_CONFIG,
        socket_dir="/tmp",
    )
    app_hermes = create_hermes_brain_app(
        nous_name=raw_name,
        config_data=_MINIMAL_CONFIG,
        socket_dir="/tmp",
    )
    expected_sock = f"/tmp/noesis-nous-{slug}.sock"
    assert app_std.rpc._socket_path == expected_sock
    assert app_hermes.rpc._socket_path == expected_sock


@pytest.mark.asyncio
async def test_p_rpcsock_01_permissions_and_non_socket_unlink_refusal(tmp_path: Path) -> None:
    """P-RPCSOCK-01: RPCServer enforces S_ISSOCK unlink guard + 0o600 socket mode;
    BRAIN_DATA_DIR is 0o700; nous.db and WireQueue files are 0o600."""
    # Short directory in /tmp for macOS 104-byte AF_UNIX path limit
    short_dir = Path(tempfile.mkdtemp(prefix="wf1s"))
    try:
        # 1. Broken symlink at socket path must NOT be unlinked
        broken_link = short_dir / "broken.sock"
        broken_link.symlink_to(short_dir / "missing_target")
        with pytest.raises(ValueError, match="non-socket"):
            await RPCServer(str(broken_link)).start()
        assert broken_link.is_symlink()

        # 2. Stale AF_UNIX socket IS unlinked and rebound at 0o600
        sock_file = short_dir / "live.sock"
        stale = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        stale.bind(str(sock_file))
        stale.close()

        srv = RPCServer(str(sock_file))
        await srv.start()
        try:
            st_sock = sock_file.lstat()
            assert stat.S_ISSOCK(st_sock.st_mode)
            assert stat.S_IMODE(st_sock.st_mode) == 0o600
        finally:
            await srv.stop()
        assert not sock_file.exists()
    finally:
        for child in short_dir.iterdir():
            child.unlink(missing_ok=True)
        short_dir.rmdir()

    # 3. BRAIN_DATA_DIR (0o700) + nous.db (0o600) + WireQueue (0o600 + symlink refusal)
    data_dir = tmp_path / "brain_data"
    app = create_brain_app(
        nous_name="sophia",
        config_data=_MINIMAL_CONFIG,
        data_dir=data_dir,
    )
    assert app is not None
    assert stat.S_IMODE(data_dir.stat().st_mode) == 0o700
    assert stat.S_IMODE((data_dir / "nous.db").stat().st_mode) == 0o600

    wq_path = tmp_path / "wire.db"
    wq = WireQueue(wq_path)
    wq.enqueue(brain_did="did:noesis:nous:sophia", tick=1, event_type="noop", payload={})
    wq.close()
    assert stat.S_IMODE(wq_path.stat().st_mode) == 0o600

    wq_sym = tmp_path / "wire_link.db"
    wq_sym.symlink_to(wq_path)
    with pytest.raises(ValueError, match="symlink"):
        WireQueue(wq_sym)


# ── P-MEMBOUND-01: Bounded file/PDF/evidence/hook reads ──────────────────────

@seed(SEED)
@pbt
@given(
    file_len=st.integers(min_value=0, max_value=8192),
    max_bytes=st.integers(min_value=1, max_value=1024),
)
def test_p_membound_01_notebook_reads_at_most_max_bytes(
    file_len: int, max_bytes: int
) -> None:
    """P-MEMBOUND-01: NotebookProvider._read requests at most max_bytes from file handle."""
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp).resolve() / "note.txt"
        p.write_bytes(b"A" * file_len)
        prov = NotebookProvider(tmp, max_bytes=max_bytes)

        read_sizes: list[int] = []
        real_open = Path.open

        class _SpyReader:
            def __init__(self, inner: Any) -> None:
                self._inner = inner

            def __enter__(self) -> "_SpyReader":
                self._inner.__enter__()
                return self

            def __exit__(self, *exc: Any) -> Any:
                return self._inner.__exit__(*exc)

            def read(self, n: int = -1) -> Any:
                read_sizes.append(n)
                return self._inner.read(n)

        def _spy_open(self_path: Path, *args: Any, **kwargs: Any) -> Any:
            fh = real_open(self_path, *args, **kwargs)
            if self_path == p:
                return _SpyReader(fh)
            return fh

        with patch.object(Path, "open", _spy_open):
            notes = prov.ingest()

        assert read_sizes == [max_bytes]
        if file_len == 0:
            assert notes == []
        else:
            assert len(notes) == 1
            assert len(notes[0].content) == min(file_len, max_bytes)


def test_p_membound_01_notebook_pdf_size_and_25_page_cap(tmp_path: Path, monkeypatch: Any) -> None:
    """P-MEMBOUND-01: NotebookProvider._read_pdf skips oversized PDFs before PdfReader
    and caps extracted pages to 25."""
    oversized = tmp_path / "huge.pdf"
    max_b = 1000
    limit = _max_pdf_file_bytes(max_b)
    oversized.write_bytes(b"%PDF-" + b"0" * (limit + 10))

    reader_called = False

    class _FakePage:
        def __init__(self, idx: int) -> None:
            self.idx = idx

        def extract_text(self) -> str:
            return f"page-{self.idx}"

    class _FakePdfReader:
        def __init__(self, _path: str) -> None:
            nonlocal reader_called
            reader_called = True
            self.pages = [_FakePage(i) for i in range(60)]

    fake_pypdf = type("pypdf", (), {"PdfReader": _FakePdfReader})
    monkeypatch.setattr("noesis_brain.bridge.providers.notebook._pdf_available", lambda: True)
    monkeypatch.setitem(sys.modules, "pypdf", fake_pypdf)

    prov = NotebookProvider(tmp_path, max_bytes=max_b)
    assert prov._read_pdf(oversized) == ""
    assert reader_called is False

    normal = tmp_path / "ok.pdf"
    normal.write_bytes(b"%PDF-small")
    out = prov._read_pdf(normal)
    assert reader_called is True
    lines = out.splitlines()
    assert len(lines) == _MAX_PDF_PAGES == 25
    assert lines[-1] == "page-24"


@seed(SEED)
@pbt
@given(
    prefix_sents=st.lists(
        st.integers(min_value=20, max_value=600), min_size=1, max_size=45
    ),
    tail_len=st.integers(min_value=0, max_value=9000),
)
def test_p_membound_01_evidence_extractor_cap_matches_unbounded_truncation(
    prefix_sents: list[int], tail_len: int
) -> None:
    """P-MEMBOUND-01: _EVIDENCE_CHAR_CAP = 2 * _FETCH_CHAR_CAP + 2 bounds fact.content in O(1)
    memory while producing the exact same (excerpt, excerpt_truncated) as sys.maxsize."""
    assert _EVIDENCE_CHAR_CAP == _FETCH_CHAR_CAP * 2 + 2
    pieces = [("x" * n) + ". " for n in prefix_sents]
    if tail_len:
        pieces.append("y" * tail_len)
    body_text = "".join(pieces)
    if len(body_text.strip()) < 100:
        body_text = body_text + ("z" * 120)

    fetch_res = FetchResult(
        url="https://example.com/doc",
        status=200,
        content_type="text/plain",
        body=body_text.encode("utf-8"),
    )
    cfg = AAUConfig()
    bounded_ext = AAUExtractor(replace(cfg, max_content_chars=_EVIDENCE_CHAR_CAP))
    unbounded_ext = AAUExtractor(replace(cfg, max_content_chars=sys.maxsize))

    f_bounded = bounded_ext.extract(fetch_res)
    f_unbounded = unbounded_ext.extract(fetch_res)
    assert f_bounded is not None and f_unbounded is not None
    assert len(f_bounded.content) <= _EVIDENCE_CHAR_CAP

    ex_b = f_bounded.truncated_content(_FETCH_CHAR_CAP)
    ex_u = f_unbounded.truncated_content(_FETCH_CHAR_CAP)
    assert ex_b == ex_u
    assert (len(ex_b) < len(f_bounded.content)) == (len(ex_u) < len(f_unbounded.content))


@pytest.mark.asyncio
async def test_p_membound_01_web_fetch_evidence_and_hook_pipe_drain_bounded(tmp_path: Path) -> None:
    """P-MEMBOUND-01: web_fetch(public_evidence=True) reports exact truncation on huge payloads,
    and hooks.engine.run_command drains >200 KB output without deadlock while capping at OUTPUT_MAX."""
    big_text = ("Public schedule entry verified. " * 2000)
    res = FetchResult(
        url="https://example.com/schedule",
        status=200,
        content_type="text/plain",
        body=big_text.encode("utf-8"),
    )

    class _StubFetcher:
        async def fetch(self, _url: str, _kind: SourceKind = SourceKind.WEB) -> FetchResult:
            return res

    tools = {t.spec.name: t.handler for t in build_research_tools(AAUConfig(), fetcher=_StubFetcher())}
    rec = json.loads(
        await tools["web_fetch"]({"url": "https://example.com/schedule", "public_evidence": True})
    )
    assert rec["status"] == "retrieved"
    assert rec["excerpt_truncated"] is True
    assert len(rec["excerpt"]) <= _FETCH_CHAR_CAP

    # Subprocess emitting 200 KB (> 64 KB OS pipe buffer and > OUTPUT_BYTE_MAX = 16000) exits 0 cleanly
    cmd = f"{sys.executable} -c \"import sys; sys.stdout.write('H' * 200000); sys.stderr.write('E' * 200000)\""
    cmd_res = await run_command(cmd, tmp_path, "{}", 5.0)
    assert cmd_res.timed_out is False
    assert cmd_res.code == 0
    assert cmd_res.stdout == "H" * OUTPUT_MAX
    assert cmd_res.stderr == "E" * OUTPUT_MAX

    reader = asyncio.StreamReader()
    reader.feed_data(b"Z" * (OUTPUT_BYTE_MAX * 3))
    reader.feed_eof()
    raw_drained = await _drain_pipe_bounded(reader, OUTPUT_BYTE_MAX)
    assert len(raw_drained) == OUTPUT_BYTE_MAX
