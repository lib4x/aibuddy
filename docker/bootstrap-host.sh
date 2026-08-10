#!/usr/bin/env bash
# Aibuddy — one-shot host bootstrap for self-hosted single-host deploy (e.g. AWS EC2).
#
# Idempotent: safe to re-run. Does the machine-side setup Railway did for you:
#   1. Install Docker Engine + compose plugin (via the official cross-distro script)
#   2. Add the current user to the `docker` group
#   3. Create the deploy dir and flatten the compose files into it
#   4. Seed a .env from .env.example (only if one doesn't exist yet), with the
#      prod topology keys this host needs — or verify an existing one
#   5. Optionally restrict inbound :80 to Cloudflare (SETUP_FIREWALL=1)
#   6. Optionally log in to ghcr.io (if GHCR_USER + GHCR_PAT are exported)
#
# Run from the repo (clone or scp the repo to the host first), then:
#   bash docker/bootstrap-host.sh
#
# Optional env:
#   DEPLOY_DIR=~/aibuddy        deploy directory (default: ~/aibuddy)
#   SETUP_FIREWALL=1           apply the ufw rules (:22 + :80-from-Cloudflare)
#                              instead of only printing them. Off by default: it
#                              changes host networking, and getting it wrong on a
#                              remote box costs you SSH.
#   GHCR_USER=<github-user>    ghcr username, to auto-login for a private image
#   GHCR_PAT=<token>           GitHub PAT with read:packages (paired with GHCR_USER)
#
# After it finishes: edit $DEPLOY_DIR/.env, point DNS at this host, then
#   cd $DEPLOY_DIR && docker compose pull && docker compose up -d

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="${DEPLOY_DIR:-$HOME/aibuddy}"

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
#
# COMPOSE_FILE and SERVER_PORT are facts about THIS host, not secrets, and both
# are silent-failure footguns: without the overlay you get no memory bound, and
# without SERVER_PORT=80 the container publishes 8001, which Cloudflare's proxy
# cannot reach (every request 521, container perfectly healthy). So write them
# into a file we create, and only verify — never rewrite — one that already exists.
# Drop every ACTIVE assignment of the key, then append the authoritative one.
# Commented lines are left alone on purpose: they're .env.example's inline
# documentation, and it carries more than one commented default per key
# (SERVER_PORT appears as both 8001 and 80), so editing matches in place would
# silently produce duplicate assignments.
set_env_var() {
  key="$1"
  value="$2"
  file="$3"
  sed -i -E "/^[[:space:]]*${key}=/d" "$file"
  printf '%s=%s\n' "$key" "$value" >>"$file"
}

if [ -f "$DEPLOY_DIR/.env" ]; then
  log ".env already exists in $DEPLOY_DIR — left untouched (checking prod keys)"
  for required in COMPOSE_FILE SERVER_PORT; do
    if ! grep -qE "^[[:space:]]*${required}=" "$DEPLOY_DIR/.env"; then
      printf '\033[1;33m!\033[0m %s is not set in %s/.env — required for the Cloudflare-fronted deploy\n' \
        "$required" "$DEPLOY_DIR"
    fi
  done
  if grep -qE '^[[:space:]]*SERVER_PORT=' "$DEPLOY_DIR/.env" &&
    ! grep -qE '^[[:space:]]*SERVER_PORT=80[[:space:]]*$' "$DEPLOY_DIR/.env"; then
    printf '\033[1;33m!\033[0m SERVER_PORT is not 80 — Cloudflare only reaches origins on 80/443/8080/...; expect 521s\n'
  fi
else
  cp "$SCRIPT_DIR/../.env.example" "$DEPLOY_DIR/.env"
  set_env_var COMPOSE_FILE "docker-compose.yaml:docker-compose.prod.yaml" "$DEPLOY_DIR/.env"
  set_env_var SERVER_PORT "80" "$DEPLOY_DIR/.env"
  log "Seeded $DEPLOY_DIR/.env from .env.example (COMPOSE_FILE + SERVER_PORT=80 preset)"
  echo "  still required: BASE_URL, POSTGRES_PASSWORD, BETTER_AUTH_SECRET, one AI key — EDIT IT before starting"
fi

# ── 5. Firewall: :80 reachable only from Cloudflare, :22 kept for SSH ──
#
# Without Caddy the origin serves plaintext HTTP, so a world-open :80 lets anyone
# hit it by IP and bypass Cloudflare's WAF and rate limiting entirely. Opt-in
# (SETUP_FIREWALL=1) because this rewrites host networking and a mistake here
# locks you out of the box; SSH is allowed before anything is enabled, and a
# failed range fetch aborts rather than half-applying.
if [ "${SETUP_FIREWALL:-0}" = "1" ]; then
  if ! command -v ufw >/dev/null 2>&1; then
    log "SETUP_FIREWALL=1 but ufw is not installed — skipping (configure your firewall manually, see step 3 below)"
  else
    log "Restricting inbound :80 to Cloudflare IP ranges (ufw)"
    cf_ranges="$(mktemp)"
    trap 'rm -f "$cf_ranges"' EXIT
    if ! { curl -fsSL https://www.cloudflare.com/ips-v4 &&
      echo &&
      curl -fsSL https://www.cloudflare.com/ips-v6; } >"$cf_ranges"; then
      printf '\033[1;33m!\033[0m Could not fetch Cloudflare IP ranges — firewall left untouched (nothing half-applied)\n'
    else
      # SSH first, always — before any default-deny can take effect.
      sudo ufw allow 22/tcp comment 'ssh' >/dev/null
      sudo ufw --force delete allow 80/tcp >/dev/null 2>&1 || true
      while read -r range; do
        [ -n "$range" ] || continue
        sudo ufw allow from "$range" to any port 80 proto tcp comment 'cloudflare' >/dev/null
      done <"$cf_ranges"
      sudo ufw default deny incoming >/dev/null
      sudo ufw --force enable >/dev/null
      log "Firewall active: :22 open, :80 only from Cloudflare ($(grep -c . "$cf_ranges") ranges)"
      echo "  re-run with SETUP_FIREWALL=1 after Cloudflare changes its ranges"
    fi
    rm -f "$cf_ranges"
    trap - EXIT
  fi
else
  echo "  (skip firewall — set SETUP_FIREWALL=1 to restrict :80 to Cloudflare, or do it yourself per step 3)"
fi

# ── 6. Optional ghcr login (private image) ──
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
       required: BASE_URL, POSTGRES_PASSWORD, BETTER_AUTH_SECRET,
                 one AI key (ANTHROPIC_API_KEY / ...)
       preset for you: COMPOSE_FILE, SERVER_PORT=80 (do not change the port —
                       Cloudflare's proxy cannot reach 8001)
  2. Cloudflare DNS:          A record  BASE_URL host -> this host's public IP, PROXIED
                              (orange cloud); SSL/TLS mode: Flexible
  3. Firewall:                allow :80 only from Cloudflare IP ranges (cloudflare.com/ips),
                              plus :22 for SSH — so nobody bypasses CF to hit the origin.
                              Re-run this script with SETUP_FIREWALL=1 to apply it.
  4. Start:                   cd $DEPLOY_DIR && docker compose pull && docker compose up -d
  5. Verify:                  curl https://<your-hostname>/health   # -> {"ok":true}
                              docker compose port server 8001       # -> 0.0.0.0:80
EOF

if [ "${NEED_RELOGIN:-0}" = "1" ]; then
  printf '\n\033[1;33m!\033[0m Log out and back in (or run: newgrp docker) before step 3, so docker works without sudo.\n'
fi
