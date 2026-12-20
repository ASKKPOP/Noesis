from __future__ import annotations

import hashlib
import os
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from hypothesis import example, given, seed, settings, strategies as st
from nacl.signing import SigningKey
from nacl.exceptions import BadSignatureError

from noesis_brain import stage0_release as release
from noesis_brain.runtime_provenance import (
    ARCHIVE,
    ARCHIVE_SIGNATURE,
    DOMAIN,
    MANIFEST,
    SIGNATURE,
    _RuntimePaths,
    _manifest,
    _measure,
    file_identity,
    tree_hash,
)

SEED = int(os.getenv("PBT_SEED", "1729"))
KEY = SigningKey(bytes(range(32)))  # deterministic fixture only


def signed(identity, install):
    body = DOMAIN + release._canonical(
        {"format": 1, "release": identity.wire(), "pythonInstall": install}
    )
    return body, KEY.sign(body).signature


def fixture(folder):
    root = Path(folder).resolve()
    source = root / "brain"
    provenance = root / "provenance"
    base = root / "python"
    venv = source / ".venv"
    package = venv / "lib/site-packages/noesis_brain/__init__.py"
    executable = venv / "bin/python"
    binary = base / "bin/python3"
    for p in (source, provenance, package.parent, executable.parent, binary.parent):
        p.mkdir(parents=True, exist_ok=True)
    (source / "uv.lock").write_bytes(b"exact frozen lock")
    (source / "pyproject.toml").write_bytes(b"exact project")
    package.write_bytes(b"package code")
    (base / "stdlib.py").write_bytes(b"stdlib")
    binary.write_bytes(b"interpreter")
    binary.chmod(0o755)
    executable.symlink_to(binary)
    archive = b"exact signed archive fixture"
    (provenance / ARCHIVE).write_bytes(archive)
    (provenance / ARCHIVE_SIGNATURE).write_bytes(KEY.sign(archive).signature)
    identity = release.ReleaseIdentity(
        "1" * 40,
        "2" * 40,
        release._POLICY_DIGEST,
        release._PRIVACY_DIGEST,
        release.ArtifactIdentity("3" * 64, 13),
        release.ArtifactIdentity("4" * 64, 14),
        release.ArtifactIdentity(hashlib.sha256(archive).hexdigest(), len(archive)),
    )
    paths = _RuntimePaths(
        source, venv, base, executable, package, (package.parent.parent, base), True, True
    )
    install = {
        "sourceTree": tree_hash(source, skip_venv=True),
        "venvTree": tree_hash(venv, base=base),
        "baseTree": tree_hash(base),
        "interpreter": file_identity(binary).wire(),
    }
    message, signature = signed(identity, install)
    (provenance / MANIFEST).write_bytes(message)
    (provenance / SIGNATURE).write_bytes(signature)
    return provenance, paths, identity, install


@seed(SEED)
@settings(max_examples=1000, deadline=None, database=None)
@example(["interpreter"])
@example(["source"])
@given(
    st.lists(
        st.sampled_from(
            [
                "archive",
                "archive_signature",
                "source",
                "package",
                "base",
                "interpreter",
                "signature",
                "search",
                "isolation",
                "bytecode",
                "alias",
                "identity",
            ]
        ),
        min_size=1,
        max_size=5,
    )
)
def test_exact_measured_installation(ops):
    """P-GOALPROVENANCE-01 actual signed archive and filesystem measurements."""
    with TemporaryDirectory() as folder:
        proof, paths, identity, install = fixture(folder)
        assert _measure(proof, paths, bytes(KEY.verify_key)) is not None
        for op in ops:
            if op == "archive":
                (proof / ARCHIVE).write_bytes(b"substitute signed archive")
            elif op == "archive_signature":
                (proof / ARCHIVE_SIGNATURE).write_bytes(b"x" * 64)
            elif op == "source":
                (paths.source / "uv.lock").write_bytes(b"altered lock")
            elif op == "package":
                paths.package.write_bytes(b"altered code")
            elif op == "base":
                (paths.base / "stdlib.py").write_bytes(b"altered base")
            elif op == "interpreter":
                (paths.base / "bin/python3").write_bytes(b"substituted interpreter")
            elif op == "signature":
                (proof / SIGNATURE).write_bytes(b"x" * 64)
            elif op == "search":
                paths = replace(paths, search=(Path(folder).resolve(),))
            elif op == "isolation":
                paths = replace(paths, isolated=False)
            elif op == "bytecode":
                paths = replace(paths, no_bytecode=False)
            elif op == "identity":
                message, sig = signed(
                    replace(identity, python=release.ArtifactIdentity("5" * 64, 10)), install
                )
                (proof / MANIFEST).write_bytes(message)
                (proof / SIGNATURE).write_bytes(sig)
            else:
                alias = paths.venv / "foreign"
                if not alias.exists():
                    alias.symlink_to(paths.source / "uv.lock")
            assert _measure(proof, paths, bytes(KEY.verify_key)) is None


@seed(SEED)
@settings(max_examples=10000, deadline=None, database=None)
@given(
    st.binary(min_size=1, max_size=40),
    st.sampled_from(["signature", "domain", "schema", "canonical", "none"]),
)
def test_manifest_canonical_signed_inputs(nonce, mutation):
    """P-GOALPROVENANCE-01 reject changed signed shape independently of local files."""
    h = hashlib.sha256(nonce).hexdigest()
    identity = release.ReleaseIdentity(
        "1" * 40,
        "2" * 40,
        release._POLICY_DIGEST,
        release._PRIVACY_DIGEST,
        release.ArtifactIdentity("3" * 64, 13),
        release.ArtifactIdentity("4" * 64, 14),
        release.ArtifactIdentity(h, len(nonce)),
    )
    install = {
        "sourceTree": "a" * 64,
        "venvTree": "b" * 64,
        "baseTree": "c" * 64,
        "interpreter": {"sha256": "d" * 64, "bytes": 9},
    }
    message, signature = signed(identity, install)
    if mutation == "domain":
        message = b"other domain\n" + message[len(DOMAIN) :]
        signature = KEY.sign(message).signature
    elif mutation == "schema":
        message = DOMAIN + release._canonical(
            {"format": 1, "release": identity.wire(), "pythonInstall": {**install, "extra": False}}
        )
        signature = KEY.sign(message).signature
    elif mutation == "canonical":
        message = message + b" "
        signature = KEY.sign(message).signature
    elif mutation == "signature":
        signature = bytes([signature[0] ^ 1]) + signature[1:]
    try:
        _manifest(message, signature, bytes(KEY.verify_key))
        accepted = True
    except (ValueError, TypeError, BadSignatureError):
        accepted = False
    assert accepted == (mutation == "none")
