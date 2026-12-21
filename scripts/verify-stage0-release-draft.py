#!/usr/bin/env python3
"""Check a protected draft's exact tag, target and uploaded asset digests before publication."""
from __future__ import annotations
import importlib.util
import os
import sys
import tempfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location('paired_preparation',ROOT/'scripts/stage0-paired-release.py')
assert SPEC and SPEC.loader
P=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(P)


def main() -> None:
    tag=sys.argv[1]
    paths=[Path(arg) for arg in sys.argv[2:]]
    context=P.checkout(ROOT,P.protected_run(dict(os.environ)))
    releases=P.gh_json(f"repos/{context['repository']}/releases?per_page=100")
    drafts=[release for release in releases if release.get('tag_name')==tag]
    if len(drafts)!=1: raise ValueError('release_draft_ambiguous')
    draft=drafts[0]
    expected={path.name:P.measured(path) for path in paths}
    assets=draft.get('assets',[])
    if (not draft.get('draft') or draft.get('target_commitish')!=context['gitCommit'] or len(paths)!=len(expected)
        or len(assets)!=len(expected) or {asset['name'] for asset in assets}!=set(expected)):
        raise ValueError('release_draft_changed')
    for asset in assets:
        identity=expected[asset['name']]
        if asset.get('state')!='uploaded' or asset.get('size')!=identity['bytes']:
            raise ValueError('release_asset_incomplete')
        if asset.get('digest')==f"sha256:{identity['sha256']}": continue
        if asset.get('digest'): raise ValueError('release_asset_digest_changed')
        with tempfile.TemporaryDirectory() as tmp:
            filename=Path(tmp)/'asset'
            with filename.open('xb') as stream:
                P.run(['gh','api','-X','GET','-H','Accept: application/octet-stream',f"repos/{context['repository']}/releases/assets/{asset['id']}"],output=stream)
            if P.measured(filename)!=identity: raise ValueError('release_asset_bytes_changed')

if __name__=='__main__':
    try: main()
    except Exception: raise SystemExit('stage0_release_draft_verification_hold')
