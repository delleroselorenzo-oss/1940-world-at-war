# Giocare in rete con gli amici

Come mettere in piedi il server della partita condivisa (milestone 5) e farci entrare gli amici. Il gioco nel browser sta
già su GitHub Pages (`https://delleroselorenzo-oss.github.io/1940-world-at-war/`, pubblicato a ogni push su `main`):
serve solo un server sempre acceso, raggiungibile con un indirizzo sicuro (`wss://`), perché una pagina in HTTPS non può
collegarsi a un server senza cifratura.

Due strade: un **VPS** (consigliato: sempre acceso, non dipende dalla rete di casa) o il **Mac di casa** con Tailscale Funnel.

## Strada 1: VPS (circa 4–5 € al mese)

1. Compra il VPS più piccolo con **Ubuntu 24.04** o **Debian 12** (per esempio Hetzner CX22 o simili: 2 GB di RAM
   bastano per la mappa Europa). Annota l'indirizzo IP e la password di root (o aggiungi la tua chiave SSH).
2. Entra nel VPS dal Terminale: `ssh root@IP-DEL-VPS`.
3. Lancia:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/delleroselorenzo-oss/1940-world-at-war/main/server/deploy/setup-vps.sh | bash
   ```
   Lo script (`server/deploy/setup-vps.sh`) installa Node.js 24 e Caddy, scarica il gioco in `/opt/waw`, avvia il server
   come servizio (`waw`, riparte da solo se cade o se il VPS si riavvia) e mette davanti Caddy, che prende da solo il
   certificato HTTPS. Senza un dominio usa `IP-con-trattini.sslip.io`, un nome gratuito che punta al VPS.
   Con un dominio tuo già puntato sul VPS: `DOMAIN=partita.esempio.it bash setup-vps.sh`.
4. Alla fine stampa il **link da mandare agli amici**, del tipo
   `https://delleroselorenzo-oss.github.io/1940-world-at-war/?server=1-2-3-4.sslip.io`.

Opzioni della partita (alla prima installazione o con `--new`): `WAW_ARGS="--mode fiction --nations GER,FRA,ITA,GBR"`
davanti al comando. Per **aggiornare** il gioco dopo un merge basta rilanciare lo script: la partita salvata
(`/var/lib/waw/partita.json`) resta. Log: `journalctl -u waw -f`. Per ricominciare da capo:
`systemctl stop waw && rm /var/lib/waw/partita.json && systemctl start waw`.

## Strada 2: il Mac di casa (gratis)

Il MacBook Air del 2013 arriva al massimo a macOS 11 Big Sur: Node.js 24 vuole macOS 13.5, quindi lì serve **Node.js 22**
(il server funziona anche con il 22). Il Mac deve restare **acceso, collegato alla corrente e con il coperchio aperto** per
tutta la partita.

1. Installa Node.js 22 LTS da nodejs.org e [Tailscale](https://tailscale.com/download) (account gratuito).
2. Nella console di Tailscale attiva **HTTPS** e **Funnel** per il Mac (la prima volta il comando `tailscale funnel` ti dà
   il link per farlo).
3. Doppio clic su `server/deploy/start-mac.command` (o lancialo dal Terminale, con le opzioni della partita dopo, per
   esempio `--mode fiction --nations GER,FRA,ITA`). Apre l'indirizzo pubblico `https://nome-del-mac.tuo-tailnet.ts.net`,
   tiene sveglio il Mac con `caffeinate` e avvia il server; stampa il link da mandare agli amici.

Gli amici non devono installare niente: Funnel rende il server raggiungibile da Internet.

## Per gli amici

- Aprire il link ricevuto, scegliere una nazione libera nella sala d'attesa e giocare. Le nazioni senza giocatore le
  guida il computer; al massimo 8 giocatori.
- Il browser ricorda la nazione presa: riaprendo il link si torna da soli al proprio posto. Su un altro computer o
  browser no (manca ancora il login): in quel caso chiedere a chi gestisce il server.
- Si entra anche dalla Nuova partita del sito, nel riquadro **Partita in rete**, scrivendo l'indirizzo del server.
- Il pulsante "● In rete" in alto riporta alla partita sul proprio computer.

## Per provare in casa

`npm run server` e, in un'altra finestra, `npm run dev`; poi `http://localhost:5173/?server=localhost:8790`. Dagli
altri computer della stessa rete: `npm run dev -- --host` e `http://IP-DEL-MAC:5173/?server=IP-DEL-MAC:8790`.
