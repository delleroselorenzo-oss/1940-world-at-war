import { BOT_DEFENSE, BOT_ECONOMY } from "../data/bots.js";
import type { ProducibleId } from "../data/air.js";
import { nextResearch, researchMissing } from "./research.js";
import { BUILDING_TYPES, BUILDINGS, type BuildingId } from "../data/buildings.js";
import { MARKET } from "../data/diplomacy.js";
import { RESOURCE_IDS, TRADE } from "../data/economy.js";
import { UNIT_TYPES } from "../data/units.js";
import type { MainResourceId, MapData, NationId, Province, ResourceId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { provinceCentres } from "./bombard.js";
import { affordsWithReserve } from "./botDefense.js";
import { buildingCost, buildingLevel, buildOptions, effectiveBuildings } from "./buildings.js";
import { atWar, isHuman } from "./diplomacy.js";
import { netPerDayByNation, nationUpkeepPerDay, provinceProductionPerDay } from "./economy.js";
import { armyPosition } from "./movement.js";
import { applyOrder, type Order } from "./orders.js";
import type { GameState, ResourceAmounts } from "./state.js";
import { importCapacityPerDay, TRADABLE, tradePerDay } from "./trade.js";
import { availableWorks, countRole } from "./works.js";

const BUILDINGS_MAX_INDUSTRY = BUILDING_TYPES.industry.maxLevel;

// Bot, strato 3: economia (5/12/2026, docs/game-design.md §11). Ogni `BOT_ECONOMY.everyMinutes` ogni bot:
//  1. guarda il saldo giornaliero di ogni risorsa (produzione − mantenimento + importazioni e carburante sintetico);
//  2. mercato estero: un contratto per coprire una risorsa in rosso; lo riduce quando avanza molto;
//  3. costruisce una cosa secondo il bisogno, solo oltre la riserva: fortificazioni al fronte (col genio), propaganda dove
//     il morale è basso, ufficio di reclutamento se manca manodopera, carburante sintetico se manca petrolio e avanza
//     metallo, altrimenti industria dove rende di più (la risorsa più in rosso, o il denaro), un livello alla volta e solo
//     dove si ripaga entro `BOT_ECONOMY.industryPaybackDays`;
//  4. borsa: vende parte di quello che avanza molto, compra quello che manca e i contratti non coprono.
// Tutto con gli stessi ordini dei giocatori.

/** Saldo giornaliero della nazione con importazioni e carburante sintetico. */
export function dailyBalance(map: MapData, state: GameState, nation: NationId): ResourceAmounts {
  const net = netPerDayByNation(map, state).get(nation)!;
  const trade = tradePerDay(map, state, nation);
  const out = { ...net };
  for (const r of RESOURCE_IDS) out[r] += trade[r];
  return out;
}

const round100 = (x: number) => Math.ceil(x / 100) * 100;

/** Le decisioni economiche di `bot` al minuto `t`, in ordine. */
export function economyOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number): Order[] {
  const { map } = world;
  const orders: Order[] = [];
  const balance = dailyBalance(map, state, bot);
  const stock = state.nations[bot]!.stock;
  const contracts = state.nations[bot]!.imports ?? {};
  const mine = map.provinces.filter((p) => state.provinces[p.id]?.owner === bot);

  // 2. Mercato estero.
  const capacity = importCapacityPerDay(map, state, bot, world.nav).total;
  let contracted = Object.values(contracts).reduce((n, v) => n + (v ?? 0), 0);
  const uncovered: Partial<Record<ResourceId, number>> = {};
  for (const r of TRADABLE) {
    const now = contracts[r] ?? 0;
    if (balance[r] < 0) {
      const want = now + round100(-balance[r] * BOT_ECONOMY.importCover);
      const room = Math.max(0, capacity - (contracted - now));
      const perDay = Math.min(want, Math.floor(room / 100) * 100);
      // Il contratto si paga in denaro: se il saldo del denaro lo regge, o se la cassa lo copre per `reserveDays`.
      const extraCost = (perDay - now) * (TRADE.prices[r] ?? 1);
      if (perDay > now && (balance.money - extraCost >= 0 || stock.money >= extraCost * BOT_ECONOMY.reserveDays)) {
        orders.push({ type: "setImport", resource: r, perDay });
        contracted += perDay - now;
      }
      if (perDay < want) uncovered[r] = want - Math.max(perDay, now);
    } else if (now > 0 && balance[r] > Math.max(BOT_ECONOMY.importSlack, now * 0.5)) {
      const perDay = Math.max(0, Math.floor((now - (balance[r] - BOT_ECONOMY.importSlack)) / 100) * 100);
      orders.push({ type: "setImport", resource: r, perDay });
      contracted -= now - perDay;
    }
  }

  // 3. Una costruzione (la prima che serve e che si può pagare oltre la riserva).
  const build = construction(state, world, bot, balance, mine, t);
  if (build) orders.push(build);

  // 3b. Una ricerca, se c'è un posto libero: la linea delle unità che il bot ha di più, oltre la riserva.
  const study = researchChoice(state, bot);
  if (study) orders.push({ type: "research", line: study });

  // 4. Borsa: un ordine per risorsa al massimo.
  const upkeep = nationUpkeepPerDay(state, bot);
  const open = new Set(state.market.orders.filter((o) => o.nation === bot).map((o) => o.resource));
  for (const r of MARKET.resources as readonly MainResourceId[]) {
    if (open.has(r)) continue;
    const price = TRADE.prices[r] ?? 1;
    const keep = Math.max(BOT_ECONOMY.surplusMin, BOT_ECONOMY.surplusDays * (upkeep[r] ?? 0));
    if (stock[r] > keep && balance[r] >= 0) {
      const amount = Math.floor(((stock[r] - keep) * BOT_ECONOMY.sellShare) / 100) * 100;
      if (amount >= MARKET.minAmount) orders.push({ type: "placeMarketOrder", side: "sell", resource: r, amount, price });
      continue;
    }
    const gap = uncovered[r] ?? 0;
    if (gap > 0) {
      const amount = Math.max(MARKET.minAmount, round100(gap * BOT_ECONOMY.buyDays));
      const offer = Math.round(price * BOT_ECONOMY.buyPremium * 100) / 100;
      if (affordsWithReserve(state, bot, { money: amount * offer }, {}, BOT_DEFENSE.reserveDays))
        orders.push({ type: "placeMarketOrder", side: "buy", resource: r, amount, price: offer });
    }
  }
  return orders;
}

/** La linea da ricercare (o null): tra quelle delle unità che il bot ha in campo, la più numerosa che può pagare. */
export function researchChoice(state: GameState, bot: NationId): ProducibleId | null {
  const count = new Map<ProducibleId, number>();
  const add = (id: ProducibleId) => count.set(id, (count.get(id) ?? 0) + 1);
  for (const a of Object.values(state.armies)) if (a.owner === bot) for (const u of a.units) add(u.type);
  for (const f of Object.values(state.fleets)) if (f.owner === bot) for (const x of f.ships) add(x.type);
  for (const sq of Object.values(state.squadrons)) if (sq.owner === bot) for (const x of sq.aircraft) add(x.type);
  const lines = [...count.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
  for (const line of lines) {
    if (researchMissing(state, bot, line)) continue;
    if (affordsWithReserve(state, bot, nextResearch(state, bot, line)!.cost)) return line;
  }
  return null;
}

/** La costruzione che serve di più adesso (o null). */
function construction(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, balance: ResourceAmounts, mine: Province[], t: number): Order | null {
  const canPay = (cost: Partial<Record<ResourceId, number>>) => affordsWithReserve(state, bot, cost, {}, BOT_ECONOMY.reserveDays);
  /** Il prossimo livello di `building` nella provincia, se si può costruire e pagare. */
  const option = (p: Province, building: BuildingId) => {
    const o = buildOptions(state, p, bot).find((x) => x.building === building);
    return o && !o.missing && canPay(o.cost) ? o : null;
  };
  const tryBuild = (provinces: Province[], building: BuildingId): Order | null => {
    for (const p of provinces) if (option(p, building)) return { type: "build", province: p.id, building };
    return null;
  };
  const centres = provinceCentres(world);

  // a. In guerra: fortificazioni al fronte, se un'armata col genio è ferma lì.
  const enemyLand = [...centres].filter(([id]) => {
    const o = state.provinces[id]?.owner;
    return o && atWar(state, bot, o);
  });
  if (enemyLand.length > 0)
    for (const a of Object.values(state.armies).filter((x) => x.owner === bot && countRole(x, "engineer") > 0).sort((x, y) => (x.id < y.id ? -1 : 1))) {
      const at = armyPosition(a, t);
      if (!enemyLand.some(([, c]) => flatKm(c, at) <= BOT_DEFENSE.frontKm)) continue;
      const work = availableWorks(state, world, a, t).find((w) => w.work === "fortify");
      if (work && !work.missing && (!work.cost || canPay(work.cost))) return { type: "work", army: a.id, work: "fortify" };
    }

  // b. Propaganda dove il morale è basso (la più bassa prima).
  const low = mine.filter((p) => state.provinces[p.id]!.morale < BOT_ECONOMY.propagandaBelow).sort((a, b) => state.provinces[a.id]!.morale - state.provinces[b.id]!.morale);
  const propaganda = tryBuild(low, "propaganda");
  if (propaganda) return propaganda;

  const produce = (p: Province) => provinceProductionPerDay(p, state.provinces[p.id]!, effectiveBuildings(state, p.id));

  // c. Ufficio di reclutamento se la manodopera scarseggia.
  const stock = state.nations[bot]!.stock;
  if (stock.manpower < BOT_ECONOMY.manpowerInfantry * (UNIT_TYPES.infantry.cost.manpower ?? 0) || balance.manpower < 0) {
    const office = tryBuild([...mine].sort((a, b) => produce(b).manpower - produce(a).manpower), "recruitmentOffice");
    if (office) return office;
  }

  // d. Carburante sintetico se manca petrolio e avanza metallo.
  if (balance.oil < 0 && balance.metal >= BOT_ECONOMY.syntheticMetalMargin * BUILDINGS.syntheticMetalPerLevel) {
    const plant = tryBuild(
      mine.filter((p) => p.type === "urban").sort((a, b) => buildingLevel(state, a.id, "syntheticFuel") - buildingLevel(state, b.id, "syntheticFuel")),
      "syntheticFuel",
    );
    if (plant) return plant;
  }

  // e. Industria dove rende di più: per la risorsa più in rosso, o per il denaro. Un livello alla volta, e solo dove si ripaga.
  if (mine.some((p) => state.construction[p.id]?.building === "industry")) return null;
  const short = (["food", "goods", "metal", "oil"] as ResourceId[]).filter((r) => balance[r] < 0).sort((a, b) => balance[a] - balance[b])[0] ?? "money";
  return tryBuild(
    mine.filter((p) => paysBack(state, p)).sort((a, b) => produce(b)[short] - produce(a)[short] || (a.id < b.id ? -1 : 1)),
    "industry",
  );
}

/** Valore di risorse e denaro (al prezzo del mercato estero; la manodopera non si compra). */
function worth(amounts: Partial<Record<ResourceId, number>>): number {
  let n = 0;
  for (const [r, v] of Object.entries(amounts) as [ResourceId, number][]) n += (v ?? 0) * (r === "money" ? 1 : r === "manpower" ? 0 : (TRADE.prices[r] ?? 1));
  return n;
}

/** Il prossimo livello d'industria della provincia ripaga il suo costo entro `BOT_ECONOMY.industryPaybackDays`? */
export function paysBack(state: GameState, p: Province): boolean {
  const level = buildingLevel(state, p.id, "industry");
  if (level >= BUILDINGS_MAX_INDUSTRY) return false;
  const ps = state.provinces[p.id]!;
  const now = effectiveBuildings(state, p.id) ?? {};
  const gain = worth(provinceProductionPerDay(p, ps, { ...now, industry: (now.industry ?? 0) + 1 })) - worth(provinceProductionPerDay(p, ps, now));
  return gain * BOT_ECONOMY.industryPaybackDays >= worth(buildingCost("industry", level + 1));
}

/** Giro dell'economia dei bot al minuto `t`. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botEconomy(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const bots = Object.keys(s.nations)
    .filter((n) => !isHuman(s, n) && world.map.provinces.some((p) => s.provinces[p.id]?.owner === n))
    .sort();
  for (const bot of bots)
    for (const order of economyOrders(s, w, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
