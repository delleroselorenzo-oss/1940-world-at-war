import type { MapData } from "../map/types.js";
import { VICTORY } from "../data/victory.js";
import { createGame } from "./engine.js";
import { defaultPlayable } from "./victory.js";
import type { GameState } from "./state.js";

// Salvataggi di una mappa più vecchia: quando la mappa cambia (province nuove, come le province-città del 18/11/2026) una
// partita salvata prima non ha le province nuove nel suo stato. Per il motore una provincia senza stato è terra di nessuno
// e non ci si può entrare: le armate non trovano la strada. Qui le province mancanti si aggiungono come all'inizio di una
// partita nuova (padrone originale, morale e risorse di partenza) e quelle che la mappa non ha più si tolgono.

/** Lo stato allineato alle province della mappa (nuovo oggetto se cambia qualcosa, altrimenti lo stesso). */
export function alignWithMap(state: GameState, map: MapData): GameState {
  const ids = new Set(map.provinces.map((p) => p.id));
  const missing = map.provinces.filter((p) => !state.provinces[p.id]);
  const stale = Object.keys(state.provinces).filter((id) => !ids.has(id));
  // Salvataggi di prima dei punti vittoria: soglia e nazioni giocabili di partenza.
  if (!state.victory) state = { ...state, victory: { percent: VICTORY.defaultPercent, playable: defaultPlayable(map), winner: null } };
  if (missing.length === 0 && stale.length === 0) return state;
  const fresh = createGame(map, { playerNation: state.playerNation, realNowMs: 0, seed: state.seed });
  const provinces = { ...state.provinces };
  for (const p of missing) provinces[p.id] = fresh.provinces[p.id]!;
  for (const id of stale) delete provinces[id];
  return { ...state, provinces };
}
