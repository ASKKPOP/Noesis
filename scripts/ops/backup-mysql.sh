#!/usr/bin/env bash
# Noēsis — nightly MySQL backup of the Grid database (D-SITE-03, P-SITEOPS-04).
#
# Dumps the database from the compose mysql container, gzips it to
#   $BACKUP_DIR/noesis-YYYYMMDD-HHMM.sql.gz   (UTC time of the run)
# keeps the newest $BACKUP_KEEP of those files, deletes older ones, and writes the run's result to
# $BACKUP_DIR/last-backup.json for the status snapshot (the admin site's Server & backups page).
#
# The database password is never on this host's command line, in this script or in the repo: the
# dump runs inside the container with the container's own MYSQL_ROOT_PASSWORD and MYSQL_DATABASE,
# passed to mysqldump as MYSQL_PWD (not an argument, so not in `ps`). Nothing here prints it.
#
# Runs from the host's cron (scripts/ops/crontab.example). Never run by CI or a deploy.
#
# Env (all optional):
#   MYSQL_CONTAINER  the mysql container            (default: noesis-mysql)
#   BACKUP_DIR       where dumps and the result go  (default: $HOME/noesiis-backups)
#   BACKUP_KEEP      dumps kept, newest first        (default: 14)
#   DOCKER           the docker command              (default: docker)
#
# P-SITEOPS-08: only files named exactly noesis-YYYYMMDD-HHMM.sql.gz (the script's own) are counted
# and deleted; any other file in BACKUP_DIR (a hand-made dump such as noesis-pre-pqc-2026-12-06.sql.gz)
# is never touched.
set -euo pipefail

BACKUP_NAME_RE='^noesis-[0-9]{8}-[0-9]{4}\.sql\.gz$'

# The backups in $1, newest first (the name is the UTC time, so name order is time order).
list_backups() {
    local dir=$1
    # Only the script's own names, matched exactly (grep -E, not awk: mawk has no {n} intervals).
    # A hand-made dump in the same folder (noesis-pre-*.sql.gz, noesis_grid-*.sql.gz) never matches.
    find "$dir" -maxdepth 1 -type f -name 'noesis-*.sql.gz' | sed 's#.*/##' \
        | LC_ALL=C grep -E "$BACKUP_NAME_RE" | LC_ALL=C sort -r || true
}

# Keep the newest $2 backups in $1, delete the rest; prints how many are kept.
prune_backups() {
    local dir=$1 keep=$2 n=0 name
    while IFS= read -r name; do
        n=$((n + 1))
        if [ "$n" -gt "$keep" ]; then
            rm -f -- "${dir:?}/$name"
        fi
    done < <(list_backups "$dir")
    if [ "$n" -gt "$keep" ]; then echo "$keep"; else echo "$n"; fi
}

# The one-line result the status snapshot embeds (status-snapshot.sh checks this exact shape).
write_result() {
    local dir=$1 at_ms=$2 file=$3 bytes=$4 ok=$5 kept=$6 keep=$7
    local tmp="$dir/.last-backup.json.tmp"
    printf '{"at_ms":%s,"file":"%s","bytes":%s,"ok":%s,"kept":%s,"retention":%s}\n' \
        "$at_ms" "$file" "$bytes" "$ok" "$kept" "$keep" > "$tmp"
    mv -f "$tmp" "$dir/last-backup.json"
}

main() {
    local container="${MYSQL_CONTAINER:-noesis-mysql}"
    local dir="${BACKUP_DIR:-$HOME/noesiis-backups}"
    local keep="${BACKUP_KEEP:-14}"
    local docker="${DOCKER:-docker}"
    case "$keep" in ''|*[!0-9]*) echo "backup-mysql: BACKUP_KEEP must be a whole number" >&2; return 2 ;; esac
    if [ "$keep" -lt 1 ]; then echo "backup-mysql: BACKUP_KEEP must be at least 1" >&2; return 2; fi

    umask 077
    mkdir -p "$dir"
    local at_ms=$(( $(date -u +%s) * 1000 ))
    local name
    name="noesis-$(date -u +%Y%m%d-%H%M).sql.gz"
    local partial="$dir/.$name.partial"

    # --single-transaction: a consistent InnoDB snapshot without locking the live Grid.
    # The single quotes keep $MYSQL_* for the container's shell: they are its env, not this host's.
    # shellcheck disable=SC2016
    if "$docker" exec "$container" sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump --single-transaction --quick --routines --triggers -uroot "$MYSQL_DATABASE"' \
        | gzip > "$partial" \
        && gzip -t "$partial" \
        && gzip -dc "$partial" | tail -n 1 | grep -q 'Dump completed'; then
        mv -f "$partial" "$dir/$name"
        local bytes kept
        bytes=$(wc -c < "$dir/$name" | tr -d ' ')
        kept=$(prune_backups "$dir" "$keep")
        write_result "$dir" "$at_ms" "$name" "$bytes" true "$kept" "$keep"
        echo "backup-mysql: wrote $name ($bytes bytes); $kept kept"
    else
        rm -f -- "$partial"
        local kept
        kept=$(list_backups "$dir" | wc -l | tr -d ' ')
        write_result "$dir" "$at_ms" "" 0 false "$kept" "$keep"
        echo "backup-mysql: FAILED — no complete dump; older backups kept" >&2
        return 1
    fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
    main "$@"
fi
