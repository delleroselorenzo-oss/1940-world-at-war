import { randomBytes } from "node:crypto";
import {
  activeNations,
  advance,
  alignWithMap,
  applyOrder,
  createGame,
  defaultPlayable,
  gameMinutesAt,
  type GameState,
  type LobbyInfo,
  type NationId,
  type Order,
  type OrderResult,
  type World,
} from "@waw/shared";

// La partita condivisa del server: lo stato, chi gioca quale nazione e le regole di ingresso. Niente rete qui (la mette
// `server.ts`) e niente orologio di sistema: l'ora reale arriva da fuori, così si prova tutto nei test.

/** Al massimo 8 giocatori umani per partita (CLAUDE.md, "Decisioni prese"). */
export const MAX_HUMANS = 8;

export interface NewMatchOptions {
  mode: "historic" | "fiction";
  /** Velocità della partita (1 = tempo reale). */
  speed: number;
  /** Nazioni che i giocatori possono prendere (di partenza quelle giocabili della mappa); le altre ai bot. */
  playable?: NationId[];
  victoryPercent?: number;
}

/** Quello che si salva su disco: lo stato e le chiavi delle nazioni prese. */
export interface SavedMatch {
  version: 1;
  state: GameState;
  /** Chiave di ogni nazione presa da un giocatore (al posto del login, che arriverà con Supabase). */
  tokens: Record<NationId, string>;
}

export type JoinResult = { ok: true; token: string } | { ok: false; error: string };

export class Match {
  state: GameState;
  readonly tokens: Record<NationId, string>;

  constructor(
    readonly world: World,
    saved: SavedMatch,
  ) {
    this.state = alignWithMap(saved.state, world.map);
    this.tokens = { ...saved.tokens };
    this.state = { ...this.state, humans: Object.keys(this.tokens) };
  }

  static create(world: World, options: NewMatchOptions, nowMs: number): Match {
    const playable = options.playable ?? defaultPlayable(world.map);
    const unknown = playable.filter((id) => !world.map.nations.some((n) => n.id === id));
    if (unknown.length > 0) throw new Error(`Nazioni sconosciute: ${unknown.join(", ")}`);
    if (playable.length === 0) throw new Error("Nessuna nazione giocabile.");
    const state = createGame(world.map, {
      // Il motore vuole una nazione "di chi guarda": nella partita sul server ogni giocatore riceve la sua.
      playerNation: playable[0]!,
      realNowMs: nowMs,
      speed: options.speed,
      mode: options.mode,
      playable,
      nav: world.nav,
      ...(options.victoryPercent !== undefined ? { victoryPercent: options.victoryPercent } : {}),
    });
    return new Match(world, { version: 1, state: { ...state, humans: [] }, tokens: {} });
  }

  get playable(): NationId[] {
    return this.state.victory?.playable ?? defaultPlayable(this.world.map);
  }

  /** Porta la partita all'ora reale `nowMs`. */
  catchUp(nowMs: number): void {
    this.state = advance(this.state, this.world, gameMinutesAt(this.state.clock, nowMs));
  }

  /**
   * Un giocatore prende una nazione giocabile libera (da quel momento non la guida più il bot), oppure rientra nella sua
   * con il token avuto la prima volta.
   */
  join(nation: NationId, token: string | undefined): JoinResult {
    if (!this.playable.includes(nation)) return { ok: false, error: "Questa nazione non è giocabile in questa partita." };
    const owned = this.tokens[nation];
    if (owned !== undefined) return token === owned ? { ok: true, token } : { ok: false, error: "Questa nazione è già di un altro giocatore." };
    if (Object.keys(this.tokens).length >= MAX_HUMANS) return { ok: false, error: `La partita ha già ${MAX_HUMANS} giocatori.` };
    if (!activeNations(this.state).has(nation)) return { ok: false, error: "Questa nazione è stata sconfitta." };
    const fresh = randomBytes(16).toString("hex");
    this.tokens[nation] = fresh;
    this.state = { ...this.state, humans: Object.keys(this.tokens) };
    return { ok: true, token: fresh };
  }

  /** Applica un ordine di `nation` all'ora reale `nowMs`; restituisce l'errore, o null se è stato accettato. */
  order(nation: NationId, order: Order, nowMs: number): string | null {
    if (this.tokens[nation] === undefined) return "Non guidi questa nazione.";
    this.catchUp(nowMs);
    let result: OrderResult | undefined;
    try {
      result = applyOrder(this.state, this.world, nation, order);
    } catch {
      // Un ordine malformato (campi mancanti o del tipo sbagliato) non deve fermare la partita: lo stato resta com'era.
      return "Ordine non valido.";
    }
    if (!result) return "Ordine sconosciuto.";
    if (!result.ok) return result.error;
    this.state = result.state;
    return null;
  }

  lobby(online: ReadonlySet<NationId>): LobbyInfo {
    const playable = new Set(this.playable);
    return {
      mapId: this.state.mapId,
      mode: this.state.mode ?? "historic",
      speed: this.state.clock.speed,
      day: Math.floor(this.state.time / 1440) + 1,
      nations: this.world.map.nations
        .filter((n) => playable.has(n.id))
        .map((n) => ({ id: n.id, name: n.name, playable: true, taken: this.tokens[n.id] !== undefined, online: online.has(n.id) })),
    };
  }

  toSaved(): SavedMatch {
    return { version: 1, state: this.state, tokens: { ...this.tokens } };
  }
}
