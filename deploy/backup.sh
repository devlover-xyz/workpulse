#!/bin/bash
# Consistent online backup of the database + screenshots from the server to ./backups/.
#   deploy/backup.sh            (uses .deploy.conf)
# MySQL (DATABASE_URL in the server's .env): mysqldump --single-transaction → workpulse.sql
# SQLite (no DATABASE_URL):                   VACUUM INTO snapshot          → backup.db
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.conf ] && source .deploy.conf
HOST="${WORKPULSE_DEPLOY_HOST:?Set WORKPULSE_DEPLOY_HOST in .deploy.conf}"
SSH_OPTS=(-p "${WORKPULSE_DEPLOY_PORT:-22}")
[ -n "${WORKPULSE_DEPLOY_KEY:-}" ] && SSH_OPTS+=(-i "${WORKPULSE_DEPLOY_KEY/#\~/$HOME}")
APP_DIR="${WORKPULSE_APP_DIR:-/opt/workpulse}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="backups/workpulse-$STAMP.tar.gz"
mkdir -p backups

ssh "${SSH_OPTS[@]}" "${WORKPULSE_DEPLOY_USER:-root}@$HOST" bash -s -- "$APP_DIR" > "$OUT" <<'REMOTE'
set -euo pipefail
cd "$1"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
URL=$(grep -E '^DATABASE_URL=mysql://' .env | tail -1 | cut -d= -f2- || true)
if [ -n "$URL" ]; then
  # mysql://user:pass@host/db?socket=... — the password stays on the server (MYSQL_PWD, not argv).
  DB_USER=$(sed -E 's#^mysql://([^:]+):.*#\1#' <<<"$URL")
  DB_PASS=$(sed -E 's#^mysql://[^:]+:([^@]*)@.*#\1#' <<<"$URL")
  DB_NAME=$(sed -E 's#^mysql://[^/]+/([^?]+).*#\1#' <<<"$URL")
  MYSQL_PWD="$DB_PASS" mysqldump --single-transaction --no-tablespaces --routines -u "$DB_USER" "$DB_NAME" > "$TMP/workpulse.sql"
  DB_FILE=workpulse.sql
else
  docker compose exec -T app bun server/src/backup.js /data/backup.db >/dev/null </dev/null
  docker cp workpulse:/data/backup.db "$TMP/backup.db"
  DB_FILE=backup.db
fi
docker cp workpulse:/data/screenshots "$TMP/screenshots"
tar -C "$TMP" -czf - "$DB_FILE" screenshots
REMOTE

echo "Backup saved to $OUT"
tar -tzf "$OUT" | head -3
