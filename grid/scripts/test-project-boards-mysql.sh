#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MYSQL_PASSWORD="$(openssl rand -hex 24)" MYSQL_DATABASE=boards MYSQL_HOST=127.0.0.1 MYSQL_USER=root
container="$(docker run -d --rm -e MYSQL_ROOT_PASSWORD="$MYSQL_PASSWORD" -e MYSQL_DATABASE -p 127.0.0.1::3306 mysql:8.0)"
trap 'docker rm -f "$container" >/dev/null' EXIT
export MYSQL_PORT="$(docker port "$container" 3306/tcp | cut -d: -f2)"
for ((i=0;i<90;i++)); do
    if docker exec "$container" mysqladmin ping -h127.0.0.1 --silent >/dev/null 2>&1; then
        BOARD_MYSQL_TEST=1 ../node_modules/.bin/vitest run test/api/project-boards.mysql.test.ts
        exit 0
    fi
    sleep 1
done
echo "Board MySQL test database did not start" >&2
exit 1
