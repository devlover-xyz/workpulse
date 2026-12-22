#!/bin/bash
# Deploys WorkPulse to the shared production server (Docker container behind the host's Nginx).
#   bun run deploy              # uses .deploy.conf (see .deploy.conf.example)
#   bun run deploy -- --check   # only inspect the server, change nothing
#
# Safe on a server that hosts other sites: the container listens on 127.0.0.1 only, the Nginx
# vhost is created once and never overwritten, and Nginx is reloaded only after `nginx -t` passes.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .deploy.conf ] && source .deploy.conf

USER_="${WORKPULSE_DEPLOY_USER:-root}"
HOST="${WORKPULSE_DEPLOY_HOST:?Set WORKPULSE_DEPLOY_HOST in .deploy.conf}"
PORT="${WORKPULSE_DEPLOY_PORT:-22}"
KEY="${WORKPULSE_DEPLOY_KEY:-}"
APP_DIR="${WORKPULSE_APP_DIR:-/opt/workpulse}"
DOMAIN="${WORKPULSE_DOMAIN:?Set WORKPULSE_DOMAIN in .deploy.conf}"
APP_PORT="${WORKPULSE_APP_PORT:-4100}"
CHECK_ONLY=false
[ "${1:-}" = "--check" ] && CHECK_ONLY=true

SSH_OPTS=(-p "$PORT" -o ConnectTimeout=15 -o ControlMaster=auto -o ControlPath="/tmp/ssh-workpulse-%r@%h:%p" -o ControlPersist=60)
[ -n "$KEY" ] && SSH_OPTS+=(-i "${KEY/#\~/$HOME}")
TARGET="$USER_@$HOST"
remote() { ssh "${SSH_OPTS[@]}" "$TARGET" "$@"; }

echo "==> Server check ($TARGET)"
remote bash -s -- "$APP_DIR" "$APP_PORT" "$DOMAIN" <<'CHECK'
set -u
APP_DIR="$1"; APP_PORT="$2"; DOMAIN="$3"
echo "host: $(hostname) · $(. /etc/os-release; echo "$PRETTY_NAME")"
command -v docker >/dev/null && docker compose version >/dev/null 2>&1 && echo "docker: $(docker --version)" || echo "docker: MISSING"
command -v nginx >/dev/null && echo "nginx: $(nginx -v 2>&1)" || echo "nginx: MISSING"
command -v certbot >/dev/null && echo "certbot: yes" || echo "certbot: MISSING"
OWNER=$(ss -ltnpH "sport = :$APP_PORT" 2>/dev/null)
if [ -n "$OWNER" ] && ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx workpulse; then
  echo "port $APP_PORT: IN USE by another program -> $OWNER"
else
  echo "port $APP_PORT: ok"
fi
[ -f /etc/nginx/conf.d/workpulse.conf ] && echo "vhost: exists" || echo "vhost: not installed"
[ -d "/etc/letsencrypt/live/$DOMAIN" ] && echo "certificate: exists" || echo "certificate: none yet"
grep -rls "server_name.*$DOMAIN" /etc/nginx/conf.d /etc/nginx/sites-enabled 2>/dev/null | grep -v workpulse.conf | sed 's/^/WARNING other vhost uses this domain: /'
df -h / | awk 'NR==2{print "disk free: "$4}'
CHECK
$CHECK_ONLY && exit 0

echo "==> Uploading to $APP_DIR"
remote "mkdir -p '$APP_DIR'"
rsync -az --delete -e "ssh ${SSH_OPTS[*]}" \
  --exclude node_modules --exclude .git --exclude data --exclude desktop --exclude backups \
  --exclude 'e2e/.data' --exclude 'e2e/test-results' --exclude 'e2e/playwright-report' \
  --exclude web/dist --exclude .env --exclude .deploy.conf \
  --exclude site --exclude docs --exclude .github \
  ./ "$TARGET:$APP_DIR/"

echo "==> Building and starting the container"
remote bash -s -- "$APP_DIR" "$APP_PORT" "$DOMAIN" <<'REMOTE'
set -euo pipefail
APP_DIR="$1"; APP_PORT="$2"; DOMAIN="$3"
cd "$APP_DIR"
command -v docker >/dev/null || { echo "Docker is not installed on this server."; exit 1; }
if [ ! -f .env ]; then
  # Generated once on the server; never leaves it.
  printf 'JWT_SECRET=%s\n' "$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=')" > .env
  chmod 600 .env
  echo "created .env with a new JWT_SECRET"
fi
sed -i '/^APP_PORT=/d' .env && echo "APP_PORT=$APP_PORT" >> .env
# The container bind-mounts /var/run/mysqld. By default systemd deletes and recreates that directory
# whenever MySQL restarts, leaving the container with a stale, empty mount (every query -> ENOENT).
# Keep the directory across restarts.
for UNIT in mysql mariadb; do
  if systemctl cat "$UNIT" >/dev/null 2>&1; then
    DROPIN="/etc/systemd/system/$UNIT.service.d/workpulse-keep-socket-dir.conf"
    if [ ! -f "$DROPIN" ]; then
      mkdir -p "$(dirname "$DROPIN")"
      printf '# Keep /run/mysqld across MySQL restarts so the workpulse container keeps a live socket.\n[Service]\nRuntimeDirectoryPreserve=yes\n' > "$DROPIN"
      systemctl daemon-reload
      echo "installed $DROPIN"
    fi
  fi
done
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null
for i in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 && { echo "container healthy on 127.0.0.1:$APP_PORT"; break; }
  [ "$i" = 30 ] && { echo "container did not become healthy:"; docker compose logs --tail 50 app; exit 1; }
  sleep 2
done

VHOST=/etc/nginx/conf.d/workpulse.conf
if [ ! -f "$VHOST" ]; then
  sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$APP_PORT/g" deploy/nginx/workpulse.conf > "$VHOST"
  if nginx -t 2>&1; then
    systemctl reload nginx && echo "nginx vhost installed and reloaded"
  else
    rm -f "$VHOST"; echo "nginx -t failed — vhost removed, nothing reloaded"; exit 1
  fi
fi

if [ ! -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  if certbot --nginx -d "$DOMAIN" --non-interactive --redirect; then
    echo "HTTPS certificate issued"
  else
    echo "!! certbot failed (DNS for $DOMAIN must point to this server). Re-run the deploy once DNS is set."
  fi
fi
REMOTE

echo "==> Done: https://$DOMAIN"
