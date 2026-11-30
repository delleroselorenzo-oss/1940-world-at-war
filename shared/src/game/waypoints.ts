import type { LngLat, NationId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { joinRoutes, type Route } from "../nav/route.js";
import type { NavData } from "../nav/types.js";
import { marchPlan } from "./amphibious.js";
import { armyPosition, moverOf, remainingRoute, scheduleRoute, type Mover } from "./movement.js";
import { planRoute } from "./routing.js";
import type { Army, GameState, SeaPlan } from "./state.js";

// Tappe della marcia ("Aggiungi tappa"): il giocatore sceglie da dove passare, invece di lasciare al motore la strada più rapida.
//  - L'armata va dalla posizione alla prima tappa, poi alla seguente e così via fino alla meta, ogni tratto per la via più rapida.
//  - Le tappe si fanno via terra; solo l'ultimo tratto (verso la meta) può passare per mare.
//  - Il percorso con le tappe resta anche quando la marcia si ricalcola: dopo una battaglia, per un ponte distrutto, alla
//    partenza ritardata, dividendo l'armata. Le tappe già passate si riconoscono dalla marcia stessa (non servono altri dati).

/** Al massimo tante tappe per ordine. */
export const MAX_WAYPOINTS = 8;
/** Una tappa è raggiunta (o coincide con un punto del percorso) entro questa distanza. */
const AT_KM = 0.5;

/** Percorso via terra che passa per le tappe in ordine, o il motivo se una non si raggiunge. */
export function planLandVia(
  state: GameState,
  nav: NavData,
  nation: NationId,
  from: LngLat,
  via: readonly LngLat[],
  target: LngLat,
  mover: Mover,
): Route | string {
  const legs: Route[] = [];
  let at = from;
  for (const [i, stop] of [...via, target].entries()) {
    if (flatKm(at, stop) < AT_KM) continue;
    const route = planRoute(state, nav, nation, at, stop, mover);
    if (!route) return i < via.length ? `La tappa ${i + 1} non si raggiunge via terra.` : "Punto non raggiungibile via terra (senza attraversare paesi terzi).";
    legs.push(route);
    at = stop;
  }
  return legs.length > 0 ? joinRoutes(legs) : { points: [from, from], onRoad: [false], rail: [0], terrain: [1], km: 0 };
}

/** Come `marchPlan`, passando prima per le tappe (via terra); l'ultimo tratto può andare per mare. */
export function marchPlanVia(
  state: GameState,
  nav: NavData,
  nation: NationId,
  from: LngLat,
  via: readonly LngLat[],
  target: LngLat,
  mover: Mover,
): { route: Route; seaPlan: SeaPlan | null } | string {
  if (via.length === 0) return marchPlan(state, nav, nation, from, target, mover);
  const last = via[via.length - 1]!;
  const toLast = planLandVia(state, nav, nation, from, via.slice(0, -1), last, mover);
  if (typeof toLast === "string") return toLast.startsWith("La tappa") ? toLast : `La tappa ${via.length} non si raggiunge via terra.`;
  if (toLast.km === 0 && flatKm(from, last) >= AT_KM) return `La tappa ${via.length} non si raggiunge via terra.`;
  const end = marchPlan(state, nav, nation, last, target, mover);
  if (typeof end === "string") return end;
  return { route: toLast.km > 0 ? joinRoutes([toLast, end.route]) : end.route, seaPlan: end.seaPlan };
}

/** Tappe non ancora raggiunte al minuto `now` (in ordine). */
export function remainingVia(army: Army, now: number): LngLat[] {
  const via = army.via ?? [];
  if (via.length === 0) return [];
  if (army.departure) return [...via];
  const leg = army.move ?? army.halted;
  if (!leg) return [];
  // Indice del primo punto non ancora raggiunto: nella marcia dall'orario, nel resto sospeso dal combattimento è il secondo
  // (il primo è dove l'armata si è fermata).
  const next = army.move ? army.move.times.findIndex((t) => t > now) : 1;
  if (next < 0) return [];
  const out: LngLat[] = [];
  let from = 0;
  for (const stop of via) {
    let k = -1;
    for (let i = from; i < leg.points.length; i++)
      if (flatKm(leg.points[i]!, stop) < AT_KM) {
        k = i;
        break;
      }
    if (k < 0) continue;
    from = k + 1;
    if (k >= next) out.push(stop);
  }
  return out;
}

/** Tappe valide in un ordine: al massimo `MAX_WAYPOINTS` punti con coordinate numeriche. */
export function validWaypoints(via: unknown): via is LngLat[] {
  return (
    Array.isArray(via) &&
    via.length <= MAX_WAYPOINTS &&
    via.every((p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  );
}

/**
 * Ricalcola da adesso (minuto `t`) la marcia delle armate scelte da `which` verso la stessa meta, con le tappe rimaste:
 * serve quando cambiano le condizioni lungo la strada (un ponte che salta, una guerra che comincia). Anche il resto sospeso
 * dal combattimento. Chi non ha più strada si ferma.
 * Modifica le armate sul posto: vanno passate copie di lavoro.
 */
export function replanMarches(state: GameState, nav: NavData, t: number, which: (army: Army) => boolean): void {
  for (const a of Object.values(state.armies)) {
    if (!which(a)) continue;
    if (a.move) {
      const pos = armyPosition(a, t);
      const rest = remainingRoute(a.move, t, pos);
      if (!rest) continue;
      const route = planLandVia(state, nav, a.owner, pos, remainingVia(a, t), rest.points[rest.points.length - 1]!, moverOf(a));
      a.position = pos;
      a.move = typeof route !== "string" && route.km >= 0.5 ? scheduleRoute(route, moverOf(a), t) : null;
      if (!a.move) a.settledAt = t;
    } else if (a.halted) {
      const route = planLandVia(state, nav, a.owner, a.halted.points[0]!, remainingVia(a, t), a.halted.points[a.halted.points.length - 1]!, moverOf(a));
      a.halted =
        typeof route !== "string" ? { points: route.points, onRoad: route.onRoad, rail: route.rail, terrain: route.terrain, ...(route.sea ? { sea: route.sea } : {}) } : null;
    }
  }
}
