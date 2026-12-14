import { BOT_FORCES, personalityOf } from "../data/bots.js";
import { AIRCRAFT_TYPES, isAircraftType, type ProducibleId, productionType } from "../data/air.js";
import type { BuildingId } from "../data/buildings.js";
import { isShipType, SHIP_TYPES } from "../data/naval.js";
import { UNIT_TYPES } from "../data/units.js";
import type { MapData, NationId, Province, ResourceId } from "../map/types.js";
import type { NavData } from "../nav/types.js";
import { affordsWithReserve, dangerOf } from "./botDefense.js";
import { buildingLevel, buildOptions, lineBusy } from "./buildings.js";
import { isHuman } from "./diplomacy.js";
import { nationProductionPerDay } from "./economy.js";
import { applyOrder, type Order } from "./orders.js";
import type { GameState } from "./state.js";

// Bot, strato 5: forze armate (14/12/2026, docs/game-design.md §11). Ogni `BOT_FORCES.everyMinutes` ogni bot:
//  1. confronta il denaro che spende al giorno per mantenere le sue forze (con quelle in produzione) con quello che incassa;
//  2. sotto la quota che vuole (pericolo × carattere) mette in produzione nelle linee libere delle sue città il tipo più
//     indietro rispetto alla composizione voluta: esercito misto, aerei, navi (se ha città sul mare);
//  3. se per un ramo gli manca la fabbrica (aeronautica, cantiere navale, artiglieria, corazzati), la costruisce.
// Le guarnigioni minime restano compito della difesa (botDefense.ts), che arruola prima e con una riserva più bassa.

type Branch = "land" | "air" | "navy";

/** Ramo di un tipo producibile. */
export function branchOf(type: ProducibleId): Branch {
  return isAircraftType(type) ? "air" : isShipType(type) ? "navy" : "land";
}

/** Mantenimento giornaliero in denaro (a pieno servizio) di un tipo producibile. */
function upkeepMoney(type: ProducibleId): number {
  const spec = isAircraftType(type) ? AIRCRAFT_TYPES[type] : isShipType(type) ? SHIP_TYPES[type] : UNIT_TYPES[type];
  return spec.upkeepPerDay.money ?? 0;
}

/** Denaro al giorno per mantenere le forze del bot, per tipo (con quelle in produzione nelle sue città). */
export function forcesUpkeep(state: GameState, bot: NationId): Map<ProducibleId, number> {
  const out = new Map<ProducibleId, number>();
  const add = (type: ProducibleId) => out.set(type, (out.get(type) ?? 0) + upkeepMoney(type));
  for (const a of Object.values(state.armies)) if (a.owner === bot) for (const u of a.units) add(u.type);
  for (const sq of Object.values(state.squadrons)) if (sq.owner === bot) for (const x of sq.aircraft) add(x.type);
  for (const f of Object.values(state.fleets)) {
    if (f.owner !== bot) continue;
    for (const s of f.ships) add(s.type);
    for (const u of f.transport?.army.units ?? []) add(u.type);
  }
  for (const [id, queue] of Object.entries(state.production)) if (state.provinces[id]?.owner === bot) for (const item of queue) add(item.unitType);
  return out;
}

/** Quota del denaro incassato che il bot vuole spendere nel mantenimento delle forze. */
export function forcesShare(state: GameState, map: MapData, bot: NationId): number {
  return BOT_FORCES.share[dangerOf(state, map, bot)] * BOT_FORCES.personality[personalityOf(bot, state.mode)];
}

/** Parte del mantenimento voluta per ogni ramo: le navi solo con città sul mare, in proporzione alle province sulla costa. */
function branchShares(cities: Province[], provinces: Province[]): Record<Branch, number> {
  const coastal = cities.some((c) => c.coastal) && provinces.length > 0 ? provinces.filter((p) => p.coastal).length / provinces.length : 0;
  const navy = Math.min(BOT_FORCES.navyMax, coastal * BOT_FORCES.navyPerCoast);
  const air = BOT_FORCES.airShare;
  return { land: 1 - air - navy, air, navy };
}

const MIX: Record<Branch, Readonly<Record<string, number>>> = { land: BOT_FORCES.land, air: BOT_FORCES.air, navy: BOT_FORCES.navy };

/** Le decisioni di produzione di `bot`, in ordine. */
export function forcesOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId): Order[] {
  const { map } = world;
  const income = nationProductionPerDay(map, state, bot).money;
  const want = income * forcesShare(state, map, bot);
  const upkeep = forcesUpkeep(state, bot);
  let total = [...upkeep.values()].reduce((n, v) => n + v, 0);

  const capital = map.nations.find((n) => n.id === bot)?.capitalProvince ?? null;
  const cities = map.provinces
    .filter((p) => p.type === "urban" && state.provinces[p.id]?.owner === bot)
    .sort((a, b) => Number(b.id === capital) - Number(a.id === capital) || b.population - a.population || (a.id < b.id ? -1 : 1));
  if (cities.length === 0) return [];
  const shares = branchShares(cities, map.provinces.filter((p) => state.provinces[p.id]?.owner === bot));
  const branchUpkeep: Record<Branch, number> = { land: 0, air: 0, navy: 0 };
  for (const [type, v] of upkeep) branchUpkeep[branchOf(type)] += v;

  const orders: Order[] = [];
  let budget = state;
  const pay = (cost: Partial<Record<ResourceId, number>>) => {
    const stock = { ...budget.nations[bot]!.stock };
    for (const [r, v] of Object.entries(cost)) stock[r as ResourceId] -= v ?? 0;
    budget = { ...budget, nations: { ...budget.nations, [bot]: { ...budget.nations[bot]!, stock } } };
  };
  /** Linee già usate in questo giro (città + edificio). */
  const busy = new Set<string>();
  const free = (city: Province, building: BuildingId) =>
    buildingLevel(state, city.id, building) > 0 && !lineBusy(state, city.id, building) && !busy.has(`${city.id}|${building}`);

  // Fabbriche che mancano per i rami voluti: una alla volta, nella città più grande che può (sul mare per il cantiere), e
  // solo se la quota voluta per quel tipo basta almeno per mantenerne uno.
  const factories: { building: BuildingId; type: ProducibleId; branch: Branch; where: Province[] }[] = [
    { building: "aircraftFactory", type: "fighter", branch: "air", where: cities },
    { building: "shipyard", type: "destroyer", branch: "navy", where: cities.filter((c) => c.coastal) },
    { building: "artilleryFactory", type: "artillery", branch: "land", where: cities },
    { building: "tankFactory", type: "lightTank", branch: "land", where: cities },
  ];
  const has = (building: BuildingId) =>
    cities.some((c) => buildingLevel(state, c.id, building) > 0 || state.construction[c.id]?.building === building);
  for (const { building, type, branch, where } of factories) {
    if (where.length === 0 || has(building)) continue;
    if (want * shares[branch] * (MIX[branch][type] ?? 0) < upkeepMoney(type)) continue;
    const city = where.find((c) => {
      const o = buildOptions(budget, c, bot).find((x) => x.building === building);
      return o && !o.missing && affordsWithReserve(budget, bot, o.cost, {}, BOT_FORCES.reserveDays);
    });
    if (city) {
      orders.push({ type: "build", province: city.id, building });
      pay(buildOptions(budget, city, bot).find((x) => x.building === building)!.cost);
      break;
    }
  }

  // Rami che si possono produrre adesso (con la loro fabbrica): le parti degli altri si dividono tra questi.
  const canMake = (branch: Branch) =>
    (Object.keys(MIX[branch]) as ProducibleId[]).some((type) => {
      const building = productionType(type).building;
      return cities.some((c) => buildingLevel(state, c.id, building) > 0 && (!isShipType(type) || c.coastal));
    });
  const active = (Object.keys(shares) as Branch[]).filter((b) => shares[b] > 0 && canMake(b));
  const activeSum = active.reduce((n, b) => n + shares[b], 0);

  for (let n = 0; n < BOT_FORCES.perRound && total < want; n++) {
    // I rami e i tipi sotto la loro parte (il più indietro prima; uno in più è tollerato), se c'è una linea libera: chi è
    // già oltre aspetta gli altri, così l'esercito resta misto anche se la caserma lavora più in fretta delle fabbriche.
    const behind = (have: number, part: number, of: number, slack: number) => have < part * of + slack;
    const branches = active
      .filter((b) => behind(branchUpkeep[b], shares[b] / activeSum, total, BOT_FORCES.branchSlack))
      .sort((a, b) => branchUpkeep[a] / shares[a] - branchUpkeep[b] / shares[b] || (a < b ? -1 : 1));
    let placed = false;
    for (const branch of branches) {
      const mix = MIX[branch];
      const types = (Object.keys(mix) as ProducibleId[])
        .filter((type) => behind(upkeep.get(type) ?? 0, mix[type]!, branchUpkeep[branch], upkeepMoney(type)))
        .sort((a, b) => (upkeep.get(a) ?? 0) / mix[a]! - (upkeep.get(b) ?? 0) / mix[b]! || (a < b ? -1 : 1));
      for (const type of types) {
        const spec = productionType(type);
        const city = cities.find((c) => free(c, spec.building) && (!isShipType(type) || c.coastal));
        const extra = isAircraftType(type) ? AIRCRAFT_TYPES[type].upkeepPerDay : isShipType(type) ? SHIP_TYPES[type].upkeepPerDay : UNIT_TYPES[type].upkeepPerDay;
        if (!city || !affordsWithReserve(budget, bot, spec.cost, extra, BOT_FORCES.reserveDays)) continue;
        orders.push({ type: "recruit", province: city.id, unitType: type });
        busy.add(`${city.id}|${spec.building}`);
        pay(spec.cost);
        const v = upkeepMoney(type);
        upkeep.set(type, (upkeep.get(type) ?? 0) + v);
        branchUpkeep[branch] += v;
        total += v;
        placed = true;
        break;
      }
      if (placed) break;
    }
    if (!placed) break;
  }
  return orders;
}

/** Giro della produzione militare dei bot. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botForces(s: GameState, world: { map: MapData; nav?: NavData }): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const bots = Object.keys(s.nations)
    .filter((n) => !isHuman(s, n) && world.map.provinces.some((p) => s.provinces[p.id]?.owner === n))
    .sort();
  for (const bot of bots)
    for (const order of forcesOrders(s, w, bot)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
