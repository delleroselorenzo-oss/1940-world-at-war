import type { NationId } from "../map/types.js";
import type { Order } from "../game/orders.js";
import type { GameState } from "../game/state.js";

// Messaggi tra il client e il server della partita condivisa (milestone 5), in JSON su WebSocket.
// Il server è l'unica fonte di verità: il client manda solo ordini, il server li valida con `applyOrder`
// e rimanda lo stato. Tra un aggiornamento e l'altro il client fa avanzare da sé la sua copia con `advance`
// (il motore è deterministico: la previsione coincide con quello che calcola il server).

/** Versione del protocollo: client e server di versioni diverse non si parlano. */
export const PROTOCOL_VERSION = 1;

/** Porta di partenza del server. */
export const DEFAULT_SERVER_PORT = 8790;

/** Una nazione nella sala d'attesa: giocabile o no, e se qualcuno l'ha già presa (e se è collegato adesso). */
export interface LobbyNation {
  id: NationId;
  name: string;
  playable: boolean;
  taken: boolean;
  online: boolean;
}

export interface LobbyInfo {
  mapId: string;
  mode: "historic" | "fiction";
  speed: number;
  /** Giorno di gioco raggiunto (1 = il primo). */
  day: number;
  nations: LobbyNation[];
}

export type ClientMessage =
  /** Prima cosa da mandare: chiede la sala d'attesa. */
  | { type: "hello"; protocol: number }
  /**
   * Prende una nazione libera, o riprende la propria con il `token` ricevuto la prima volta
   * (non c'è ancora il login: il token, salvato nel browser, fa da chiave della nazione).
   */
  | { type: "join"; nation: NationId; token?: string }
  /** Un ordine della propria nazione; `id` torna nella risposta. */
  | { type: "order"; id: number; order: Order }
  /** Chiede lo stato aggiornato (per esempio al ritorno da una scheda rimasta in secondo piano). */
  | { type: "sync" };

export type ServerMessage =
  | { type: "lobby"; lobby: LobbyInfo }
  /** Ingresso riuscito: la nazione è tua; conserva il token per rientrare. */
  | { type: "joined"; nation: NationId; token: string }
  /**
   * Stato della partita visto dalla tua nazione (`playerNation` è la tua).
   * `serverNow`: ora del server (ms), per correggere la differenza con l'orologio del client.
   */
  | { type: "state"; state: GameState; serverNow: number }
  /** Esito di un ordine: `error` nullo se è stato accettato (lo stato nuovo arriva subito dopo). */
  | { type: "orderResult"; id: number; error: string | null }
  | { type: "error"; message: string };

/** Legge un messaggio del client; null se non è JSON o non ha la forma giusta (il resto lo valida il server). */
export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const msg = data as Record<string, unknown>;
  switch (msg.type) {
    case "hello":
      return typeof msg.protocol === "number" ? { type: "hello", protocol: msg.protocol } : null;
    case "join":
      if (typeof msg.nation !== "string") return null;
      if (msg.token !== undefined && typeof msg.token !== "string") return null;
      return { type: "join", nation: msg.nation, ...(typeof msg.token === "string" ? { token: msg.token } : {}) };
    case "order": {
      if (typeof msg.id !== "number" || typeof msg.order !== "object" || msg.order === null) return null;
      const order = msg.order as Record<string, unknown>;
      return typeof order.type === "string" ? { type: "order", id: msg.id, order: msg.order as Order } : null;
    }
    case "sync":
      return { type: "sync" };
    default:
      return null;
  }
}
