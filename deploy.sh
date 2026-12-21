#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Noēsis — production deploy (AWS, noesiis.com)
#
# Pushes go to GitHub (origin/main). This script SSHes into the EC2 host,
# fast-forwards the checkout, rebuilds + restarts the named services using the
# AWS compose overlay (nginx behind the ALB; TLS at the ALB), and force-recreates
# noesis-nginx with --no-deps whenever upstream app/static containers change so
# nginx never holds stale upstream container IPs.
#
#   ./deploy.sh                         # rebuild dashboard + guide (default)
#   ./deploy.sh grid dashboard          # app deploy (never include nous-*)
#   ./deploy.sh guide wiki              # static docs + MkDocs wiki only
#   ./deploy.sh nginx guide wiki mysql grid dashboard
#
# Guardrails (Potato Method Correction Log, 2026-12-12):
#   1. Retired `steward` service is refused (Steward routes live in `dashboard` under `/system/*`).
#   2. `nous-*` containers are refused unless `NOESIS_ALLOW_NOUS_DEPLOY=1` is set AND remote `.env`
#      defines a non-empty `BRAIN_HTTP_SECRET` (prod `.env` omits it by design).
#   3. Recreating any upstream behind nginx (`grid`, `dashboard`, `guide`, `wiki`) automatically
#      runs `docker compose ... up -d --no-deps --force-recreate nginx` (`--no-deps` prevents
#      compose from recreating `grid` when only `dashboard`/`guide`/`wiki` was deployed).
#
# Overridable via env: NOESIS_DEPLOY_KEY, NOESIS_DEPLOY_HOST, NOESIS_DEPLOY_DIR,
# NOESIS_DEPLOY_BRANCH, NOESIS_ALLOW_NOUS_DEPLOY.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

KEY="${NOESIS_DEPLOY_KEY:-$HOME/shell/sierrabiolab/sierrabiolab-aws.pem}"
HOST="${NOESIS_DEPLOY_HOST:-ec2-user@52.9.147.202}"
DIR="${NOESIS_DEPLOY_DIR:-~/noesiis}"
BRANCH="${NOESIS_DEPLOY_BRANCH:-main}"
COMPOSE="-f docker-compose.yml -f docker-compose.aws.yml --env-file .env"
SERVICES="${*:-dashboard guide}"

NEEDS_NOUS=0
NEEDS_NGINX_REFRESH=0
NEEDS_GRID=0
for svc in $SERVICES; do
    case "$svc" in
        steward)
            echo "✖ Service 'steward' is retired — Steward routes live in 'dashboard' (/system/*)." >&2
            exit 1
            ;;
        nous-*)
            NEEDS_NOUS=1
            ;;
        grid)
            NEEDS_GRID=1
            NEEDS_NGINX_REFRESH=1
            ;;
        dashboard|guide|wiki)
            NEEDS_NGINX_REFRESH=1
            ;;
    esac
done

if [ "$NEEDS_NOUS" -eq 1 ] && [ "${NOESIS_ALLOW_NOUS_DEPLOY:-0}" != "1" ]; then
    echo "✖ Refusing to deploy nous-* containers without NOESIS_ALLOW_NOUS_DEPLOY=1 and remote BRAIN_HTTP_SECRET." >&2
    exit 1
fi

[ -f "$KEY" ] || { echo "✖ SSH key not found: $KEY"; exit 1; }

if [ "$NEEDS_GRID" -eq 1 ] && [ -n "${NOESIS_STAGE0_PAIR_TAG:-}" ]; then
    commit=$(gh api repos/ASKKPOP/Noesis/branches/main --jq .commit.sha)
    "$(dirname "$0")/scripts/deploy-stage0-pair.sh" "$NOESIS_STAGE0_PAIR_TAG" "$commit"
    other=""
    for svc in $SERVICES; do [ "$svc" = grid ] || other="$other $svc"; done
    if [ -z "$other" ]; then exit 0; fi
    SERVICES="$other"
    NEEDS_GRID=0
fi

echo "▶ Deploying [$SERVICES] to $HOST:$DIR (branch $BRANCH)"

ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "$HOST" bash -se <<EOF
set -euo pipefail
cd $DIR
exec 9>"\$HOME/.noesis-deploy.lock"
flock -x 9
paired=false
if [ -f "\$HOME/noesis-paired-releases/current-tag" ]; then
    paired=true
    if [ "$NEEDS_GRID" -eq 1 ]; then
        echo "✖ Grid requires the protected paired release tagged for current main." >&2
        exit 1
    fi
fi
if [ "$NEEDS_NOUS" -eq 1 ]; then
    if ! grep -qE '^BRAIN_HTTP_SECRET=.+$' .env 2>/dev/null; then
        echo "✖ Remote .env has no non-empty BRAIN_HTTP_SECRET — refusing nous-* deploy." >&2
        exit 1
    fi
fi
echo "── pull ──────────────────────────────────────────"
git fetch origin $BRANCH
git checkout $BRANCH
git pull --ff-only origin $BRANCH
git log -1 --oneline
echo "── build + up: $SERVICES ─────────────────────────"
if [ "\$paired" = true ]; then
    docker compose $COMPOSE up -d --no-deps --build $SERVICES
else
    docker compose $COMPOSE up -d --build $SERVICES
fi
if [ "$NEEDS_NGINX_REFRESH" -eq 1 ]; then
    echo "── refresh nginx upstreams (--no-deps) ───────────"
    docker compose $COMPOSE up -d --no-deps --force-recreate nginx
fi
echo "── status ────────────────────────────────────────"
docker compose $COMPOSE ps
EOF

echo "✔ Deploy complete — https://${NOESIS_DEPLOY_DOMAIN:-noesiis.com}"
