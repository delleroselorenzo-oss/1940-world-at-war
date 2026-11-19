import { AIR } from "../data/air.js";
import { COMBAT } from "../data/combat.js";
import { travelKmh } from "../data/movement.js";
import type { MapData, ProvinceId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { airBases, isAirBase, refuelMinutes, squadronPosition, squadronRangeKm, startTransfer, transferMissing } from "./air.js";
import { atWar, logEvent } from "./diplomacy.js";
import { mapIndex } from "./mapIndex.js";
import { armyPosition, scheduleRoute, type Mover } from "./movement.js";
import { planRoute } from "./routing.js";
import type { GameState, Squadron } from "./state.js";
import { terrainSpeeds } from "./terrain.js";

// Trasferimento oltre la portata (docs/game-design.md, §9 "Aviazione", deciso il 25/10/2026, fatto il 19/11/2026):
// se la base d'arrivo è più lontana della portata, la squadriglia fa scalo nelle basi che servono; se nemmeno così ci
// arriva, vola fino alla base raggiungibile più vicina alla meta e da lì prosegue a terra come convoglio, alla velocità
// dell'artiglieria e anche in treno, sulle strade dove possono passare le truppe. Il convoglio non si difende: se
// un'armata nemica lo raggiunge, gli aerei vanno persi.

/** Come il convoglio si muove a terra. */
function convoyMover(): Mover {
  return { speedKmh: travelKmh(AIR.convoyKmh), boardMinutes: 0, useRail: true, terrain: terrainSpeeds(["artillery"]) };
}

export interface LongTransfer {
  /** Basi dove volare, in ordine (l'ultima è la meta se ci si arriva in volo). */
  hops: ProvinceId[];
  /** La meta, se l'ultimo tratto è a terra. */
  road: ProvinceId | null;
}

/**
 * Come portare la squadriglia (a terra) alla base `dest` oltre la portata, o perché non si può: il percorso con meno km
 * tra le basi (ogni volo entro la portata); se la meta non si raggiunge in volo, fino alla base raggiungibile più vicina
 * a lei e poi a terra (serve una strada percorribile).
 */
export function planLongTransfer(state: GameState, map: MapData, nav: NavData | undefined, sq: Squadron, dest: ProvinceId): LongTransfer | string {
  if (sq.flight || sq.road) return "La squadriglia è in viaggio.";
  if (state.fleets[dest]) return "Una portaerei si raggiunge solo in volo, entro la portata.";
  if (!isAirBase(state, dest, sq.owner)) return "Non è una tua base aerea (serve un aeroporto o una fabbrica aeronautica, tua o di un alleato).";
  const range = squadronRangeKm(sq);
  const index = mapIndex(map).provinces;
  const bases = airBases(state, map, sq.owner).filter((p) => p.id !== sq.base);
  const start = index.get(sq.base);
  if (!start) return "La squadriglia non è in una base di terra.";
  // Dijkstra sui km di volo.
  const nodes = [start, ...bases];
  const dist = nodes.map((_, i) => (i === 0 ? 0 : Infinity));
  const prev = nodes.map(() => -1);
  const done = nodes.map(() => false);
  for (;;) {
    let i = -1;
    for (let k = 0; k < nodes.length; k++) if (!done[k] && dist[k]! < Infinity && (i < 0 || dist[k]! < dist[i]!)) i = k;
    if (i < 0) break;
    done[i] = true;
    for (let k = 0; k < nodes.length; k++) {
      const hop = flatKm(nodes[i]!.center, nodes[k]!.center);
      if (!done[k] && hop <= range && dist[i]! + hop < dist[k]!) [dist[k], prev[k]] = [dist[i]! + hop, i];
    }
  }
  const pathTo = (k: number) => {
    const out: ProvinceId[] = [];
    for (let j = k; j > 0; j = prev[j]!) out.unshift(nodes[j]!.id);
    return out;
  };
  const target = nodes.findIndex((p) => p.id === dest);
  if (target > 0 && dist[target]! < Infinity) return { hops: pathTo(target), road: null };
  // Non ci si arriva in volo: fino alla base raggiungibile più vicina alla meta, poi a terra.
  if (!nav) return "Troppo lontano, e senza strade per proseguire a terra.";
  const goal = index.get(dest)!.center;
  let near = -1;
  for (let k = 0; k < nodes.length; k++)
    if (done[k] && (near < 0 || flatKm(nodes[k]!.center, goal) < flatKm(nodes[near]!.center, goal))) near = k;
  const route = planRoute(state, nav, sq.owner, nodes[near]!.center, goal, convoyMover());
  if (!route) return "Troppo lontano: nessuna base vicina da cui proseguire a terra fino alla meta.";
  return { hops: pathTo(near), road: dest };
}

/** Avvia il trasferimento (dopo `planLongTransfer`). Modifica `sq`. */
export function startLongTransfer(state: GameState, map: MapData, sq: Squadron, plan: LongTransfer, t: number): void {
  sq.mission = null;
  sq.patrol = null;
  const [first, ...rest] = plan.hops;
  sq.transfer = { hops: rest, road: plan.road };
  if (first && sq.readyAt <= t) startTransfer(state, sq, map, first, t);
  else if (first) sq.transfer = { hops: plan.hops, road: plan.road };
}

/** Dove sta il convoglio a terra al minuto `t`. */
export function roadPosition(sq: Squadron, t: number) {
  return armyPosition({ position: sq.road!.move.points[0]!, move: sq.road!.move } as never, t);
}

/**
 * A ogni passo del motore: i convogli a terra arrivati diventano squadriglie nella base (con il rifornimento); quelli
 * raggiunti da un'armata nemica vanno persi; le squadriglie con un trasferimento in corso, pronte, proseguono (volo
 * verso il prossimo scalo o partenza a terra). Restituisce true se è cambiato qualcosa.
 */
export function airTransferOps(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  let changed = false;
  for (const sq of Object.values(s.squadrons)) {
    if (sq.road) {
      const at = roadPosition(sq, t);
      const caught = Object.values(s.armies).some(
        (a) => a.units.length > 0 && atWar(s, sq.owner, a.owner) && flatKm(armyPosition(a, t), at) <= COMBAT.contactKm,
      );
      if (caught) {
        logEvent(s, { time: t, type: "squadronLost", owner: sq.owner, at, province: null });
        delete s.squadrons[sq.id];
        changed = true;
        continue;
      }
      const end = sq.road.move.times[sq.road.move.times.length - 1]!;
      if (end <= t) {
        sq.base = sq.road.to;
        sq.road = null;
        sq.transfer = null;
        sq.readyAt = t + refuelMinutes(s, sq, sq.base);
        changed = true;
      }
      continue;
    }
    const tr = sq.transfer;
    if (!tr || sq.flight || sq.readyAt > t) continue;
    const [next, ...rest] = tr.hops;
    if (next) {
      if (transferMissing({ ...s, time: t }, world.map, sq, next)) sq.transfer = null;
      else {
        sq.transfer = { hops: rest, road: tr.road };
        startTransfer(s, sq, world.map, next, t);
      }
      changed = true;
      continue;
    }
    if (tr.road && world.nav) {
      const goal = mapIndex(world.map).provinces.get(tr.road)!.center;
      const route = planRoute(s, world.nav, sq.owner, squadronPosition(s, sq, world.map, t), goal, convoyMover());
      if (route) sq.road = { move: scheduleRoute(route, convoyMover(), t), to: tr.road };
    }
    sq.transfer = null;
    changed = true;
  }
  return changed;
}

/** Prossimo minuto in cui un trasferimento ha qualcosa da fare (arrivo del convoglio a terra, ripartenza dopo il rifornimento). */
export function nextTransferEvent(s: GameState): number {
  let next = Infinity;
  for (const sq of Object.values(s.squadrons)) {
    if (sq.road) next = Math.min(next, sq.road.move.times[sq.road.move.times.length - 1]!);
    else if (sq.transfer && !sq.flight) next = Math.min(next, Math.max(sq.readyAt, s.time + 1e-9));
  }
  return next;
}

