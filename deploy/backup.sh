#!/bin/bash
# Consistent online backup of the database + screenshots from the server to ./backups/.
#   deploy/backup.sh            (uses .deploy.conf)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.conf ] && source .deploy.conf
HOST="${WORKPULSE_DEPLOY_HOST:?Set WORKPULSE_DEPLOY_HOST in .deploy.conf}"
SSH_OPTS=(-p "${WORKPULSE_DEPLOY_PORT:-22}")
[ -n "${WORKPULSE_DEPLOY_KEY:-}" ] && SSH_OPTS+=(-i "${WORKPULSE_DEPLOY_KEY/#\~/$HOME}")
APP_DIR="${WORKPULSE_APP_DIR:-/opt/workpulse}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p backups
ssh "${SSH_OPTS[@]}" "${WORKPULSE_DEPLOY_USER:-root}@$HOST" "cd '$APP_DIR' && docker compose exec -T app bun server/src/backup.js /data/backup.db >/dev/null && \
  docker compose exec -T app tar -C /data -czf - backup.db screenshots" > "backups/workpulse-$STAMP.tar.gz"
echo "Backup saved to backups/workpulse-$STAMP.tar.gz"
