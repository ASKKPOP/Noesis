#!/usr/bin/env bash
# Host-side launcher for an existing authorized Python Nous using the paired installation.
# The caller retains the normal joined Brain configuration and local data directory.
set -euo pipefail
ROOT=/opt/noesis-stage0
STATE=/var/lib/noesis-stage0/release.sqlite
[[ -f /var/lib/noesis-stage0-provisioned && -f "$STATE" && $(stat -c %a "$STATE") == 600 ]]
"$ROOT/brain/.venv/bin/python" -I -B -c 'from noesis_brain.runtime_provenance import measured_current_release; assert measured_current_release() is not None'
export NOESIS_STAGE0_STATE_FILE="$STATE"
exec "$ROOT/brain/.venv/bin/python" -I -B -m noesis_brain "$@"
