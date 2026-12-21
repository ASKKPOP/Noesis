#!/usr/bin/env bash
# Execute from the reviewed checkout. Deploy the exact signed OCI image on the remote production host.
set -euo pipefail
[[ $# == 2 && $1 =~ ^stage0-pair-v[0-9]+\.[0-9]+\.[0-9]+$ && $2 =~ ^[0-9a-f]{40}$ ]]
tag=$1
commit=$2
KEY="${NOESIS_DEPLOY_KEY:-$HOME/shell/sierrabiolab/sierrabiolab-aws.pem}"
HOST="${NOESIS_DEPLOY_HOST:-ec2-user@52.9.147.202}"
[[ $(gh api "repos/ASKKPOP/Noesis/git/ref/tags/$tag" --jq .object.sha) == "$commit" ]]
[[ $(gh api repos/ASKKPOP/Noesis/branches/main --jq .commit.sha) == "$commit" ]]
ssh -i "$KEY" -o BatchMode=yes "$HOST" bash -s -- "$tag" "$commit" <<'REMOTE'
set -euo pipefail
TAG=$1
COMMIT=$2
cd ~/noesiis
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain --untracked-files=no)"
git fetch origin main
test "$(git rev-parse origin/main)" = "$COMMIT"
git merge --ff-only origin/main
test "$(git rev-parse HEAD)" = "$COMMIT"
release_dir="$HOME/noesis-paired-releases/$TAG"
umask 077
mkdir -p "$release_dir"
for name in stage0-release.json stage0-release.sig grid.manifest.json grid.oci.tar stage0-runtime-provenance.json stage0-runtime-provenance.sig python-runtime.tar.gz python-runtime.tar.gz.sig; do
  if [[ ! -f "$release_dir/$name" ]]; then
    curl -fsSL --retry 3 "https://github.com/ASKKPOP/Noesis/releases/download/$TAG/$name" -o "$release_dir/$name.partial"
    mv "$release_dir/$name.partial" "$release_dir/$name"
  fi
done
brain_tag="brain-${TAG#stage0-pair-}"
for name in noesis-brain.tar.gz noesis-brain.tar.gz.sig; do
  if [[ ! -f "$release_dir/$name" ]]; then
    curl -fsSL --retry 3 "https://github.com/ASKKPOP/Noesis/releases/download/$brain_tag/$name" -o "$release_dir/$name.partial"
    mv "$release_dir/$name.partial" "$release_dir/$name"
  fi
done
python3 - "$release_dir" "$COMMIT" <<'PY'
import base64,hashlib,json,pathlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);commit=sys.argv[2]
pin=base64.b64decode('gmJfQJAHn7iM88988dRJlnX/hH3m9SFCmxIuIlFawys=')
public=root/'release-public.der';public.write_bytes(bytes.fromhex('302a300506032b6570032100')+pin)
subprocess.run(['openssl','pkeyutl','-verify','-pubin','-keyform','DER','-inkey',str(public),'-rawin','-in',str(root/'stage0-release.json'),'-sigfile',str(root/'stage0-release.sig')],check=True)
raw=(root/'stage0-release.json').read_bytes();domain=b'NOESIS-STAGE0-RELEASE-v1\n'
assert raw.startswith(domain);envelope=json.loads(raw[len(domain):]);assert envelope['gitCommit']==commit and len(envelope['executors'])==68
manifest=(root/'grid.manifest.json').read_bytes();identity=envelope['artifacts']['grid'];assert {'bytes':len(manifest),'sha256':hashlib.sha256(manifest).hexdigest()}==identity
(root/'grid-digest').write_text('sha256:'+identity['sha256'])
PY
# Verify the complete portable Python runtime before any privileged extraction.
for name in stage0-runtime-provenance.json python-runtime.tar.gz noesis-brain.tar.gz; do
  sig="$name.sig"; [[ "$name" != stage0-runtime-provenance.json ]] || sig=stage0-runtime-provenance.sig
  openssl pkeyutl -verify -pubin -keyform DER -inkey "$release_dir/release-public.der" -rawin -in "$release_dir/$name" -sigfile "$release_dir/$sig"
done
# This is the exact fixed Linux placement measured by the protected build.
# Existing deployment data may be reused only if the same signed release verifies.
if [[ ! -e /opt/noesis-stage0 ]]; then
  sudo tar --no-same-owner -xzf "$release_dir/python-runtime.tar.gz" -C /opt
  sudo install -d -m 0755 /opt/noesis-stage0/provenance
  for name in stage0-release.json stage0-release.sig stage0-runtime-provenance.json stage0-runtime-provenance.sig noesis-brain.tar.gz noesis-brain.tar.gz.sig; do
    sudo install -m 0444 "$release_dir/$name" /opt/noesis-stage0/provenance/"$name"
  done
fi
cmp "$release_dir/stage0-release.json" /opt/noesis-stage0/provenance/stage0-release.json
/opt/noesis-stage0/brain/.venv/bin/python -I -B -c 'from noesis_brain.runtime_provenance import measured_current_release; assert measured_current_release() is not None; print("Verified exact paired Python installation on production host")'
DIGEST=$(cat "$release_dir/grid-digest")
REGISTRY=noesis-stage0-release-registry
if ! docker inspect "$REGISTRY" >/dev/null 2>&1; then
  docker run -d --restart unless-stopped --name "$REGISTRY" -p 127.0.0.1:15000:5000 registry:2 >/dev/null
fi
# The signed OCI manifest bytes must survive transport unchanged. Docker pull establishes RepoDigests.
docker run --rm --network host -v "$release_dir:/release:ro" quay.io/skopeo/stable copy --preserve-digests --dest-tls-verify=false \
  oci-archive:/release/grid.oci.tar "docker://127.0.0.1:15000/noesis-grid:$TAG"
image="127.0.0.1:15000/noesis-grid@$DIGEST"
docker pull "$image"
docker image inspect "$image" --format '{{json .RepoDigests}}' | python3 -c 'import json,sys; assert sys.argv[1] in json.load(sys.stdin)' "$image"
override="$release_dir/compose-paired.yml"
printf 'services:\n  grid:\n    image: "%s"\n' "$image" > "$override"
compose=(docker compose -f docker-compose.yml -f docker-compose.aws.yml -f "$override" --env-file .env)
"${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate grid
container=$(docker inspect noesis-grid --format '{{.Id}}')
# Ensure the staged image is healthy before the trusted host inserts its non-volume proof.
for _ in $(seq 1 60); do
  [[ $(docker inspect "$container" --format '{{.State.Health.Status}}') == healthy ]] && break
  sleep 2
done
[[ $(docker inspect "$container" --format '{{.State.Health.Status}}') == healthy ]]
rm -f "$release_dir/proof.json"
docker run --rm --user 0 --entrypoint node --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock \
  --mount "type=bind,source=$release_dir,target=/release" "$image" grid/dist/deployment/prepare-stage0-grid-proof.js \
  "$container" /release/stage0-release.json /release/stage0-release.sig /release/grid.manifest.json /release/proof.json
# Docker cp does not trust host ownership; explicitly establish the fixed root-owned read-only file.
sudo docker cp "$release_dir/proof.json" "$container:/app/.stage0-release-proof.json"
docker exec --user 0 "$container" chown 0:0 /app/.stage0-release-proof.json
docker exec --user 0 "$container" chmod 0444 /app/.stage0-release-proof.json
docker exec "$container" node --input-type=module -e 'import {currentProtectedGridProof} from "./grid/dist/deployment/stage0-grid-proof.js"; const proof=await currentProtectedGridProof(); if(!proof)process.exit(1); console.log(JSON.stringify({revision:proof.revision,git_commit:proof.git_commit,artifact:proof.artifact.sha256}));'
"${compose[@]}" up -d --no-deps --no-build --force-recreate nginx
printf '%s\n' "$TAG" > "$HOME/noesis-paired-releases/current-tag"
REMOTE
curl -fsS https://api.noesiis.com/health
