import { AIRCRAFT_TYPES } from "../data/air.js";
import { BOT_DEFENSE, BOT_FORCES, BOT_SUPPORT } from "../data/bots.js";
import type { LngLat, MapData, NationId } from "../map/types.js";
import { flatKm, provinceIdAt } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { airBases, basePosition, repairSquadronOption, squadronHealth, squadronRangeKm } from "./air.js";
import { isWarFleet } from "./blockade.js";
import { provinceCentres } from "./bombard.js";
import { affordsWithReserve } from "./botDefense.js";
import { atWar, isHuman } from "./diplomacy.js";
import { armyPosition } from "./movement.js";
import { fleetPosition } from "./navy.js";
import { applyOrder, type Order } from "./orders.js";
import type { GameState, Squadron } from "./state.js";
import { visionOf } from "./vision.js";

// Bot, strato 6: aviazione (14/12/2026, docs/game-design.md §11). Ogni `BOT_SUPPORT.everyMinutes` ogni bot, per ogni
// squadriglia a terra e pronta:
//  1. danneggiata (sotto `squadronRepair`): si ripara, se gli resta la riserva;
//  2. in guerra, con bombardieri: attacca il bersaglio nemico visto più conveniente entro il raggio d'azione: l'armata più
//     vicina alle sue città (quelle nel suo territorio prima), la flotta più vicina se la squadriglia è fatta per le navi;
//     se non vede niente a tiro, bombarda la città nemica più vicina;
//  3. in guerra, solo caccia: pattuglia sulla sua città più vicina a un nemico visto (entro la distanza del fronte);
//  4. niente a tiro: si sposta nella base più vicina al nemico, se ci guadagna abbastanza.
// In pace resta a terra. Tutto con gli stessi ordini dei giocatori.

/** La squadriglia è fatta per colpire le navi (più aerosiluranti che altri bombardieri). */
function antiShip(sq: Squadron): boolean {
  const torpedo = sq.aircraft.filter((a) => a.type === "torpedoBomber").length;
  const other = sq.aircraft.filter((a) => a.type === "tacticalBomber" || a.type === "strategicBomber").length;
  return torpedo > other;
}

/** La squadriglia ha aerei che bombardano (non solo caccia e ricognitori). */
function bombs(sq: Squadron): boolean {
  return sq.aircraft.some((a) => AIRCRAFT_TYPES[a.type].attack.soft >= 2 || AIRCRAFT_TYPES[a.type].vsShip >= 2);
}

/** Le decisioni aeree di `bot` al minuto `t`, in ordine. */
export function airOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number): Order[] {
  const { map, nav } = world;
  const squadrons = Object.values(state.squadrons)
    .filter((sq) => sq.owner === bot && sq.aircraft.length > 0 && !sq.flight && !sq.road && !sq.mission && !sq.patrol && !sq.transfer?.hops.length)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (squadrons.length === 0) return [];
  const orders: Order[] = [];

  // 1. Riparazioni (anche in pace).
  const ready: Squadron[] = [];
  for (const sq of squadrons) {
    if (squadronHealth(sq) < BOT_SUPPORT.squadronRepair) {
      const option = repairSquadronOption(state, sq);
      if (typeof option !== "string" && affordsWithReserve(state, bot, option.cost as Record<string, number>, {}, BOT_FORCES.reserveDays))
        orders.push({ type: "repairSquadron", squadron: sq.id });
      continue;
    }
    if (sq.readyAt <= t) ready.push(sq);
  }
  const enemies = Object.keys(state.nations).filter((n) => n !== bot && atWar(state, bot, n));
  if (enemies.length === 0 || ready.length === 0) return orders;

  const vision = visionOf(state, world, bot, t);
  const centres = provinceCentres(world);
  const cities = map.provinces.filter((p) => p.type === "urban" && state.provinces[p.id]?.owner === bot).map((p) => centres.get(p.id)!);
  const nearCity = (at: LngLat) => Math.min(Infinity, ...cities.map((c) => flatKm(c, at)));
  const armies = Object.values(state.armies)
    .filter((a) => a.units.length > 0 && vision.armies.has(a.id) && atWar(state, bot, a.owner))
    .map((a) => {
      const at = armyPosition(a, t);
      const province = provinceIdAt(nav, at);
      const home = province !== null && state.provinces[province]?.owner === bot;
      return { id: a.id, at, score: nearCity(at) + (home ? 0 : BOT_SUPPORT.awayKm) };
    });
  const fleets = Object.values(state.fleets)
    .filter((f) => isWarFleet(f) && vision.fleets.has(f.id) && atWar(state, bot, f.owner))
    .map((f) => ({ id: f.id, at: fleetPosition(f, t) }));
  const enemyCities = map.provinces
    .filter((p) => p.type === "urban" && enemies.includes(state.provinces[p.id]?.owner ?? ""))
    .map((p) => ({ id: p.id, at: centres.get(p.id)! }));
  const enemyLand = [...centres].filter(([id]) => enemies.includes(state.provinces[id]?.owner ?? "")).map(([, at]) => at);
  const bases = airBases(state, map, bot);

  for (const sq of ready) {
    const from = basePosition(state, map, sq.base, t);
    if (!from) continue;
    const radius = squadronRangeKm(sq) / 2;
    if (bombs(sq)) {
      // 2. Attacco: le navi prima per gli aerosiluranti, altrimenti le armate.
      const ships = fleets.filter((f) => flatKm(from, f.at) <= radius).sort((a, b) => flatKm(from, a.at) - flatKm(from, b.at) || (a.id < b.id ? -1 : 1));
      const land = armies.filter((a) => flatKm(from, a.at) <= radius).sort((a, b) => a.score - b.score || (a.id < b.id ? -1 : 1));
      // Niente di visto a tiro: la città nemica più vicina (edifici e morale), che intanto si scopre.
      const city = enemyCities.filter((c) => flatKm(from, c.at) <= radius).sort((a, b) => flatKm(from, a.at) - flatKm(from, b.at) || (a.id < b.id ? -1 : 1))[0];
      const target = antiShip(sq) ? (ships[0] ?? land[0] ?? city) : (land[0] ?? ships[0] ?? city);
      if (target) {
        orders.push({ type: "airStrike", squadron: sq.id, target: target.id });
        continue;
      }
    } else {
      // 3. Caccia: pattuglia sulla città più minacciata a portata.
      const threats = [...armies.map((a) => a.at), ...fleets.map((f) => f.at)];
      const city = cities
        .map((c) => ({ at: c, km: Math.min(Infinity, ...threats.map((x) => flatKm(c, x))) }))
        .filter((c) => c.km <= BOT_DEFENSE.frontKm && flatKm(from, c.at) <= radius)
        .sort((a, b) => a.km - b.km)[0];
      if (city) {
        orders.push({ type: "patrol", squadron: sq.id, at: city.at });
        continue;
      }
    }
    // 4. Niente a tiro: la base più vicina al nemico (armate viste, o il suo territorio).
    if (state.provinces[sq.base] === undefined) continue; // su una portaerei: la base si muove con la flotta
    const goals = armies.length > 0 ? armies.map((a) => a.at) : enemyLand;
    if (goals.length === 0) continue;
    const gap = (at: LngLat) => Math.min(...goals.map((g) => flatKm(g, at)));
    const best = bases.filter((b) => b.id !== sq.base).sort((a, b) => gap(a.center) - gap(b.center) || (a.id < b.id ? -1 : 1))[0];
    if (best && gap(best.center) + BOT_SUPPORT.rebaseGainKm <= gap(from)) orders.push({ type: "fly", squadron: sq.id, base: best.id });
  }
  return orders;
}

/** Giro dell'aviazione dei bot al minuto `t`. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botAir(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const owners = new Set(Object.values(s.squadrons).map((sq) => sq.owner));
  const bots = [...owners].filter((n) => s.nations[n] && !isHuman(s, n)).sort();
  for (const bot of bots)
    for (const order of airOrders(s, w, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
