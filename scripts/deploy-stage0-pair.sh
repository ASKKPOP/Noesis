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
set -Eeuo pipefail
TAG=$1
COMMIT=$2
cd ~/noesiis
exec 9>"$HOME/.noesis-deploy.lock"
flock -x 9
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain --untracked-files=no)"
git fetch origin main
test "$(git rev-parse origin/main)" = "$COMMIT"
git merge --ff-only origin/main
test "$(git rev-parse HEAD)" = "$COMMIT"
release_dir="$HOME/noesis-paired-releases/$TAG"
umask 077
mkdir -p "$release_dir"
for name in stage0-release.json stage0-release.sig grid.manifest.json grid.oci.tar stage0-runtime-provenance.json stage0-runtime-provenance.sig python-runtime.tar.gz python-runtime.tar.gz.sig noesis-brain.tar.gz noesis-brain.tar.gz.sig; do
  if [[ ! -f "$release_dir/$name" ]]; then
    curl -fsSL --retry 3 "https://github.com/ASKKPOP/Noesis/releases/download/$TAG/$name" -o "$release_dir/$name.partial"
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
# This is the fixed Linux placement measured in the protected builder. Keep the
# installation-wide high-water state outside the replaceable runtime directory.
python_root=/opt/noesis-stage0
python_backup="/opt/.noesis-stage0-backup-$TAG"
python_changed=false
pair_committed=false
# P-PAIRDEPLOY-01: retain the previous runtime until the paired Grid proof and
# current marker commit. Any pre-commit exit must restore the Python side too.
restore_python() {
  if [[ "$python_changed" == true ]]; then
    if [[ -e "$python_root" ]]; then
      local failed
      failed=$(sudo mktemp -d "$(dirname "$python_root")/.noesis-stage0-failed-$TAG.XXXXXXXX") || return 1
      sudo mv "$python_root" "$failed/runtime" || return 1
    fi
    if [[ -e "$python_backup" ]]; then sudo mv "$python_backup" "$python_root" || return 1; fi
    python_changed=false
  fi
}
restore_python_on_exit() {
  local status=$?
  trap - EXIT
  if [[ "$pair_committed" != true ]] && ! restore_python; then
    echo 'Paired Python rollback failed; deployment remains held.' >&2
    exit 1
  fi
  exit "$status"
}
trap restore_python_on_exit EXIT
# An interrupted prior attempt may have left its backup before committing the tag.
if [[ -e "$python_backup" ]] && { [[ ! -f "$HOME/noesis-paired-releases/current-tag" ]] || [[ $(cat "$HOME/noesis-paired-releases/current-tag") != "$TAG" ]]; }; then
  if pgrep -f '^/opt/noesis-stage0/brain/.venv/bin/python' >/dev/null; then
    echo 'Paired Python runtime is in use; stop its managed process before recovery.' >&2; exit 1
  fi
  python_changed=true
  restore_python
fi
if [[ ! -e "$python_root" ]] || ! cmp -s "$release_dir/stage0-release.json" "$python_root/provenance/stage0-release.json"; then
  if [[ -e "$python_root" ]]; then
    test -f "$python_root/provenance/stage0-release.json"
    test ! -e "$python_backup"
    if pgrep -f '^/opt/noesis-stage0/brain/.venv/bin/python' >/dev/null; then
      echo 'Paired Python runtime is in use; stop its managed process before swapping.' >&2; exit 1
    fi
    sudo mv "$python_root" "$python_backup"
  fi
  python_changed=true
  if ! sudo tar --no-same-owner -xzf "$release_dir/python-runtime.tar.gz" -C /opt; then exit 1; fi
  sudo install -d -m 0755 "$python_root/provenance"
  for name in stage0-release.json stage0-release.sig stage0-runtime-provenance.json stage0-runtime-provenance.sig noesis-brain.tar.gz noesis-brain.tar.gz.sig; do
    sudo install -m 0444 "$release_dir/$name" "$python_root/provenance/$name"
  done
fi
if ! cmp "$release_dir/stage0-release.json" "$python_root/provenance/stage0-release.json" ||
  ! "$python_root/brain/.venv/bin/python" -I -B -c 'from noesis_brain.runtime_provenance import measured_current_release; assert measured_current_release() is not None; print("Verified exact paired Python installation on production host")'; then
  exit 1
fi
# An explicit first installation marker is durable independently of the SQLite file.
state_dir=/var/lib/noesis-stage0
state_file="$state_dir/release.sqlite"
marker=/var/lib/noesis-stage0-provisioned
if [[ ! -e "$marker" && ! -e "$state_file" ]]; then
  sudo install -d -m 0700 -o "$(id -un)" "$state_dir"
  printf 'created\n' | sudo tee "$marker" >/dev/null
  sudo chmod 0444 "$marker"
  "$python_root/brain/.venv/bin/python" -I -B -c 'from pathlib import Path; from noesis_brain.stage0_release import initialize_stage0_release_state; assert initialize_stage0_release_state(Path("/var/lib/noesis-stage0/release.sqlite"))'
fi
test -f "$marker" && test -f "$state_file" && [[ $(stat -c %a "$state_file") == 600 ]]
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
previous_image=$(docker inspect noesis-grid --format '{{.Image}}')
previous_tag=""
if [[ -f "$HOME/noesis-paired-releases/current-tag" ]]; then
  previous_tag=$(cat "$HOME/noesis-paired-releases/current-tag")
  [[ "$previous_tag" =~ ^stage0-pair-v[0-9]+\.[0-9]+\.[0-9]+$ ]]
fi
prior_override="$release_dir/recovery-compose.yml"
docker tag "$previous_image" "noesis-grid-recovery:$TAG"
printf 'services:\n  grid:\n    image: "noesis-grid-recovery:%s"\n' "$TAG" > "$prior_override"
wait_healthy() {
  local container=$1
  for _ in $(seq 1 60); do
    [[ $(docker inspect "$container" --format '{{.State.Health.Status}}') == healthy ]] && return 0
    sleep 2
  done
  return 1
}
install_grid_proof() {
  local container=$1 release=$2 proof_image=$3
  rm -f "$release/proof.json"
  docker run --rm --user 0 --entrypoint node --mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock \
    --mount "type=bind,source=$release,target=/release" "$proof_image" grid/dist/deployment/prepare-stage0-grid-proof.js \
    "$container" /release/stage0-release.json /release/stage0-release.sig /release/grid.manifest.json /release/proof.json
  sudo docker cp "$release/proof.json" "$container:/app/.stage0-release-proof.json"
  docker exec --user 0 "$container" chown 0:0 /app/.stage0-release-proof.json
  docker exec --user 0 "$container" chmod 0444 /app/.stage0-release-proof.json
  docker exec "$container" node --input-type=module -e 'import {currentProtectedGridProof} from "./grid/dist/deployment/stage0-grid-proof.js"; const proof=await currentProtectedGridProof(); if(!proof)process.exit(1); console.log(JSON.stringify({revision:proof.revision,git_commit:proof.git_commit,artifact:proof.artifact.sha256}));'
}
rollback_grid() {
  trap - ERR
  set +e
  if [[ -n "$previous_tag" ]]; then
    local prior="$HOME/noesis-paired-releases/$previous_tag"
    local previous_digest=$(cat "$prior/grid-digest")
    local previous_paired_image="127.0.0.1:15000/noesis-grid@$previous_digest"
    local recovery=(docker compose -f docker-compose.yml -f docker-compose.aws.yml -f "$prior/compose-paired.yml" --env-file .env)
    "${recovery[@]}" up -d --no-deps --no-build --pull never --force-recreate grid &&
      local restored=$(docker inspect noesis-grid --format '{{.Id}}') && wait_healthy "$restored" && install_grid_proof "$restored" "$prior" "$previous_paired_image"
    "${recovery[@]}" up -d --no-deps --no-build --force-recreate nginx
  else
    local recovery=(docker compose -f docker-compose.yml -f docker-compose.aws.yml -f "$prior_override" --env-file .env)
    "${recovery[@]}" up -d --no-deps --no-build --pull never --force-recreate grid && wait_healthy noesis-grid
    "${recovery[@]}" up -d --no-deps --no-build --force-recreate nginx
  fi
  echo 'Paired Grid rollout failed; attempted restoration of the previous production image.' >&2
  exit 1
}
trap rollback_grid ERR
"${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate grid
container=$(docker inspect noesis-grid --format '{{.Id}}')
wait_healthy "$container"
install_grid_proof "$container" "$release_dir" "$image"
"${compose[@]}" up -d --no-deps --no-build --force-recreate nginx
printf '%s\n' "$TAG" > "$HOME/noesis-paired-releases/current-tag.new"
mv "$HOME/noesis-paired-releases/current-tag.new" "$HOME/noesis-paired-releases/current-tag"
pair_committed=true
trap - ERR
if [[ -e "$python_backup" ]]; then
  sudo mv "$python_backup" "$release_dir/python-previous" || echo 'Previous Python runtime retained at its backup path.' >&2
fi
trap - EXIT
REMOTE
curl -fsS https://api.noesiis.com/health
