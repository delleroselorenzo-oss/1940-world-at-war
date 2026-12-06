import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  advance,
  alignWithMap,
  applyOrder,
  createGame,
  ECONOMY,
  gameMinutesAt,
  RESOURCE_IDS,
  withSpeed,
  type GameState,
  type NationId,
  type Order,
  type ResourceAmounts,
} from "@waw/shared";
import type { LoadedMap } from "../map/loadMap.js";
import { deleteGame, loadGame, saveGame } from "./storage.js";

/** Risorse maturate mentre il giocatore era via, mostrate al rientro. */
export interface OfflineReport {
  minutes: number;
  gained: ResourceAmounts;
}

export interface LocalGame {
  state: GameState | null;
  /** Minuti di gioco "adesso" (anche a metà tick), aggiornati ogni secondo. */
  now: number;
  offline: OfflineReport | null;
  dismissOffline(): void;
  /** Nuova partita: la tua nazione e le scelte di chi la crea (soglia di vittoria, nazioni giocabili). */
  start(nation: NationId, options?: { victoryPercent?: number; playable?: NationId[]; mode?: "historic" | "fiction" }): void;
  reset(): void;
  setSpeed(speed: number): void;
  /** Invia un ordine del giocatore; restituisce il messaggio d'errore se non è valido. */
  order(order: Order): string | null;
  /** Minuto di gioco esatto in questo istante (per le animazioni). */
  nowExact(): number;
}

/**
 * Partita locale nel browser: il motore di /shared fa i conti, qui si gestiscono
 * il passare del tempo reale e il salvataggio. Più avanti lo stesso ruolo lo avrà il server.
 */
/** `fresh`: la mappa è stata appena scelta nella Nuova partita, quindi non si riprende il salvataggio di quella mappa. */
export function useLocalGame(map: LoadedMap, options: { fresh?: boolean } = {}): LocalGame {
  const fresh = options.fresh ?? false;
  const [state, setState] = useState<GameState | null>(null);
  const [now, setNow] = useState(0);
  const [offline, setOffline] = useState<OfflineReport | null>(null);
  const world = useMemo(() => ({ map: map.data, nav: map.nav }), [map]);

  // Al caricamento: riprende la partita salvata e recupera il tempo trascorso offline.
  useEffect(() => {
    if (fresh) return;
    const loaded = loadGame(map.data.id);
    if (!loaded) return;
    // Un salvataggio di una mappa più vecchia non ha le province nuove: senza, le armate non ci possono entrare.
    const saved = alignWithMap(loaded, map.data);
    if (saved !== loaded) saveGame(saved);
    const minutes = gameMinutesAt(saved.clock, Date.now());
    const caught = advance(saved, world, minutes);
    // L'avviso ha senso solo se nel frattempo c'è stato almeno un accredito.
    if (Math.floor(caught.time / ECONOMY.tickMinutes) > Math.floor(saved.time / ECONOMY.tickMinutes)) {
      const before = saved.nations[saved.playerNation]!.stock;
      const after = caught.nations[caught.playerNation]!.stock;
      const gained = Object.fromEntries(RESOURCE_IDS.map((r) => [r, after[r] - before[r]])) as ResourceAmounts;
      setOffline({ minutes: Math.round(caught.time - saved.time), gained });
      saveGame(caught);
    }
    setState(caught);
    setNow(minutes);
  }, [map, world, fresh]);

  // Mentre si gioca: ogni secondo la partita avanza (arrivi, arruolamenti, tick di produzione).
  const stateRef = useRef(state);
  stateRef.current = state;
  const playing = state !== null;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const current = stateRef.current;
      if (!current) return;
      const minutes = gameMinutesAt(current.clock, Date.now());
      setNow(minutes);
      const next = advance(current, world, minutes);
      saveGame(next);
      setState(next);
    }, 1000);
    return () => clearInterval(id);
  }, [playing, world]);

  const start = useCallback(
    (nation: NationId, options: { victoryPercent?: number; playable?: NationId[]; mode?: "historic" | "fiction" } = {}) => {
      const game = createGame(map.data, { playerNation: nation, realNowMs: Date.now(), nav: map.nav, ...options });
      saveGame(game);
      setState(game);
      setNow(0);
      setOffline(null);
    },
    [map],
  );

  const reset = useCallback(() => {
    deleteGame(map.data.id);
    setState(null);
    setOffline(null);
  }, [map]);

  const setSpeed = useCallback((speed: number) => {
    setState((s) => {
      if (!s) return s;
      const next = { ...s, clock: withSpeed(s.clock, Date.now(), speed) };
      saveGame(next);
      return next;
    });
  }, []);

  const order = useCallback(
    (o: Order): string | null => {
      const current = stateRef.current;
      if (!current) return "Nessuna partita in corso.";
      // L'ordine vale "adesso": prima si porta la partita all'ora attuale.
      const caught = advance(current, world, gameMinutesAt(current.clock, Date.now()));
      const result = applyOrder(caught, world, caught.playerNation, o);
      if (!result.ok) return result.error;
      saveGame(result.state);
      stateRef.current = result.state;
      setState(result.state);
      return null;
    },
    [world],
  );

  const nowExact = useCallback(() => {
    const current = stateRef.current;
    return current ? gameMinutesAt(current.clock, Date.now()) : 0;
  }, []);

  return { state, now, offline, dismissOffline: () => setOffline(null), start, reset, setSpeed, order, nowExact };
}
