import { BOT_SUPPORT } from "../data/bots.js";
import { CONVOY, SHIP_TYPES } from "../data/naval.js";
import type { LngLat, MapData, NationId, ProvinceId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { isWarFleet, portZone, seaPorts, zoneForces } from "./blockade.js";
import { atWar, isHuman } from "./diplomacy.js";
import { fleetHealth, fleetPosition, harborPoint } from "./navy.js";
import { applyOrder, type Order } from "./orders.js";
import type { Fleet, GameState } from "./state.js";
import { visionOf } from "./vision.js";

// Bot, strato 6: marina (14/12/2026, docs/game-design.md §11). Ogni `BOT_SUPPORT.everyMinutes` ogni bot, per ogni flotta da
// guerra:
//  1. danneggiata (sotto `fleetRetreat`): torna nel porto proprio più vicino e ci resta finché non è riparata (`fleetReady`);
//  2. in pace: resta in porto (se è in mare, rientra);
//  3. in guerra: caccia la flotta nemica vista più vicina se è `huntRatio` volte più forte; altrimenti va a bloccare il porto
//     nemico più vicino dove gli altri non sono più forti (le navi di superficie solo se sono almeno quante ne servono per il
//     blocco; i sottomarini aspettano lì i convogli). Un porto per flotta.

/** Forza di una flotta contro le navi: attacco + difesa contro le navi, per la vita. */
export function fleetStrength(f: Fleet): number {
  return f.ships.reduce((n, s) => n + (SHIP_TYPES[s.type].vsShip.attack + SHIP_TYPES[s.type].vsShip.defense) * (s.hp / SHIP_TYPES[s.type].hp), 0);
}

/** Meta della navigazione in corso (null se è ferma). */
function goal(f: Fleet): LngLat | null {
  return f.voyage ? f.voyage.points[f.voyage.points.length - 1]! : null;
}

/** Le decisioni navali di `bot` al minuto `t`, in ordine. */
export function navyOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number): Order[] {
  const { map, nav } = world;
  const fleets = Object.values(state.fleets)
    .filter((f) => f.owner === bot && isWarFleet(f))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (fleets.length === 0) return [];
  const orders: Order[] = [];
  const sail = (f: Fleet, target: LngLat) => {
    const g = goal(f);
    if (g && flatKm(g, target) < 5) return; // ci sta già andando
    if (!g && flatKm(f.position, target) < 5) return; // c'è già
    orders.push({ type: "sail", fleet: f.id, target });
  };

  // Porti propri (per rientrare).
  const home = seaPorts(map, state, bot).map((p) => ({ id: p.province, at: harborPoint(map, nav, p.province) }));
  const nearestHome = (at: LngLat) => [...home].sort((a, b) => flatKm(a.at, at) - flatKm(b.at, at) || (a.id < b.id ? -1 : 1))[0];

  const enemiesOf = Object.keys(state.nations).filter((n) => n !== bot && atWar(state, bot, n));
  const atWarNow = enemiesOf.length > 0;
  const vision = atWarNow ? visionOf(state, world, bot, t) : null;
  const enemyFleets = vision
    ? Object.values(state.fleets).filter((f) => isWarFleet(f) && vision.fleets.has(f.id) && atWar(state, bot, f.owner))
    : [];
  // Porti nemici da bloccare (con la loro zona di mare).
  const targets: { id: ProvinceId; at: LngLat; zone: number; owner: NationId }[] = [];
  for (const enemy of enemiesOf)
    for (const p of seaPorts(map, state, enemy)) targets.push({ id: p.province, at: harborPoint(map, nav, p.province), zone: portZone(nav, p.province), owner: enemy });
  const forces = new Map<NationId, ReturnType<typeof zoneForces>>();
  const forcesOf = (n: NationId) => forces.get(n) ?? forces.set(n, zoneForces(state, nav, n)).get(n)!;
  const taken = new Set<ProvinceId>();
  const hunted = new Set<string>();

  for (const f of fleets) {
    const at = fleetPosition(f, t);
    const health = fleetHealth(f);
    // 1. Danneggiata: in porto a ripararsi.
    if (health < BOT_SUPPORT.fleetRetreat || (f.port && health < BOT_SUPPORT.fleetReady)) {
      if (!f.port) {
        const h = nearestHome(at);
        if (h) sail(f, h.at);
      }
      continue;
    }
    // 2. In pace: in porto.
    if (!atWarNow) {
      if (!f.port) {
        const h = nearestHome(at);
        if (h) sail(f, h.at);
      }
      continue;
    }
    // 3a. Caccia: la flotta nemica vista più vicina abbastanza più debole.
    const mine = fleetStrength(f);
    const prey = enemyFleets
      .filter((e) => !hunted.has(e.id) && mine >= Math.max(fleetStrength(e), 1) * BOT_SUPPORT.huntRatio && flatKm(fleetPosition(e, t), at) <= BOT_SUPPORT.huntKm)
      .sort((a, b) => flatKm(fleetPosition(a, t), at) - flatKm(fleetPosition(b, t), at) || (a.id < b.id ? -1 : 1))[0];
    if (prey) {
      hunted.add(prey.id);
      sail(f, fleetPosition(prey, t));
      continue;
    }
    // 3b. Blocco: il porto nemico più vicino dove non c'è già un'altra flotta e il nemico non è più forte.
    const surface = f.ships.filter((s) => s.type !== "submarine").length;
    if (surface > 0 && surface < CONVOY.blockadeMinShips) {
      // Troppo poche per un blocco: aspetta rinforzi in porto.
      const h = f.port ? null : nearestHome(at);
      if (h) sail(f, h.at);
      continue;
    }
    const port = targets
      .filter((p) => !taken.has(p.id) && p.zone >= 0 && flatKm(p.at, at) <= BOT_SUPPORT.blockadeKm)
      .filter((p) => {
        const z = forcesOf(p.owner).get(p.zone);
        return surface === 0 || !z || z.defenders < surface;
      })
      .sort((a, b) => flatKm(a.at, at) - flatKm(b.at, at) || (a.id < b.id ? -1 : 1))[0];
    if (port) {
      taken.add(port.id);
      sail(f, port.at);
    } else if (!f.port) {
      const h = nearestHome(at);
      if (h) sail(f, h.at);
    }
  }
  return orders;
}

/** Giro della marina dei bot al minuto `t`. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botNavy(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const owners = new Set(Object.values(s.fleets).map((f) => f.owner));
  const bots = [...owners].filter((n) => s.nations[n] && !isHuman(s, n)).sort();
  for (const bot of bots)
    for (const order of navyOrders(s, w, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
