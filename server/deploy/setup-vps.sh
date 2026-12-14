#!/usr/bin/env bash
# Installa il server di 1940 World at War su un VPS Debian o Ubuntu appena creato (da lanciare come root):
#   curl -fsSL https://raw.githubusercontent.com/delleroselorenzo-oss/1940-world-at-war/main/server/deploy/setup-vps.sh | bash
# oppure, con un dominio tuo già puntato sull'indirizzo del VPS:
#   DOMAIN=partita.esempio.it bash setup-vps.sh
# Senza dominio usa <ip>.sslip.io, un nome gratuito che punta all'indirizzo del VPS: basta per avere l'HTTPS.
# Opzioni della partita nuova per il server (vedi docs/server-in-rete.md): WAW_ARGS="--mode fiction --nations GER,FRA,ITA".
# Si può rilanciare: aggiorna il codice e riavvia il server, la partita salvata resta.
set -euo pipefail

REPO="${REPO:-https://github.com/delleroselorenzo-oss/1940-world-at-war.git}"
BRANCH="${BRANCH:-main}"
APP_DIR=/opt/waw
WAW_ARGS="${WAW_ARGS:-}"

if [ "$(id -u)" -ne 0 ]; then echo "Lancialo come root (sudo bash setup-vps.sh)." >&2; exit 1; fi

echo "== Pacchetti di base"
apt-get update -q
apt-get install -y -q curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "== Node.js 24"
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y -q nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "== Caddy (HTTPS automatico)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -y -q caddy
fi

echo "== Utente e codice del gioco"
id waw >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/waw --shell /usr/sbin/nologin waw
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch -q origin "$BRANCH" && git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  git clone -q --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
chown -R waw:waw "$APP_DIR"
sudo -u waw bash -c "cd $APP_DIR && npm ci --no-audit --no-fund"

echo "== Servizio"
cat > /etc/systemd/system/waw.service <<UNIT
[Unit]
Description=1940 World at War, server della partita
After=network-online.target
Wants=network-online.target

[Service]
User=waw
WorkingDirectory=$APP_DIR/server
ExecStart=$APP_DIR/node_modules/.bin/tsx src/index.ts --host 127.0.0.1 --save /var/lib/waw/partita.json $WAW_ARGS
Restart=always
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now waw
systemctl restart waw

echo "== HTTPS"
if [ -z "${DOMAIN:-}" ]; then
  IP="$(curl -fsS4 https://api.ipify.org)"
  DOMAIN="${IP//./-}.sslip.io"
fi
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	reverse_proxy 127.0.0.1:8790
}
CADDY
systemctl reload caddy || systemctl restart caddy

echo
echo "Fatto. Il server è su wss://$DOMAIN/ws"
echo "Link da mandare agli amici:"
echo "  https://delleroselorenzo-oss.github.io/1940-world-at-war/?server=$DOMAIN"
echo "Log del server: journalctl -u waw -f"
