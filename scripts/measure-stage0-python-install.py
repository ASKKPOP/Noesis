#!/usr/bin/env python3
"""Measure the actual isolated, fixed-placement Python release before signing."""
from __future__ import annotations
import json
import sys
from pathlib import Path
from noesis_brain import stage0_release as release
from noesis_brain.runtime_provenance import DOMAIN, file_identity, tree_hash


def main() -> None:
    envelope_path, archive_path, destination = map(Path, sys.argv[1:])
    if not sys.flags.isolated or not sys.dont_write_bytecode:
        raise ValueError("python_install_not_isolated")
    venv = Path(sys.prefix)
    source = venv.parent
    base = Path(sys.base_prefix)
    interpreter = Path(sys.executable).resolve(strict=True)
    if source != Path('/opt/noesis-stage0/brain') or venv != source/'.venv' or not interpreter.is_relative_to(base):
        raise ValueError("python_install_wrong_placement")
    raw = envelope_path.read_bytes()
    if not raw.startswith(release._DOMAIN):
        raise ValueError("wrong_release_domain")
    envelope = json.loads(raw[len(release._DOMAIN):])
    identity = {key: envelope[key] for key in ("gitCommit","gitTree","policyDigest","privacyDigest","artifacts")}
    if file_identity(archive_path).wire() != identity['artifacts']['python']:
        raise ValueError("python_archive_identity_changed")
    manifest = {"format":1,"release":identity,"pythonInstall":{
        "sourceTree":tree_hash(source,skip_venv=True),"venvTree":tree_hash(venv,base=base),
        "baseTree":tree_hash(base),"interpreter":file_identity(interpreter).wire()}}
    with destination.open('xb') as stream:
        stream.write(DOMAIN+release._canonical(manifest))


if __name__ == '__main__':
    main()
