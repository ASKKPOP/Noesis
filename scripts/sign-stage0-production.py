#!/usr/bin/env python3
"""Sign only the protected, independently verified release bundle's three documents."""
from __future__ import annotations
import base64
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from importlib.machinery import SourceFileLoader

root=Path(__file__).resolve().parents[1]
preparation=SourceFileLoader('paired_preparation',str(root/'scripts/stage0-paired-release.py')).load_module()


def main() -> None:
    directory=Path(sys.argv[1])
    context=preparation.checkout(root,preparation.protected_run(dict(os.environ)))
    pin=base64.b64decode(preparation.pinned_key(root),validate=True)
    summary=preparation.preparation_summary(directory,context,preparation.pinned_key(root))
    for kind in preparation.KINDS:
        if preparation.verify_directory(root,kind,directory/kind,context)!=summary['builds'][kind]['provenance']:
            raise ValueError('release_artifacts_changed')
    unsigned=directory/'stage0-release.unsigned'
    marker=preparation.strict_json((directory/'preparation-only.json').read_bytes())
    if marker != {'unsignedSha256':preparation.measured(unsigned)['sha256'],'releaseRevision':context['releaseRevision'],'signingReady':False}:
        raise ValueError('release_not_verified')
    key=os.environ.pop('KEY',None)
    if not key:
        raise ValueError('signing_key_unavailable')
    with tempfile.TemporaryDirectory() as temp:
        secret=Path(temp)/'key.pem'
        fd=os.open(secret,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as stream: stream.write(key+'\n')
        public=Path(temp)/'public.pem'
        subprocess.run(['openssl','pkey','-in',str(secret),'-pubout','-out',str(public)],check=True)
        der=subprocess.check_output(['openssl','pkey','-pubin','-in',str(public),'-outform','DER'])
        if der != bytes.fromhex('302a300506032b6570032100')+pin:
            raise ValueError('signing_key_pin_mismatch')
        for message,signature in ((unsigned,directory/'stage0-release.sig'),
            (directory/'stage0-runtime-provenance.json',directory/'stage0-runtime-provenance.sig'),
            (directory/'python/noesis-brain.tar.gz',directory/'noesis-brain.tar.gz.sig'),
            (directory/'python-runtime.tar.gz',directory/'python-runtime.tar.gz.sig')):
            if signature.exists(): raise ValueError('existing_signature')
            subprocess.run(['openssl','pkeyutl','-sign','-inkey',str(secret),'-rawin','-in',str(message),'-out',str(signature)],check=True)
            subprocess.run(['openssl','pkeyutl','-verify','-pubin','-inkey',str(public),'-rawin','-in',str(message),'-sigfile',str(signature)],check=True)
    (directory/'stage0-release.json').write_bytes(unsigned.read_bytes())

if __name__=='__main__':
    try: main()
    except Exception: raise SystemExit('stage0_production_signing_hold')
