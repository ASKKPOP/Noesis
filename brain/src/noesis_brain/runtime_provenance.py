"""Local runtime provenance; no activation or signing capability."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey

from noesis_brain import stage0_release as release

DOMAIN = b"NOESIS-STAGE0-RUNTIME-PROVENANCE-v1\n"
MAX = 64 * 1024
MANIFEST = "stage0-runtime-provenance.json"
SIGNATURE = "stage0-runtime-provenance.sig"
ARCHIVE = "noesis-brain.tar.gz"
ARCHIVE_SIGNATURE = "noesis-brain.tar.gz.sig"


def _same(before: os.stat_result, after: os.stat_result) -> bool:
    return all(
        getattr(before, field) == getattr(after, field)
        for field in ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns", "st_mode")
    )


def _stable_read(path: Path, max_bytes: int | None = None) -> bytes:
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or (
            max_bytes is not None and before.st_size > max_bytes
        ):
            raise ValueError("unstable or oversized provenance file")
        data = stream.read() if max_bytes is None else stream.read(max_bytes + 1)
        if (
            len(data) != before.st_size
            or not _same(before, os.fstat(stream.fileno()))
            or not _same(before, path.stat())
        ):
            raise ValueError("provenance file changed")
        return data


def file_identity(path: Path) -> release.ArtifactIdentity:
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode):
            raise ValueError("not regular provenance file")
        digest = hashlib.sha256()
        length = 0
        while chunk := stream.read(64 * 1024):
            digest.update(chunk)
            length += len(chunk)
        if (
            length != before.st_size
            or not _same(before, os.fstat(stream.fileno()))
            or not _same(before, path.stat())
        ):
            raise ValueError("provenance file changed")
        return release.ArtifactIdentity(digest.hexdigest(), length)


def tree_hash(root: Path, *, skip_venv: bool = False, base: Path | None = None) -> str:
    """Hash canonical rows of every directory, regular file and validated file alias.

    No timestamps or absolute roots occur in rows. File modes and actual bytes are
    bound; absolute path bytes inside files (such as pyvenv.cfg) still count.
    """
    if root != root.resolve(strict=True) or not root.is_dir():
        raise ValueError("tree root must be a real absolute directory")
    rows: list[list[Any]] = []
    observed = [(root, root.lstat())]

    def scan_error(error: OSError) -> None:
        raise error

    for directory, subdirs, filenames in os.walk(root, followlinks=False, onerror=scan_error):
        folder = Path(directory)
        if skip_venv and folder == root and ".venv" in subdirs:
            subdirs.remove(".venv")
        for name in sorted(subdirs + filenames):
            path = folder / name
            relative = path.relative_to(root).as_posix()
            if not relative.isascii() or any(ord(c) < 32 or ord(c) == 127 for c in relative):
                raise ValueError("unsupported path in measured installation")
            info = path.lstat()
            observed.append((path, info))
            mode = stat.S_IMODE(info.st_mode)
            if stat.S_ISLNK(info.st_mode):
                target = path.resolve(strict=True)
                if not target.is_file():
                    raise ValueError("directory or dangling alias in measured installation")
                if target.is_relative_to(root):
                    alias = "self/" + target.relative_to(root).as_posix()
                elif (
                    base is not None
                    and target.is_relative_to(base)
                    and re.fullmatch(r"bin/python(?:[0-9]+(?:\.[0-9]+)?)?", relative)
                ):
                    alias = "base/" + target.relative_to(base).as_posix()
                else:
                    raise ValueError("alias outside measured installation")
                rows.append([relative, "alias", alias])
            elif stat.S_ISDIR(info.st_mode):
                rows.append([relative, "directory", mode])
            elif stat.S_ISREG(info.st_mode):
                identity = file_identity(path)
                rows.append([relative, "file", mode, identity.bytes, identity.sha256])
            else:
                raise ValueError("unsupported filesystem entry")
    if any(not _same(before, path.lstat()) for path, before in observed):
        raise ValueError("measured installation changed during scan")
    return hashlib.sha256(release._canonical(sorted(rows))).hexdigest()


def _identity(value: Any) -> release.ArtifactIdentity:
    if (
        not release._keys(value, {"sha256", "bytes"})
        or not release._hex(value["sha256"], 64)
        or not release._positive(value["bytes"])
    ):
        raise ValueError("bad artifact identity")
    return release.ArtifactIdentity(value["sha256"], value["bytes"])


def _manifest(
    data: bytes, signature: bytes, key: bytes
) -> tuple[release.ReleaseIdentity, dict[str, Any]]:
    if len(data) > MAX or not data.startswith(DOMAIN):
        raise ValueError("bad provenance domain")
    VerifyKey(key).verify(data, signature)
    body = data[len(DOMAIN) :]
    value = json.loads(body)
    if (
        release._canonical(value) != body
        or not release._keys(value, {"format", "release", "pythonInstall"})
        or type(value["format"]) is not int
        or value["format"] != 1
    ):
        raise ValueError("bad provenance schema")
    r, p = value["release"], value["pythonInstall"]
    if not release._keys(
        r, {"gitCommit", "gitTree", "policyDigest", "privacyDigest", "artifacts"}
    ) or not release._keys(r["artifacts"], {"grid", "rust", "python"}):
        raise ValueError("bad release identity")
    artifacts = r["artifacts"]
    identity = release.ReleaseIdentity(
        r["gitCommit"],
        r["gitTree"],
        r["policyDigest"],
        r["privacyDigest"],
        _identity(artifacts["grid"]),
        _identity(artifacts["rust"]),
        _identity(artifacts["python"]),
    )
    if (
        not release._generated(identity)
        or not release._keys(p, {"sourceTree", "venvTree", "baseTree", "interpreter"})
        or not all(release._hex(p[k], 64) for k in ("sourceTree", "venvTree", "baseTree"))
    ):
        raise ValueError("bad install identity")
    _identity(p["interpreter"])
    return identity, p


@dataclass(frozen=True)
class _RuntimePaths:
    source: Path
    venv: Path
    base: Path
    executable: Path
    package: Path
    search: tuple[Path, ...]
    isolated: bool
    no_bytecode: bool


@dataclass(frozen=True)
class MeasuredPythonRelease:
    _identity: release.ReleaseIdentity
    _measured: release.ArtifactIdentity

    def context(
        self, joined_grid: str, grid: release.GridReleaseProof
    ) -> release.TrustedReleaseContext:
        return release.TrustedReleaseContext(self._identity, self._measured, joined_grid, grid)


def _measure(provenance: Path, paths: _RuntimePaths, key: bytes) -> MeasuredPythonRelease | None:
    try:
        manifest, expected = _manifest(
            _stable_read(provenance / MANIFEST, MAX), _stable_read(provenance / SIGNATURE, 64), key
        )
        archive = _stable_read(provenance / ARCHIVE, min(manifest.python.bytes, 512 * 1024 * 1024))
        VerifyKey(key).verify(archive, _stable_read(provenance / ARCHIVE_SIGNATURE, 64))
        measured = release.ArtifactIdentity(hashlib.sha256(archive).hexdigest(), len(archive))
        if measured != manifest.python or not paths.isolated or not paths.no_bytecode:
            return None
        if paths.venv != paths.source / ".venv" or not paths.executable.is_relative_to(paths.venv):
            return None
        relative = paths.executable.relative_to(paths.venv).as_posix()
        if re.fullmatch(r"bin/python(?:[0-9]+(?:\.[0-9]+)?)?", relative) is None:
            return None
        actual = paths.executable.resolve(strict=True)
        if not actual.is_relative_to(paths.base) or not os.access(actual, os.X_OK):
            return None
        if (
            not paths.package.resolve(strict=True).is_relative_to(paths.venv)
            or "site-packages" not in paths.package.parts
        ):
            return None
        if any(
            not (p.resolve().is_relative_to(paths.venv) or p.resolve().is_relative_to(paths.base))
            for p in paths.search
        ):
            return None
        if (
            not (paths.source / "uv.lock").is_file()
            or not (paths.source / "pyproject.toml").is_file()
        ):
            return None
        if (
            tree_hash(paths.source, skip_venv=True) != expected["sourceTree"]
            or tree_hash(paths.venv, base=paths.base) != expected["venvTree"]
            or tree_hash(paths.base) != expected["baseTree"]
            or file_identity(actual) != _identity(expected["interpreter"])
        ):
            return None
        return MeasuredPythonRelease(manifest, measured)
    except (OSError, ValueError, TypeError, KeyError, BadSignatureError, RuntimeError):
        return None


def measured_current_release() -> MeasuredPythonRelease | None:
    """Derive installation paths from the running isolated interpreter, never from an envelope."""
    from noesis_brain import __file__ as package_file

    if not package_file or any(not p for p in sys.path):
        return None
    venv = Path(sys.prefix)
    source = venv.parent
    provenance = source.parent / "provenance"
    return _measure(
        provenance,
        _RuntimePaths(
            source,
            venv,
            Path(sys.base_prefix),
            Path(sys.executable),
            Path(package_file),
            tuple(Path(p) for p in sys.path),
            bool(sys.flags.isolated),
            sys.dont_write_bytecode,
        ),
        release._KEY,
    )
