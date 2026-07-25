#!/usr/bin/env bash
# Zapvol — one-shot host bootstrap for self-hosted single-host deploy (e.g. AWS EC2).
#
# Idempotent: safe to re-run. Does the machine-side setup Railway did for you:
#   1. Install Docker Engine + compose plugin (via the official cross-distro script)
#   2. Add the current user to the `docker` group
#   3. Create the deploy dir and flatten the compose files into it
#   4. Seed a .env from .env.example (only if one doesn't exist yet)
#   5. Optionally log in to ghcr.io (if GHCR_USER + GHCR_PAT are exported)
#
# Run from the repo (clone or scp the repo to the host first), then:
#   bash docker/bootstrap-host.sh
#
# Optional env:
#   DEPLOY_DIR=~/zapvol        deploy directory (default: ~/zapvol)
#   GHCR_USER=<github-user>    ghcr username, to auto-login for a private image
#   GHCR_PAT=<token>           GitHub PAT with read:packages (paired with GHCR_USER)
#
# After it finishes: edit $DEPLOY_DIR/.env, point DNS at this host, then
#   cd $DEPLOY_DIR && docker compose pull && docker compose up -d

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="${DEPLOY_DIR:-$HOME/zapvol}"

log() { printf '\n\033[1;34m==>\033[0m %s\n' "$1"; }

# ── 1. Docker Engine + compose plugin ──
if command -v docker >/dev/null 2>&1; then
  log "Docker already installed ($(docker --version)) — skipping install"
else
  log "Installing Docker Engine (official get.docker.com script)"
  curl -fsSL https://get.docker.com | sh
fi

# ── 2. Rootless-ish: let the current user run docker without sudo ──
if ! groups "$USER" | grep -qw docker; then
  log "Adding $USER to the docker group (log out / back in to take effect)"
  sudo usermod -aG docker "$USER"
  NEED_RELOGIN=1
fi

# ── 3. Deploy dir + flatten the compose files ──
log "Preparing deploy dir: $DEPLOY_DIR"
mkdir -p "$DEPLOY_DIR"
for f in docker-compose.yaml docker-compose.prod.yaml; do
  cp "$SCRIPT_DIR/$f" "$DEPLOY_DIR/$f"
  echo "  copied $f"
done

# ── 4. Seed .env (never overwrite an existing one — it holds secrets) ──
if [ -f "$DEPLOY_DIR/.env" ]; then
  log ".env already exists in $DEPLOY_DIR — left untouched"
else
  cp "$SCRIPT_DIR/../.env.example" "$DEPLOY_DIR/.env"
  log "Seeded $DEPLOY_DIR/.env from .env.example — EDIT IT before starting"
fi

# ── 5. Optional ghcr login (private image) ──
if [ -n "${GHCR_USER:-}" ] && [ -n "${GHCR_PAT:-}" ]; then
  log "Logging in to ghcr.io as $GHCR_USER"
  echo "$GHCR_PAT" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
else
  echo "  (skip ghcr login — set GHCR_USER + GHCR_PAT to auto-login for a private image)"
fi

# ── Next steps ──
log "Bootstrap complete. Next:"
cat <<EOF
  1. Edit secrets:            \$EDITOR $DEPLOY_DIR/.env
       required: COMPOSE_FILE, SERVER_PORT=80, BASE_URL, POSTGRES_PASSWORD,
                 BETTER_AUTH_SECRET, one AI key (ANTHROPIC_API_KEY / ...)
  2. Cloudflare DNS:          A record  BASE_URL host -> this host's public IP, PROXIED
                              (orange cloud); SSL/TLS mode: Flexible
  3. Firewall:                allow :80 only from Cloudflare IP ranges (cloudflare.com/ips),
                              plus :22 for SSH — so nobody bypasses CF to hit the origin
  4. Start:                   cd $DEPLOY_DIR && docker compose pull && docker compose up -d
  5. Verify:                  curl https://<your-hostname>/health   # -> {"ok":true}
EOF

if [ "${NEED_RELOGIN:-0}" = "1" ]; then
  printf '\n\033[1;33m!\033[0m Log out and back in (or run: newgrp docker) before step 3, so docker works without sudo.\n'
fi
