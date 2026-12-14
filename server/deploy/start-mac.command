#!/usr/bin/env bash
# Server della partita sul Mac di casa, raggiungibile dagli amici con Tailscale Funnel (doppio clic dal Finder).
# Serve: Node.js 22 o più recente (sul MacBook Air del 2013, fermo a macOS 11, il 22: il 24 vuole macOS 13.5) e
# Tailscale con Funnel attivo (vedi docs/server-in-rete.md). Il Mac resta sveglio finché questa finestra è aperta, con il coperchio aperto.
# Opzioni della partita nuova come argomenti, per esempio: ./start-mac.command --mode fiction --nations GER,FRA,ITA
set -euo pipefail
cd "$(dirname "$0")/../.."

TAILSCALE=tailscale
command -v tailscale >/dev/null || TAILSCALE=/Applications/Tailscale.app/Contents/MacOS/Tailscale
if ! "$TAILSCALE" status >/dev/null 2>&1; then
  echo "Tailscale non è acceso: aprilo e accedi, poi rilancia." >&2
  exit 1
fi

[ -d node_modules ] || npm install --no-audit --no-fund

# Indirizzo pubblico (HTTPS sulla porta 443) verso il server locale; resta attivo in sottofondo.
"$TAILSCALE" funnel --bg --https=443 http://127.0.0.1:8790
HOST="$("$TAILSCALE" status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
echo
echo "Link da mandare agli amici:"
echo "  https://delleroselorenzo-oss.github.io/1940-world-at-war/?server=$HOST"
echo

# caffeinate tiene sveglio il Mac finché il server gira (collegato alla corrente; col coperchio chiuso il Mac dorme lo stesso).
exec caffeinate -ims npm run server -- "$@"
