"""P-TOOLNOTE-01: the tools connector says at start whether run_code is on and why, on generated outcomes of
the Docker check (found or not, any exit code and message, a time-out, an error). The same ID marks
verification/lean/Verification/ToolNote.lean; the Rust half (P-TOOLNOTE-02) is brain-rs/tests/mcp_properties.rs.

Seed: PBT_SEED (printed). Cases: PBT_CASES (default 1000).
"""
from __future__ import annotations

import os
import random
import subprocess
import sys

import pytest
from hypothesis import HealthCheck, given, seed, settings
from hypothesis import strategies as st

from noesis_brain.connectors import tools_server
from noesis_brain.sandbox import executor

SEED = int(os.environ.get("PBT_SEED") or random.SystemRandom().randrange(2**32))
CASES = int(os.environ.get("PBT_CASES") or 1000)
print(f"[tool note properties] PBT_SEED={SEED} PBT_CASES={CASES}")
pbt = settings(max_examples=CASES, deadline=None, database=None, suppress_health_check=[HealthCheck.too_slow, HealthCheck.function_scoped_fixture])

paths = st.one_of(st.just(""), st.just("/usr/bin:/bin:/usr/sbin:/sbin"), st.text(max_size=400))
messages = st.one_of(
    st.just(b""),
    st.just(b"Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n"),
    st.binary(max_size=600),
    st.text(max_size=600).map(lambda t: t.encode("utf-8", "surrogatepass")),
)
errors = st.one_of(st.none(), st.just("timeout"), st.text(max_size=300))
outcomes = st.tuples(st.one_of(st.none(), st.just("/usr/local/bin/docker")), paths,
                     st.one_of(st.none(), st.integers(-255, 255)), messages,
                     st.floats(0, 60, allow_nan=False), errors)


def _head(text: str) -> str:
    """A reason without the seconds it measured."""
    return text.split(" after ")[0].split(" answered in ")[0]


def _printable_line(text: str) -> bool:
    return "\n" not in text and all(c.isprintable() for c in text)


@seed(SEED)
@pbt
@given(outcomes)
def test_p_toolnote_01_the_reason_says_why(o) -> None:
    docker, path, code, stderr, secs, error = o
    # docker info has an exit code only when it was found and ran
    code = None if (docker is None or error is not None) else (0 if code is None else code)
    ok, why = executor.describe_docker_check(docker, path, code, stderr, secs, error)
    # Docker counts only when it was found, ran and answered 0 — as before
    assert ok == (docker is not None and error is None and code == 0)
    # one printable line, bounded
    assert why and _printable_line(why)
    assert len(why) <= 80 + executor.REASON_DETAIL_MAX
    # and it names which way the check went
    if docker is None:
        assert why.startswith("docker is not on PATH (")
    elif error == "timeout":
        assert why == f"docker info took longer than {executor.DOCKER_INFO_TIMEOUT_S} s"
    elif error is not None:
        assert why.startswith("docker info could not run: ")
    elif code != 0:
        assert why.startswith(f"docker info exited {code} after ")
    else:
        assert why.startswith("docker info answered in ")


@seed(SEED)
@pbt
@given(st.one_of(st.none(), st.just("/usr/local/bin/docker")), st.integers(0, 3), st.integers(-3, 3), messages)
def test_p_toolnote_01_the_real_check_agrees(monkeypatch_factory, docker, way, code, stderr) -> None:
    """``docker_available`` and ``docker_reason`` on the real code, with which/run stood in for."""
    mp = monkeypatch_factory()
    mp.setattr(executor, "_docker_available", None)
    mp.setattr(executor.shutil, "which", lambda _n: docker)

    def run(argv, **_k):
        assert argv == ["docker", "info"]
        if way == 1:
            raise subprocess.TimeoutExpired(argv, executor.DOCKER_INFO_TIMEOUT_S)
        if way == 2:
            raise OSError("exec format error")
        return subprocess.CompletedProcess(argv, code, b"", stderr)

    mp.setattr(executor.subprocess, "run", run)
    ok, why = executor.docker_available(), executor.docker_reason()
    ran = docker is not None and way in (0, 3)
    error = None if docker is None or ran else ("timeout" if way == 1 else "OSError: exec format error")
    expected_ok, expected = executor.describe_docker_check(
        docker, os.environ.get("PATH", ""), code if ran else None, stderr, 0.0, error)
    assert ok == expected_ok
    # the same reason, but for the seconds it measured
    assert _head(why) == _head(expected)
    if ran and code != 0:
        assert why.split(": ", 1)[1] == expected.split(": ", 1)[1]
    mp.undo()


@pytest.fixture
def monkeypatch_factory():
    made = []

    def make():
        mp = pytest.MonkeyPatch()
        made.append(mp)
        return mp

    yield make
    for mp in made:
        mp.undo()


class _Registry:
    def __init__(self, names):
        self.names = set(names)

    def has(self, name):
        return name in self.names


@seed(SEED)
@pbt
@given(st.booleans(), st.text(max_size=100))
def test_p_toolnote_01_the_start_line(monkeypatch_factory, on, why) -> None:
    mp = monkeypatch_factory()
    mp.setattr(tools_server, "docker_reason", lambda: why)
    line = tools_server.start_note(_Registry(["web_search", "web_fetch"] + (["run_code"] if on else [])))
    assert line == f"[noesis-tools] run_code {'on' if on else 'off'}: {why}"
    mp.undo()


def test_the_server_says_it_on_stderr_and_nothing_on_stdout() -> None:
    """The real program, with no docker on its PATH: one note on stderr, the MCP channel untouched."""
    proc = subprocess.run([sys.executable, "-m", "noesis_brain.connectors.tools_server"], input=b"",
                          capture_output=True, timeout=60, env={"PATH": "", "HOME": os.environ.get("HOME", "/")})
    notes = [line for line in proc.stderr.decode().splitlines() if line.startswith("[noesis-tools] ")]
    assert notes == ["[noesis-tools] run_code off: docker is not on PATH (empty)"]
    assert proc.stdout == b""
