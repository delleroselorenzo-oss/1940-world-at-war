import type { MapData } from "../map/types.js";
import { VICTORY } from "../data/victory.js";
import { pairKey } from "./diplomacy.js";
import { createGame } from "./engine.js";
import { defaultPlayable } from "./victory.js";
import type { GameState } from "./state.js";

// Salvataggi di una mappa più vecchia: quando la mappa cambia (province nuove, come le province-città del 18/11/2026) una
// partita salvata prima non ha le province nuove nel suo stato. Per il motore una provincia senza stato è terra di nessuno
// e non ci si può entrare: le armate non trovano la strada. Qui le province mancanti si aggiungono come all'inizio di una
// partita nuova (padrone originale, morale e risorse di partenza) e quelle che la mappa non ha più si tolgono; lo stesso per le nazioni nuove.

/** Lo stato allineato alle province della mappa (nuovo oggetto se cambia qualcosa, altrimenti lo stesso). */
export function alignWithMap(state: GameState, map: MapData): GameState {
  const ids = new Set(map.provinces.map((p) => p.id));
  const missing = map.provinces.filter((p) => !state.provinces[p.id]);
  const stale = Object.keys(state.provinces).filter((id) => !ids.has(id));
  // Salvataggi di prima dei punti vittoria: soglia e nazioni giocabili di partenza.
  if (!state.victory) state = { ...state, victory: { percent: VICTORY.defaultPercent, playable: defaultPlayable(map), winner: null } };
  // Nazioni nuove (Tannu Tuva, 13/12/2026): senza il loro stato i conti dell'economia non tornano.
  const newNations = map.nations.map((n) => n.id).filter((id) => !state.nations[id]);
  if (missing.length === 0 && stale.length === 0 && newNations.length === 0) return state;
  const fresh = createGame(map, { playerNation: state.playerNation, realNowMs: 0, seed: state.seed });
  const provinces = { ...state.provinces };
  for (const p of missing) provinces[p.id] = fresh.provinces[p.id]!;
  for (const id of stale) delete provinces[id];
  const nations = { ...state.nations };
  const relations = { ...state.relations };
  for (const id of newNations) {
    nations[id] = fresh.nations[id]!;
    for (const { id: other } of map.nations) {
      const key = pairKey(id, other);
      if (other !== id && fresh.relations[key]) relations[key] = fresh.relations[key];
    }
  }
  return { ...state, provinces, nations, relations };
}
