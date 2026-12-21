#!/usr/bin/env python3
"""Independently verify signed paired bytes and exact same-run downloaded artifacts."""
from __future__ import annotations
import base64
import hashlib
import importlib.util
import json
import os
import stat
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location('paired_preparation',ROOT/'scripts/stage0-paired-release.py')
assert SPEC and SPEC.loader
P=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)
DOMAIN=b'NOESIS-STAGE0-RELEASE-v1\n'
PROVENANCE=b'NOESIS-STAGE0-RUNTIME-PROVENANCE-v1\n'


def message(directory:Path, name:str, domain:bytes, public:Path) -> dict:
    path=directory/f'{name}.json'
    signature=directory/f'{name}.sig'
    raw=path.read_bytes()
    if not raw.startswith(domain) or signature.stat().st_size!=64: raise ValueError('invalid_release')
    subprocess.run(['openssl','pkeyutl','-verify','-pubin','-keyform','DER','-inkey',str(public),'-rawin','-in',str(path),'-sigfile',str(signature)],check=True,stdout=subprocess.DEVNULL)
    data=P.strict_json(raw[len(domain):])
    if P.canonical(data)!=raw[len(domain):]: raise ValueError('noncanonical_release')
    return data


def verify(directory:Path, artifact:Path, kind:str) -> None:
    context=P.checkout(ROOT,P.protected_run(dict(os.environ)))
    pin=base64.b64decode(P.pinned_key(ROOT),validate=True)
    with tempfile.TemporaryDirectory() as tmp:
        public=Path(tmp)/'public.der';public.write_bytes(bytes.fromhex('302a300506032b6570032100')+pin)
        release=message(directory,'stage0-release',DOMAIN,public)
        manifest=message(directory,'stage0-runtime-provenance',PROVENANCE,public)
        identity={key:release[key] for key in ('gitCommit','gitTree','policyDigest','privacyDigest','artifacts')}
        if (identity['gitCommit']!=context['gitCommit'] or identity['gitTree']!=context['gitTree']
            or release.get('releaseRevision')!=context['releaseRevision'] or manifest.get('format')!=1
            or manifest.get('release')!=identity or len(release.get('executors',[]))!=68): raise ValueError('inexact_pair')
        subprocess.run(['openssl','pkeyutl','-verify','-pubin','-keyform','DER','-inkey',str(public),'-rawin','-in',str(directory/'python-runtime.tar.gz'),'-sigfile',str(directory/'python-runtime.tar.gz.sig')],check=True,stdout=subprocess.DEVNULL)
        if kind=='mac-zip':
            with zipfile.ZipFile(artifact) as archive:
                expected='Nous.app/Contents/MacOS/noesis-brain'
                members=[row for row in archive.infolist() if row.filename==expected]
                if len(members)!=1 or hashlib.sha256(archive.read(members[0])).hexdigest()!=identity['artifacts']['rust']['sha256'] or members[0].file_size!=identity['artifacts']['rust']['bytes']:
                    raise ValueError('wrong_mac_executable')
                for name in ('stage0-release.json','stage0-release.sig','stage0-runtime-provenance.json','stage0-runtime-provenance.sig'):
                    rows=[row for row in archive.infolist() if row.filename==f'Nous.app/Contents/Resources/{name}']
                    if len(rows)!=1 or archive.read(rows[0])!=(directory/name).read_bytes(): raise ValueError('wrong_mac_release_resources')
            return
        if P.measured(artifact)!=identity['artifacts'][kind]: raise ValueError('wrong_artifact')
        if kind=='grid' and P.oci_manifest(artifact.with_name('grid.oci.tar'), context)!=artifact.read_bytes(): raise ValueError('wrong_oci_archive')
        if kind=='python':
            subprocess.run(['openssl','pkeyutl','-verify','-pubin','-keyform','DER','-inkey',str(public),'-rawin','-in',str(artifact),'-sigfile',str(directory/'noesis-brain.tar.gz.sig')],check=True,stdout=subprocess.DEVNULL)


def retrieve(kind:str, directory:Path, artifact_id:int, digest:str) -> None:
    context=P.checkout(ROOT,P.protected_run(dict(os.environ)))
    endpoint=f"repos/{context['repository']}/actions/artifacts/{artifact_id}"
    meta=P.gh_json(endpoint)
    P.validate_artifact_metadata(meta,kind,context,artifact_id,digest)
    with tempfile.TemporaryDirectory() as tmp:
        raw=Path(tmp)/'artifact.zip'
        with raw.open('xb') as stream: P.run(['gh','api','-X','GET',endpoint+'/zip'],output=stream)
        if P.measured(raw)['sha256']!=digest: raise ValueError('download_digest_mismatch')
        with zipfile.ZipFile(raw) as archive:
            rows=archive.infolist()
            if kind=='signed':
                names={'stage0-release.json','stage0-release.sig','stage0-runtime-provenance.json','stage0-runtime-provenance.sig','noesis-brain.tar.gz.sig','python-runtime.tar.gz','python-runtime.tar.gz.sig'}
            elif kind=='mac-final': names={'Nous-macOS.zip'}
            else: names={*P.FILES[kind],'provenance.json'}
            if len(rows)!=len(names) or {r.filename for r in rows}!=names: raise ValueError('download_members_changed')
            directory.mkdir(mode=0o700)
            for row in rows:
                if row.is_dir() or stat.S_IFMT(row.external_attr>>16) not in (0,stat.S_IFREG) or row.file_size<=0: raise ValueError('invalid_download_member')
                with archive.open(row) as stream, (directory/row.filename).open('xb') as output:
                    shutil.copyfileobj(stream,output)
            if kind in P.KINDS: P.verify_directory(ROOT,kind,directory,context)
    if P.gh_json(endpoint)!=meta: raise ValueError('download_metadata_changed')


if __name__=='__main__':
    try:
        if sys.argv[1]=='artifact':
            retrieve(sys.argv[2],Path(sys.argv[3]),int(sys.argv[4]),sys.argv[5])
        else:
            verify(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3])
    except Exception:
        raise SystemExit('stage0_signed_bundle_verification_hold')
