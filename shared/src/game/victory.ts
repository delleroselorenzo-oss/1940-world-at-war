import { VICTORY } from "../data/victory.js";
import type { MapData, NationId, Province } from "../map/types.js";
import { logEvent } from "./diplomacy.js";
import type { GameState } from "./state.js";

// Punti vittoria e vittoria della partita (docs/game-design.md, §10).

/** La provincia è una città (vale punti vittoria)? */
export function isCity(p: Province): boolean {
  return p.type === "urban" || p.isCapital;
}

/** Punti vittoria di tutta la mappa. */
export function totalVictoryPoints(map: MapData): number {
  return map.provinces.filter(isCity).length * VICTORY.cityPoints;
}

/** Punti vittoria di ogni nazione adesso (le città che possiede). */
export function victoryPoints(state: Pick<GameState, "provinces">, map: MapData): Map<NationId, number> {
  const out = new Map<NationId, number>();
  for (const p of map.provinces) {
    if (!isCity(p)) continue;
    const owner = state.provinces[p.id]?.owner;
    if (owner) out.set(owner, (out.get(owner) ?? 0) + VICTORY.cityPoints);
  }
  return out;
}

/** Punti necessari per vincere con la soglia della partita. */
export function victoryTarget(state: Pick<GameState, "victory">, map: MapData): number {
  const pct = state.victory?.percent ?? VICTORY.defaultPercent;
  return Math.ceil((totalVictoryPoints(map) * pct) / 100);
}

/** Nazioni giocabili di partenza: quelle scritte nello scenario (le 8 grandi potenze del 1939), altrimenti quelle con almeno `VICTORY.playableMinCities` città. */
export function defaultPlayable(map: MapData): NationId[] {
  const listed = map.scenario?.playable?.filter((id) => map.nations.some((n) => n.id === id));
  if (listed?.length) return listed;
  return map.nations
    .filter((n) => map.provinces.filter((p) => p.nation === n.id && isCity(p)).length >= VICTORY.playableMinCities)
    .map((n) => n.id);
}

/**
 * Controlla la vittoria (modifica `s`): vince la prima nazione giocabile che arriva alla soglia, oppure l'unica nazione giocabile
 * che ha ancora delle città. Una volta decisa non cambia più. Restituisce true se è appena stata decisa.
 */
export function checkVictory(s: GameState, map: MapData, t: number): boolean {
  const v = s.victory;
  if (!v || v.winner) return false;
  const points = victoryPoints(s, map);
  const target = victoryTarget(s, map);
  let winner: NationId | null = null;
  // Vincono solo le nazioni giocabili (le altre sono dei bot di contorno).
  for (const [nation, n] of [...points].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)))
    if (v.playable.includes(nation) && n >= target) {
      winner = nation;
      break;
    }
  if (!winner && v.playable.length >= 2) {
    const alive = v.playable.filter((n) => (points.get(n) ?? 0) > 0);
    if (alive.length === 1) winner = alive[0]!;
  }
  if (!winner) return false;
  s.victory = { ...v, winner, wonAt: t };
  logEvent(s, { time: t, type: "victory", nation: winner, points: points.get(winner) ?? 0 });
  return true;
}
