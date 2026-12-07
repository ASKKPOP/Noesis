"""Docker-isolated Python executor. No network, scoped temp FS, hard limits.

Isolation is provided entirely by `docker run` flags (see build_docker_argv).
If Docker is unavailable, callers must not use this module — the run_code tool
is simply not registered (no weak fallback, per the Phase 73 decision).
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import shutil
import subprocess
import time

from noesis_brain.sandbox.types import SandboxConfig, SandboxResult

_docker_available: bool | None = None
_docker_reason: str = ""
DOCKER_INFO_TIMEOUT_S = 5
REASON_DETAIL_MAX = 200


def describe_docker_check(
    docker: str | None,
    path: str,
    returncode: int | None,
    stderr: bytes,
    seconds: float,
    error: str | None,
) -> tuple[bool, str]:
    """Whether Docker is usable and why, from how the check went (P-TOOLNOTE-01).

    ``docker`` is where the CLI was found on ``path`` (None: not found); ``error`` is "timeout" when
    ``docker info`` ran past its limit, another text when it could not run, else None.
    """
    if docker is None:
        shown = "".join(c for c in path if c.isprintable())[:REASON_DETAIL_MAX]
        return False, f"docker is not on PATH ({shown or 'empty'})"
    if error == "timeout":
        return False, f"docker info took longer than {DOCKER_INFO_TIMEOUT_S} s"
    if error is not None:
        return False, f"docker info could not run: {_one_line(error)}"
    if returncode != 0:
        first = _one_line(stderr.decode("utf-8", "replace"))
        return False, f"docker info exited {returncode} after {seconds:.2f} s: {first or '(no message)'}"
    return True, f"docker info answered in {seconds:.2f} s"


def _one_line(text: str) -> str:
    """The first non-empty line, printable characters only, at most REASON_DETAIL_MAX of them."""
    for line in text.splitlines():
        line = "".join(c for c in line if c.isprintable()).strip()
        if line:
            return line[:REASON_DETAIL_MAX]
    return ""


def docker_available() -> bool:
    """True only if the docker CLI exists AND the daemon answers (cached)."""
    global _docker_available, _docker_reason
    if _docker_available is None:
        path = os.environ.get("PATH", "")
        docker = shutil.which("docker")
        returncode, stderr, error = None, b"", None
        started = time.monotonic()
        if docker is not None:
            try:
                proc = subprocess.run(
                    ["docker", "info"], capture_output=True, timeout=DOCKER_INFO_TIMEOUT_S, check=False
                )
                returncode, stderr = proc.returncode, proc.stderr or b""
            except subprocess.TimeoutExpired:
                error = "timeout"
            except Exception as e:  # noqa: BLE001 - any failure means no Docker; the reason says which
                error = f"{type(e).__name__}: {e}"
        _docker_available, _docker_reason = describe_docker_check(
            docker, path, returncode, stderr, time.monotonic() - started, error
        )
    return _docker_available


def docker_reason() -> str:
    """Why Docker is or is not usable, from the same (cached) check as ``docker_available``."""
    docker_available()
    return _docker_reason


def build_docker_argv(config: SandboxConfig) -> list[str]:
    """Assemble the `docker run` argv that isolates one Python run.

    Code is fed to the container's stdin (``python -``) rather than a host bind
    mount — no host filesystem is exposed, and it works across Docker backends
    (colima/Docker Desktop) where arbitrary host paths aren't mounted into the VM.
    Pure function (no I/O) so the isolation flags are unit-testable without Docker.
    """
    return [
        "docker", "run", "--rm", "-i",              # -i: keep stdin open for the program
        "--network", "none" if not config.network else "bridge",
        "--memory", f"{config.memory_mb}m",
        "--memory-swap", f"{config.memory_mb}m",   # == --memory ⇒ no swap escape
        "--cpus", "1.0",
        "--pids-limit", str(config.pids_limit),
        "--read-only",                              # root fs read-only
        "--tmpfs", "/tmp:size=64m",                 # only writable surface
        "--security-opt", "no-new-privileges",
        "--cap-drop", "ALL",
        "-e", "PYTHONDONTWRITEBYTECODE=1",
        config.image,
        "timeout", str(config.cpu_timeout_s), "python", "-",   # read program from stdin
    ]


async def run_python(code: str, config: SandboxConfig | None = None) -> SandboxResult:
    """Run `code` inside an isolated container (program delivered via stdin)."""
    config = config or SandboxConfig()
    argv = build_docker_argv(config)
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    timed_out = False
    try:
        out, err = await asyncio.wait_for(
            proc.communicate(input=code.encode("utf-8")), timeout=config.wall_timeout_s
        )
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        out, err, timed_out = b"", b"(killed: wall-clock timeout)", True

    stdout = out.decode("utf-8", errors="replace")[: config.max_output_bytes]
    stderr = err.decode("utf-8", errors="replace")[: config.max_output_bytes]
    digest = hashlib.sha256(stdout.encode("utf-8")).hexdigest()
    return SandboxResult(
        stdout=stdout,
        stderr=stderr,
        exit_code=proc.returncode if proc.returncode is not None else -1,
        timed_out=timed_out,
        output_sha256=digest,
    )
