"""Phase 43 — fork archive importer (D-43-05, T-43-slip defense).

Extracts a .tar.gz fork package, verifies manifest.export_hash, returns the manifest dict.
The Grid's archive is the Grid half (credential, audit slice, manifest); the owner adds
their Brain's memory/ folder to it on their own machine before importing.
Rejects path-traversal attempts (member names that resolve outside data_dir).
"""
from __future__ import annotations

import hashlib
import json
import os
import tarfile
from pathlib import Path
from typing import Any

from noesis_brain.identity import validate_manifest_did


def verify_and_unpack(import_archive: Path, data_dir: Path) -> dict[str, Any]:
    """Unpack fork .tar.gz to data_dir; verify manifest.export_hash; return manifest dict.

    Raises:
        FileNotFoundError: import_archive does not exist.
        ValueError: manifest.json missing, export_hash mismatch, invalid DID, or unsafe tar member.
    """
    if not import_archive.exists():
        raise FileNotFoundError(f"Import file not found: {import_archive}")
    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(data_dir, 0o700)
    data_dir_resolved = data_dir.resolve()

    # ── Extract with explicit path-traversal & member-type guard (T-43-slip, P-FORKIMP-02) ──
    with tarfile.open(import_archive, "r:gz") as tf:
        for member in tf.getmembers():
            # Reject absolute paths, '..' segments, or anything that resolves outside data_dir.
            target = (data_dir / member.name).resolve()
            try:
                target.relative_to(data_dir_resolved)
            except ValueError as err:
                raise ValueError(
                    f"Path traversal detected in archive: {member.name!r}"
                ) from err
            if member.islnk() or member.issym():
                raise ValueError(
                    f"Symbolic/hard links not permitted in fork archive: {member.name!r}"
                )
            if not (member.isfile() or member.isdir()):
                raise ValueError(
                    f"Unsupported tar member type in fork archive: {member.name!r}"
                )
        # Safe to extract — all members validated + Python data filter enforced
        tf.extractall(data_dir, filter="data")
    os.chmod(data_dir, 0o700)

    # ── Read manifest ──
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.exists():
        raise ValueError("Import package missing manifest.json — not a valid fork package")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("manifest.json must contain a JSON object")

    validate_manifest_did(manifest.get("nous_existence_did"))

    expected_hash = manifest.get("export_hash")
    if not isinstance(expected_hash, str) or len(expected_hash) != 64:
        raise ValueError("manifest.export_hash missing or invalid format")

    # ── Recompute export_hash ──
    # MUST match Grid-side algorithm in fork-archive-builder.ts:
    #   sha256 over sorted (path, content) tuples, EXCLUDING manifest.json itself.
    # The hash covers the Grid half only. memory/ is the owner's own Brain data,
    # added on the owner's machine, so the Grid never hashed it.
    h = hashlib.sha256()
    files_to_hash = sorted(
        p for p in data_dir.rglob("*")
        if p.is_file()
        and p.relative_to(data_dir).as_posix() != "manifest.json"
        and not p.relative_to(data_dir).as_posix().startswith("memory/")
    )
    for f in files_to_hash:
        rel = f.relative_to(data_dir).as_posix()  # forward-slash on all platforms
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update(f.read_bytes())
    computed = h.hexdigest()

    if computed != expected_hash:
        raise ValueError(
            f"export_hash mismatch: expected {expected_hash}, computed {computed}"
        )
    return manifest
