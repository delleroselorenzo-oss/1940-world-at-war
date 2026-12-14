import { createServer, type Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { parseClientMessage, PROTOCOL_VERSION, type ClientMessage, type NationId, type ServerMessage } from "@waw/shared";
import type { Match } from "./match.js";

// Rete della partita condivisa: un server HTTP con il WebSocket su `/ws`. Ogni secondo la partita avanza (come nel
// browser della partita locale); lo stato va a tutti dopo ogni ordine accettato e comunque ogni `broadcastMs`.
// Tra un invio e l'altro i client fanno avanzare la loro copia da soli con lo stesso motore.

export interface ServerOptions {
  port: number;
  /** Indirizzo su cui ascoltare (di partenza tutti; `127.0.0.1` dietro a un proxy come Caddy). */
  host?: string;
  /** Ogni quanto si manda lo stato a tutti anche senza ordini (ms). */
  broadcastMs?: number;
  /** Ogni quanto la partita avanza sul server (ms). */
  tickMs?: number;
  /** Chiamata dopo ogni cambiamento che va salvato (ordine, ingresso); il salvataggio periodico lo fa chi avvia. */
  onChange?: () => void;
  log?: (line: string) => void;
}

interface Client {
  socket: WebSocket;
  nation: NationId | null;
}

export interface GameServer {
  http: Server;
  /** Porta su cui ascolta davvero (utile con `port: 0` nei test). */
  port: number;
  close(): Promise<void>;
}

export function startServer(match: Match, options: ServerOptions): Promise<GameServer> {
  const log = options.log ?? (() => {});
  const http = createServer((req, res) => {
    // Una pagina minima per controllare che il server sia acceso (e per i servizi che lo tengono sveglio).
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(`1940 World at War: partita ${match.state.mapId}, giorno ${Math.floor(match.state.time / 1440) + 1}\n`);
  });
  const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: 64 * 1024 });
  const clients = new Set<Client>();

  const send = (client: Client, msg: ServerMessage) => {
    if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(msg));
  };
  const online = () => new Set([...clients].flatMap((c) => (c.nation ? [c.nation] : [])));
  const sendLobbyToAll = () => {
    const lobby = match.lobby(online());
    for (const c of clients) send(c, { type: "lobby", lobby });
  };
  // Lo stato è uguale per tutti (`playerNation` lo mette il client): si serializza una volta sola.
  const broadcastState = () => {
    const players = [...clients].filter((c) => c.nation && c.socket.readyState === WebSocket.OPEN);
    if (players.length === 0) return;
    const text = JSON.stringify({ type: "state", state: match.state, serverNow: Date.now() } satisfies ServerMessage);
    for (const c of players) c.socket.send(text);
  };

  const handle = (client: Client, msg: ClientMessage) => {
    switch (msg.type) {
      case "hello":
        if (msg.protocol !== PROTOCOL_VERSION) {
          send(client, {
            type: "error",
            message: `Versione del gioco diversa da quella del server (${msg.protocol} invece di ${PROTOCOL_VERSION}): aggiorna la pagina.`,
          });
          client.socket.close();
          return;
        }
        send(client, { type: "lobby", lobby: match.lobby(online()) });
        return;
      case "join": {
        if (client.nation) return send(client, { type: "error", message: "Sei già in partita." });
        const result = match.join(msg.nation, msg.token);
        if (!result.ok) return send(client, { type: "error", message: result.error });
        // Un'altra scheda aperta con la stessa nazione lascia il posto a questa.
        for (const other of clients) if (other !== client && other.nation === msg.nation) other.socket.close(4000, "Entrato da un'altra parte");
        client.nation = msg.nation;
        log(`${msg.nation} è entrato`);
        options.onChange?.();
        send(client, { type: "joined", nation: msg.nation, token: result.token });
        match.catchUp(Date.now());
        send(client, { type: "state", state: match.state, serverNow: Date.now() });
        sendLobbyToAll();
        return;
      }
      case "order": {
        if (!client.nation) return send(client, { type: "orderResult", id: msg.id, error: "Prima scegli una nazione." });
        const error = match.order(client.nation, msg.order, Date.now());
        send(client, { type: "orderResult", id: msg.id, error });
        if (error === null) {
          options.onChange?.();
          broadcastState();
        }
        return;
      }
      case "sync":
        if (client.nation) {
          match.catchUp(Date.now());
          send(client, { type: "state", state: match.state, serverNow: Date.now() });
        }
        return;
    }
  };

  wss.on("connection", (socket) => {
    const client: Client = { socket, nation: null };
    clients.add(client);
    socket.on("message", (data) => {
      const msg = parseClientMessage(data.toString());
      if (!msg) return send(client, { type: "error", message: "Messaggio non valido." });
      try {
        handle(client, msg);
      } catch (e) {
        log(`Errore con un messaggio ${msg.type}: ${String(e)}`);
        send(client, { type: "error", message: "Errore del server." });
      }
    });
    socket.on("close", () => {
      clients.delete(client);
      if (client.nation) {
        log(`${client.nation} è uscito`);
        sendLobbyToAll();
      }
    });
  });

  const tick = setInterval(() => {
    try {
      match.catchUp(Date.now());
    } catch (e) {
      log(`Errore nel far avanzare la partita: ${String(e)}`);
    }
  }, options.tickMs ?? 1000);
  const broadcast = setInterval(broadcastState, options.broadcastMs ?? 10_000);

  return new Promise((resolve) => {
    http.listen(options.port, options.host, () => {
      const address = http.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      resolve({
        http,
        port,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(tick);
            clearInterval(broadcast);
            for (const c of clients) c.socket.terminate();
            wss.close();
            http.close(() => done());
          }),
      });
    });
  });
}
