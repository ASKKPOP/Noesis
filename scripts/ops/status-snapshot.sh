#!/usr/bin/env bash
# Noēsis — server status snapshot for the admin site (D-SITE-03, P-SITEOPS-01..03).
#
# Writes $OPS_DIR/status.json: the git commit of the checkout, the compose project's containers
# (name, service, image, state, status, created), disk and memory use, `docker system df`, the
# last backup's result, and the latest Brain and Nous app release tags (only when `gh` works).
# The folder is mounted read-only into the Grid, which serves the file to system users at
# GET /api/v1/operator/ops/status (and drops any key it does not know).
#
# The snapshot holds no environment value and no secret: containers are read with an explicit
# field list (never labels or env), and every text is cut to 200 characters, stripped of control
# characters and JSON-escaped.
# A section that cannot be read is null (or empty); the snapshot is still written.
#
# Runs from the host's cron every five minutes (scripts/ops/crontab.example).
#
# Env (all optional):
#   NOESIS_DIR     the production checkout             (default: $HOME/noesiis)
#   OPS_DIR        where status.json goes (mounted)     (default: $HOME/noesiis-ops)
#   BACKUP_RESULT  backup-mysql.sh's result file        (default: $HOME/noesiis-backups/last-backup.json)
#   COMPOSE_FILE   compose files, ':'-separated         (default: docker-compose.yml:docker-compose.aws.yml)
#   GH_REPO        where releases are read              (default: ASKKPOP/Noesis)
#   MEMINFO        memory figures                       (default: /proc/meminfo)
#   DOCKER, GH     the docker and gh commands           (default: docker, gh)
set -euo pipefail

TEXT_MAX=200
# Fields of a tool's line are split on the unit separator: a tab, as whitespace, would merge empty fields.
US=$'\037'

# $1 as a JSON string: cut to TEXT_MAX characters, control characters dropped, \ and " escaped.
# (tr and sed, not bash substitutions: their escaping rules differ between bash 3, 4 and 5.)
json_str() {
    local s
    s=$(printf '%s' "${1:0:$TEXT_MAX}" | LC_ALL=C tr -d '\000-\037\177' | LC_ALL=C sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
    printf '"%s"' "$s"
}

# $1 if it is a whole number, else 0.
json_num() {
    case "$1" in ''|*[!0-9]*) printf '0' ;; *) printf '%s' "$1" ;; esac
}

git_json() {
    local dir=$1 commit branch at subject
    commit=$(git -C "$dir" rev-parse HEAD 2>/dev/null) || return 1
    branch=$(git -C "$dir" rev-parse --abbrev-ref HEAD 2>/dev/null) || return 1
    at=$(git -C "$dir" log -1 --format=%ct 2>/dev/null) || return 1
    subject=$(git -C "$dir" log -1 --format=%s 2>/dev/null) || return 1
    printf '{"commit":%s,"branch":%s,"committed_at_ms":%s,"subject":%s}' \
        "$(json_str "$commit")" "$(json_str "$branch")" "$(json_num "$((at * 1000))")" "$(json_str "$subject")"
}

containers_json() {
    local docker=$1 dir=$2 rows first=1 name service image state status created
    rows=$(cd "$dir" && "$docker" compose ps --all --format "{{.Name}}$US{{.Service}}$US{{.Image}}$US{{.State}}$US{{.Status}}$US{{.CreatedAt}}" 2>/dev/null) || return 1
    printf '['
    while IFS=$US read -r name service image state status created; do
        [ -n "$name" ] || continue
        [ "$first" = 1 ] || printf ','
        first=0
        printf '{"name":%s,"service":%s,"image":%s,"state":%s,"status":%s,"created_at":%s}' \
            "$(json_str "$name")" "$(json_str "$service")" "$(json_str "$image")" \
            "$(json_str "$state")" "$(json_str "$status")" "$(json_str "$created")"
    done <<< "$rows"
    printf ']'
}

disk_json() {
    df -Pk / 2>/dev/null | awk 'NR == 2 {
        pct = $5; sub(/%/, "", pct)
        printf "{\"mount\":\"/\",\"size_bytes\":%d,\"used_bytes\":%d,\"free_bytes\":%d,\"used_pct\":%d}", $2 * 1024, $3 * 1024, $4 * 1024, pct
        found = 1
    } END { exit found ? 0 : 1 }'
}

memory_json() {
    local file=$1
    [ -r "$file" ] || return 1
    awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 }
        END { if (t == "" || a == "") exit 1; printf "{\"total_bytes\":%d,\"available_bytes\":%d}", t * 1024, a * 1024 }' "$file"
}

docker_df_json() {
    local docker=$1 rows first=1 type total active size reclaimable
    rows=$("$docker" system df --format "{{.Type}}$US{{.TotalCount}}$US{{.Active}}$US{{.Size}}$US{{.Reclaimable}}" 2>/dev/null) || return 1
    printf '['
    while IFS=$US read -r type total active size reclaimable; do
        [ -n "$type" ] || continue
        [ "$first" = 1 ] || printf ','
        first=0
        printf '{"type":%s,"total":%s,"active":%s,"size":%s,"reclaimable":%s}' \
            "$(json_str "$type")" "$(json_str "$total")" "$(json_str "$active")" "$(json_str "$size")" "$(json_str "$reclaimable")"
    done <<< "$rows"
    printf ']'
}

# backup-mysql.sh's one-line result, only in exactly the shape it writes.
backup_json() {
    local file=$1 line
    [ -r "$file" ] || return 1
    line=$(head -n 1 "$file")
    printf '%s' "$line" | grep -Eq '^\{"at_ms":[0-9]+,"file":"[A-Za-z0-9._-]*","bytes":[0-9]+,"ok":(true|false),"kept":[0-9]+,"retention":[0-9]+\}$' || return 1
    printf '%s' "$line"
}

releases_json() {
    local gh=$1 repo=$2 out
    command -v "$gh" > /dev/null 2>&1 || return 1
    # shellcheck disable=SC2016
    out=$("$gh" release list -R "$repo" -L 60 --json tagName,publishedAt --jq '
        def pick(p): [.[] | select(.tagName | startswith(p))] | sort_by(.publishedAt) | last
            | if . == null then null else { tag: .tagName, published_at: .publishedAt } end;
        { brain: pick("brain-v"), app: pick("nous-app-v") } | tojson' 2>/dev/null) || return 1
    printf '%s' "$out" | grep -Eq '^\{"brain":.*"app":.*\}$' || return 1
    printf '%s' "$out"
}

main() {
    local noesis_dir="${NOESIS_DIR:-$HOME/noesiis}"
    local ops_dir="${OPS_DIR:-$HOME/noesiis-ops}"
    local docker="${DOCKER:-docker}"
    export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml:docker-compose.aws.yml}"

    umask 022
    mkdir -p "$ops_dir"
    local releases snapshot
    releases=$(releases_json "${GH:-gh}" "${GH_REPO:-ASKKPOP/Noesis}") || releases=''
    snapshot=$(
        printf '{"version":1,"generated_at_ms":%s' "$(( $(date -u +%s) * 1000 ))"
        printf ',"git":%s' "$(git_json "$noesis_dir" || printf 'null')"
        printf ',"containers":%s' "$(containers_json "$docker" "$noesis_dir" || printf '[]')"
        printf ',"disk":%s' "$(disk_json || printf 'null')"
        printf ',"memory":%s' "$(memory_json "${MEMINFO:-/proc/meminfo}" || printf 'null')"
        printf ',"docker":%s' "$(docker_df_json "$docker" || printf '[]')"
        printf ',"backup":%s' "$(backup_json "${BACKUP_RESULT:-$HOME/noesiis-backups/last-backup.json}" || printf 'null')"
        [ -z "$releases" ] || printf ',"releases":%s' "$releases"
        printf '}\n'
    )
    local tmp="$ops_dir/.status.json.tmp"
    printf '%s\n' "$snapshot" > "$tmp"
    chmod 644 "$tmp"
    mv -f "$tmp" "$ops_dir/status.json"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
