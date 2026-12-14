import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  advance,
  applyOrder,
  gameMinutesAt,
  PROTOCOL_VERSION,
  type ClientMessage,
  type GameState,
  type LobbyInfo,
  type NationId,
  type Order,
  type ServerMessage,
} from "@waw/shared";
import type { LoadedMap } from "../map/loadMap.js";
import type { LocalGame } from "./useLocalGame.js";

// Partita sul server (milestone 5): stessa interfaccia della partita locale, ma lo stato arriva dal server via WebSocket.
// Il client manda solo ordini. Per non aspettare la rete:
// - ogni ordine si prova prima sulla copia locale con le stesse validazioni del server (`applyOrder`), così l'errore si
//   vede subito e la mappa si muove subito;
// - tra un aggiornamento e l'altro la copia locale avanza da sola con `advance` (il motore è deterministico);
// - ogni stato che arriva dal server sostituisce la copia locale; se il server rifiuta un ordine accettato qui, si
//   chiede lo stato da capo.

export type ServerStatus = "connecting" | "lobby" | "playing" | "closed";

export interface ServerConnection {
  url: string;
  status: ServerStatus;
  lobby: LobbyInfo | null;
  /** Ultimo errore del server (ingresso rifiutato, connessione persa, ordine rifiutato dopo la prova locale). */
  error: string | null;
  join(nation: NationId): void;
}

export interface ServerGame extends LocalGame {
  server: ServerConnection;
}

/** Indirizzo del server dall'indirizzo della pagina (`?server=partita.esempio.it` o `?server=ws://casa:8790/ws`); null = partita locale. */
export function serverUrlFromPage(): string | null {
  const raw = new URLSearchParams(window.location.search).get("server");
  return raw ? normalizeServerUrl(raw) : null;
}

/**
 * Indirizzo completo del WebSocket da quello che scrive il giocatore: `partita.esempio.it` diventa
 * `wss://partita.esempio.it/ws`; `localhost:8790` e gli indirizzi di casa restano senza cifratura (`ws://`).
 */
export function normalizeServerUrl(input: string): string {
  let url = input
    .trim()
    .replace(/^https:\/\//, "wss://")
    .replace(/^http:\/\//, "ws://");
  if (!/^wss?:\/\//.test(url)) {
    const local = /^(localhost|127\.|192\.168\.|10\.|[^.:/]+(:|\/|$))/.test(url);
    url = `${local ? "ws" : "wss"}://${url}`;
  }
  const parsed = new URL(url);
  if (parsed.pathname === "/" || parsed.pathname === "") parsed.pathname = "/ws";
  return parsed.toString();
}

const LAST_SERVER_KEY = "waw.last-server";

/** L'ultimo server usato, per proporlo di nuovo nella Nuova partita. */
export function lastServer(): string {
  try {
    return localStorage.getItem(LAST_SERVER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Ricarica la pagina nella partita in rete di `input` (null = torna alla partita locale). */
export function switchServer(input: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (input) {
    const url = normalizeServerUrl(input);
    params.set("server", url);
    try {
      localStorage.setItem(LAST_SERVER_KEY, url);
    } catch {
      // Pazienza: la prossima volta si riscrive.
    }
  } else params.delete("server");
  const query = params.toString();
  window.location.href = `${window.location.pathname}${query ? `?${query}` : ""}`;
}

const tokenKey = (url: string) => `waw.server.${url}`;

function savedSeat(url: string): { nation: NationId; token: string } | null {
  try {
    return JSON.parse(localStorage.getItem(tokenKey(url)) ?? "null") as { nation: NationId; token: string } | null;
  } catch {
    return null;
  }
}

function saveSeat(url: string, seat: { nation: NationId; token: string } | null): void {
  try {
    if (seat) localStorage.setItem(tokenKey(url), JSON.stringify(seat));
    else localStorage.removeItem(tokenKey(url));
  } catch {
    // Senza archivio si rientra scegliendo di nuovo la nazione (che però risulterà presa): pazienza.
  }
}

export function useServerGame(map: LoadedMap, url: string): ServerGame {
  const world = useMemo(() => ({ map: map.data, nav: map.nav }), [map]);
  const [state, setState] = useState<GameState | null>(null);
  const [now, setNow] = useState(0);
  const [status, setStatus] = useState<ServerStatus>("connecting");
  const [lobby, setLobby] = useState<LobbyInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const socketRef = useRef<WebSocket | null>(null);
  const nationRef = useRef<NationId | null>(null);
  // Differenza tra l'orologio del server e quello di questo computer (ms).
  const offsetRef = useRef(0);
  const nextOrderId = useRef(1);
  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);

  const send = useCallback((msg: ClientMessage) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    let closedByUs = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      setStatus("connecting");
      const socket = new WebSocket(url);
      socketRef.current = socket;
      socket.onopen = () => socket.send(JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION } satisfies ClientMessage));
      socket.onmessage = (event) => {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        switch (msg.type) {
          case "lobby": {
            setLobby(msg.lobby);
            if (nationRef.current) return;
            setStatus("lobby");
            // Rientro automatico nella propria nazione.
            const seat = savedSeat(url);
            if (seat && msg.lobby.nations.some((n) => n.id === seat.nation))
              socket.send(JSON.stringify({ type: "join", nation: seat.nation, token: seat.token } satisfies ClientMessage));
            return;
          }
          case "joined":
            nationRef.current = msg.nation;
            saveSeat(url, { nation: msg.nation, token: msg.token });
            setError(null);
            setStatus("playing");
            return;
          case "state": {
            offsetRef.current = msg.serverNow - Date.now();
            const nation = nationRef.current;
            if (!nation) return;
            const next = { ...msg.state, playerNation: nation };
            stateRef.current = next;
            setState(next);
            setNow(gameMinutesAt(next.clock, serverNow()));
            return;
          }
          case "orderResult":
            if (msg.error !== null) {
              setError(msg.error);
              socket.send(JSON.stringify({ type: "sync" } satisfies ClientMessage));
            }
            return;
          case "error":
            setError(msg.message);
            // Il posto salvato non vale più (partita ricominciata o nazione presa da altri): si sceglie di nuovo.
            if (!nationRef.current) saveSeat(url, null);
            return;
        }
      };
      socket.onclose = () => {
        if (closedByUs) return;
        nationRef.current = null;
        setStatus("closed");
        setError("Connessione al server persa: riprovo tra pochi secondi…");
        retry = setTimeout(open, 3000);
      };
    };
    open();
    return () => {
      closedByUs = true;
      if (retry) clearTimeout(retry);
      socketRef.current?.close();
    };
  }, [url, serverNow]);

  // Tra un aggiornamento e l'altro la copia locale avanza da sola, come nella partita locale.
  const playing = state !== null;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const current = stateRef.current;
      if (!current) return;
      const minutes = gameMinutesAt(current.clock, serverNow());
      setNow(minutes);
      const next = advance(current, world, minutes);
      stateRef.current = next;
      setState(next);
    }, 1000);
    // Al ritorno da una scheda rimasta in secondo piano si chiede lo stato vero.
    const onVisible = () => {
      if (document.visibilityState === "visible") send({ type: "sync" });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [playing, world, serverNow, send]);

  const order = useCallback(
    (o: Order): string | null => {
      const current = stateRef.current;
      if (!current) return "Nessuna partita in corso.";
      const caught = advance(current, world, gameMinutesAt(current.clock, serverNow()));
      const result = applyOrder(caught, world, current.playerNation, o);
      if (!result.ok) return result.error;
      stateRef.current = result.state;
      setState(result.state);
      send({ type: "order", id: nextOrderId.current++, order: o });
      return null;
    },
    [world, serverNow, send],
  );

  const join = useCallback(
    (nation: NationId) => {
      setError(null);
      const seat = savedSeat(url);
      send({ type: "join", nation, ...(seat?.nation === nation ? { token: seat.token } : {}) });
    },
    [url, send],
  );

  const nowExact = useCallback(() => {
    const current = stateRef.current;
    return current ? gameMinutesAt(current.clock, serverNow()) : 0;
  }, [serverNow]);

  return {
    state,
    now,
    offline: null,
    dismissOffline: () => {},
    // Sul server la nazione si sceglie nella sala d'attesa, la velocità la decide chi avvia il server e la partita non si
    // abbandona dal client.
    start: (nation) => join(nation),
    reset: () => {},
    setSpeed: () => {},
    order,
    nowExact,
    server: { url, status, lobby, error, join },
  };
}
