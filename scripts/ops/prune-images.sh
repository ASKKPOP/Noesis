#!/usr/bin/env bash
# Noēsis — weekly Docker image cleanup on the shared production host (D-SITE-03).
#
# Removes only Noēsis images:
#   1. dangling (untagged) images built by this compose project (label com.docker.compose.project);
#   2. tagged images whose repository starts with a Noēsis prefix (the noesiis-* rollback tags),
#      created more than $PRUNE_DAYS days ago, and used by no container (running or stopped).
# Never removes a volume, never stops or removes a container, never forces a removal, and never
# touches an image whose name mentions another project on the host (sooppiy, liithai).
#
# Runs from the host's cron (scripts/ops/crontab.example). Never run by CI or a deploy.
#
# Env (all optional):
#   COMPOSE_PROJECT    the compose project's name        (default: noesiis, the checkout folder)
#   IMAGE_PREFIXES     space-separated repository prefixes (default: "noesiis- noesis-")
#   PRUNE_DAYS         age in days before a tag may go   (default: 7)
#   DRY_RUN=1          print what would be removed, remove nothing
#   DOCKER             the docker command                 (default: docker)
set -euo pipefail

PROTECTED_RE='sooppiy|liithai'

# UTC time $1 (epoch seconds) as 2026-12-07T03:55:12 (GNU date, then BSD date).
utc_iso() {
    date -u -d "@$1" +%Y-%m-%dT%H:%M:%S 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%S
}

# Is repository $1 one of ours? (a Noēsis prefix, and no other project's name in it)
is_ours() {
    local repo=$1 p
    if printf '%s' "$repo" | grep -Eqi "$PROTECTED_RE"; then return 1; fi
    for p in ${IMAGE_PREFIXES:-noesiis- noesis-}; do
        case "$repo" in "$p"*) return 0 ;; esac
    done
    return 1
}

# The image references to remove, one per line: "repo:tag".
# Reads `docker image ls` rows (id, repo, tag) and the image ids any container uses.
candidates() {
    local docker=$1 cutoff=$2 used id repo tag created
    used=$("$docker" ps -aq | while IFS= read -r c; do "$docker" inspect --format '{{.Image}}' "$c"; done | LC_ALL=C sort -u)
    "$docker" image ls --no-trunc --format '{{.ID}}	{{.Repository}}	{{.Tag}}' | while IFS=$'\t' read -r id repo tag; do
        [ "$repo" = "<none>" ] || [ "$tag" = "<none>" ] && continue
        is_ours "$repo" || continue
        printf '%s\n' "$used" | grep -qxF -- "$id" && continue
        created=$("$docker" image inspect --format '{{.Created}}' "$id")
        # RFC 3339 UTC compares as text: older than the cutoff sorts first.
        [[ "${created:0:19}" < "$cutoff" ]] || continue
        printf '%s:%s\n' "$repo" "$tag"
    done
}

main() {
    local docker="${DOCKER:-docker}"
    local project="${COMPOSE_PROJECT:-noesiis}"
    local days="${PRUNE_DAYS:-7}"
    case "$days" in ''|*[!0-9]*) echo "prune-images: PRUNE_DAYS must be a whole number" >&2; return 2 ;; esac
    local cutoff
    cutoff=$(utc_iso $(( $(date -u +%s) - days * 86400 )))

    local refs removed=0 failed=0 ref
    refs=$(candidates "$docker" "$cutoff")
    if [ "${DRY_RUN:-0}" = "1" ]; then
        echo "prune-images: dry run — would remove dangling images of project $project and:"
        [ -n "$refs" ] && printf '%s\n' "$refs" | sed 's/^/  /'
        return 0
    fi

    "$docker" image prune -f --filter "label=com.docker.compose.project=$project" > /dev/null
    while IFS= read -r ref; do
        [ -n "$ref" ] || continue
        if "$docker" image rm -- "$ref" > /dev/null 2>&1; then removed=$((removed + 1)); else failed=$((failed + 1)); fi
    done <<< "$refs"
    echo "prune-images: removed $removed tag(s) older than $days days; $failed could not be removed (in use)"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
