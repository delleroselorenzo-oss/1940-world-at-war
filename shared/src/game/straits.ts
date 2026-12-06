import { lerpLngLat } from "../geo.js";
import { CONVOY } from "../data/naval.js";
import type { LngLat, NationId } from "../map/types.js";
import { cellAt, flatKm } from "../nav/grid.js";
import type { NavData, Strait } from "../nav/types.js";
import { atWar, hasAgreement } from "./diplomacy.js";
import { fleetPosition } from "./navy.js";
import type { GameState, StraitPolicy } from "./state.js";

// Stretti e convogli (1/12/2026, docs/game-design.md §8): chi controlla uno stretto decide, nazione per nazione, se i convogli
// passano liberi, pagano un pedaggio (una parte del carico, che va a lui) o vengono sequestrati (tutto il carico).
//  - Lo controlla chi ha la riva; una flotta di almeno `CONVOY.straitFleetMinShips` navi (anche sottomarini) entro
//    `CONVOY.straitFleetKm` lo prende al posto della riva, se lì non ci sono navi di chi ha la riva o dei suoi alleati.
//  - Gli alleati passano sempre liberi; chi è in guerra con la riva non passa affatto (stretto chiuso, `closedStraits`).

/** Alleati o la stessa nazione. */
function friends(state: GameState, a: NationId, b: NationId): boolean {
  return a === b || hasAgreement(state, a, b, "alliance");
}

/** Navi da guerra (sottomarini compresi) per nazione entro `CONVOY.straitFleetKm` dallo stretto, al minuto `t`. */
function shipsNear(state: GameState, strait: Strait, t: number): Map<NationId, number> {
  const out = new Map<NationId, number>();
  for (const f of Object.values(state.fleets)) {
    if (f.ships.length === 0 || f.transport || f.convoy) continue;
    if (flatKm(fleetPosition(f, t), strait.at) > CONVOY.straitFleetKm) continue;
    out.set(f.owner, (out.get(f.owner) ?? 0) + f.ships.length);
  }
  return out;
}

/** Chi controlla lo stretto al minuto `t`: le flotte che l'hanno preso, altrimenti chi ha le rive. */
export function straitControllers(state: GameState, strait: Strait, t: number): NationId[] {
  const shores = [...new Set(strait.provinces.map((p) => state.provinces[p]?.owner).filter((x): x is NationId => !!x))].sort();
  const ships = shipsNear(state, strait, t);
  const defended = [...ships.keys()].some((n) => shores.some((s) => friends(state, n, s)));
  if (defended) return shores;
  const fleets = [...ships].filter(([, count]) => count >= CONVOY.straitFleetMinShips).map(([n]) => n);
  return fleets.length > 0 ? fleets.sort() : shores;
}

/** Regola di `by` verso i convogli di `nation`: libera (null) per sé stessi, gli alleati e chi non ha regole. */
export function straitPolicy(state: GameState, by: NationId, nation: NationId): StraitPolicy | null {
  if (friends(state, by, nation) || atWar(state, by, nation)) return null;
  return state.straitPolicies?.[by]?.[nation] ?? null;
}

/** Quello che succede a un convoglio di `nation` nello stretto, al minuto `t`: le regole di chi lo controlla. */
export function straitCharges(state: GameState, strait: Strait, nation: NationId, t: number): { by: NationId; policy: StraitPolicy }[] {
  const out: { by: NationId; policy: StraitPolicy }[] = [];
  for (const by of straitControllers(state, strait, t)) {
    const policy = straitPolicy(state, by, nation);
    if (policy) out.push({ by, policy });
  }
  return out;
}

/** Parte del carico che resta dopo le regole (pedaggi in fila; un sequestro porta via tutto). */
export function cargoKept(charges: readonly { policy: StraitPolicy }[]): number {
  let kept = 1;
  for (const { policy } of charges) kept *= policy.mode === "seize" ? 0 : 1 - policy.rate;
  return kept;
}

/** Ogni quanti km si controlla la rotta per trovare gli stretti. */
const STEP_KM = 2;

/** Stretti che la rotta attraversa, in ordine, con il punto del passaggio e i km dalla partenza. */
export function straitsOnRoute(nav: NavData, points: readonly LngLat[]): { strait: Strait; at: LngLat; km: number }[] {
  const sea = nav.sea;
  if (!sea) return [];
  const out: { strait: Strait; at: LngLat; km: number }[] = [];
  let km = 0;
  let inside = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = flatKm(a, b);
    const steps = Math.max(1, Math.ceil(d / STEP_KM));
    for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
      const f = k / steps;
      const at: LngLat = lerpLngLat(a, b, f);
      const cell = cellAt(nav, at);
      const s = cell >= 0 ? (sea.strait[cell] ?? 0) : 0;
      if (s > 0 && s !== inside) out.push({ strait: sea.straits[s - 1]!, at, km: km + d * f });
      inside = s;
    }
    km += d;
  }
  return out;
}
