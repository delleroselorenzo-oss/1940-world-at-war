import { levelStrength, maxHpOf } from "../data/research.js";
import { BOT_DEFENSE } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat, MapData, NationId, ProvinceId, ResourceId } from "../map/types.js";
import { flatKm, provinceIdAt } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { provinceCentres } from "./bombard.js";
import { powerRatio, rulesOf } from "./botMind.js";
import { recruitMissing, repairOption } from "./buildings.js";
import { atWar, isHuman, opinionOf } from "./diplomacy.js";
import { nationUpkeepPerDay } from "./economy.js";
import { mapIndex } from "./mapIndex.js";
import { garrisonStrengthOf } from "./morale.js";
import { armyPosition } from "./movement.js";
import { applyOrder, type Order } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { knowsComposition, visionOf } from "./vision.js";

// Bot, strato 2: difesa (5/12/2026, docs/game-design.md §11). Ogni `BOT_DEFENSE.everyMinutes` ogni bot:
//  1. valuta il pericolo: pace, tensione (un vicino più forte gli è ostile), guerra;
//  2. tiene una guarnigione in ogni città, più grande col pericolo, al fronte e nella capitale; dove manca arruola fanteria
//     (in guerra al fronte anche artiglieria), solo se dopo aver pagato gli resta la riserva per il mantenimento;
//  3. risponde alle armate nemiche che VEDE nel suo territorio (rispetta la nebbia di guerra): le armate libere vicine
//     contrattaccano se insieme sono abbastanza più forti, altrimenti la più vicina rinforza la città minacciata;
//  4. ripara un edificio danneggiato, se ha la riserva.
// Non insegue fuori dai confini e non dichiara guerra (strato 4). Tutto con gli stessi ordini dei giocatori.

type Danger = "peace" | "tension" | "war";

/** Forza di un'armata vista dal bot: attacco + difesa contro i non corazzati per la vita (stimata se non la conosce). */
export function armyStrength(army: Army, known = true): number {
  if (!known) return army.units.length * BOT_DEFENSE.unknownUnitPower;
  return army.units.reduce((n, u) => n + (UNIT_TYPES[u.type].attack.soft + UNIT_TYPES[u.type].defense.soft) * levelStrength(u.level) * (u.hp / maxHpOf(u)), 0);
}

/** Pericolo del bot: in guerra, in tensione con un vicino più forte che gli è ostile, o in pace. */
export function dangerOf(state: GameState, map: MapData, bot: NationId): Danger {
  const others = Object.keys(state.nations).filter((n) => n !== bot);
  if (others.some((n) => atWar(state, bot, n))) return "war";
  const rules = rulesOf(state, bot);
  const near = new Set<NationId>();
  for (const p of map.provinces) {
    if (state.provinces[p.id]?.owner !== bot) continue;
    for (const n of p.neighbors) {
      const o = state.provinces[n.id]?.owner;
      if (o && o !== bot) near.add(o);
    }
  }
  // Conta l'opinione, non l'atteggiamento: la paura rende accomodanti, ma il pericolo resta.
  return [...near].some((o) => opinionOf(state, bot, o) <= rules.embargo && powerRatio(state, bot, o) < 1) ? "tension" : "peace";
}

/** Dopo aver pagato `cost`, ogni scorta basta ancora per `days` di mantenimento (con l'unità nuova)? */
export function affordsWithReserve(
  state: GameState,
  bot: NationId,
  cost: Partial<Record<ResourceId, number>>,
  extraUpkeep: Partial<Record<ResourceId, number>> = {},
  days: number = BOT_DEFENSE.reserveDays,
): boolean {
  const stock = state.nations[bot]!.stock;
  const upkeep = nationUpkeepPerDay(state, bot);
  for (const r of Object.keys(stock) as ResourceId[]) {
    const need = (cost[r] ?? 0) + days * ((upkeep[r] ?? 0) + (extraUpkeep[r] ?? 0));
    if (stock[r] < need) return false;
  }
  return true;
}

/**
 * Quadro della situazione di `bot` al minuto `t`, comune a difesa e attacco: pericolo, nemici visti (con la nebbia),
 * città con la guarnigione che serve e quella che c'è.
 */
export function botSituation(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number) {
  const { map } = world;
  const danger = dangerOf(state, map, bot);
  const index = mapIndex(map).provinces;
  const centres = provinceCentres(world);
  const capital = map.nations.find((n) => n.id === bot)?.capitalProvince ?? null;
  const mine = Object.values(state.armies).filter((a) => a.owner === bot && a.units.length > 0);
  const idle = mine.filter((a) => !a.move && !a.task && !a.halted);

  // Nemici visti (solo in guerra serve la vista).
  const vision = danger === "war" ? visionOf(state, world, bot, t) : null;
  const enemies = vision
    ? Object.values(state.armies).filter((a) => a.units.length > 0 && vision.armies.has(a.id) && atWar(state, bot, a.owner))
    : [];
  const enemyAt = new Map(enemies.map((e) => [e.id, armyPosition(e, t)]));
  const enemyLand = danger === "war" ? [...centres].filter(([id]) => { const o = state.provinces[id]?.owner; return o && atWar(state, bot, o); }).map(([, at]) => at) : [];

  // Città e guarnigioni.
  const cities = map.provinces.filter((p) => p.type === "urban" && state.provinces[p.id]?.owner === bot);
  const garrisonAt = (at: LngLat, except?: Set<string>) =>
    idle.filter((a) => !except?.has(a.id) && flatKm(armyPosition(a, t), at) <= BOT_DEFENSE.garrisonKm).reduce((n, a) => n + garrisonStrengthOf(a), 0);
  const front = (at: LngLat) =>
    [...enemyAt.values()].some((e) => flatKm(e, at) <= BOT_DEFENSE.frontKm) || enemyLand.some((e) => flatKm(e, at) <= BOT_DEFENSE.frontKm);
  const need = (id: ProvinceId, at: LngLat) =>
    (danger === "peace" ? BOT_DEFENSE.garrisonPeace : danger === "tension" ? BOT_DEFENSE.garrisonTension : front(at) ? BOT_DEFENSE.garrisonFront : BOT_DEFENSE.garrisonWar) +
    (id === capital ? BOT_DEFENSE.capitalExtra : 0);
  const cityOf = (a: Army) => cities.find((c) => flatKm(armyPosition(a, t), centres.get(c.id)!) <= BOT_DEFENSE.garrisonKm);
  /** Un'armata ferma non serve alla guarnigione della sua città (o non è in una città). */
  const spare = (a: Army, used: Set<string>) => {
    const city = cityOf(a);
    if (!city) return true;
    const at = centres.get(city.id)!;
    return garrisonAt(at, new Set([...used, a.id])) >= need(city.id, at);
  };
  return { danger, index, centres, capital, idle, vision, enemies, enemyAt, enemyLand, cities, garrisonAt, front, need, cityOf, spare };
}

/** Le decisioni di difesa di `bot` al minuto `t`, in ordine. */
export function defenseOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number): Order[] {
  const { nav } = world;
  const orders: Order[] = [];
  const { danger, index, centres, idle, vision, enemies, enemyAt, cities, garrisonAt, front, need, cityOf } = botSituation(state, world, bot, t);

  // Risposta alle invasioni: armate libere che non servono alla guarnigione della loro città.
  const used = new Set<string>();
  /**
   * Un'armata può rispondere all'invasore in `threat`: se non è di guarnigione, se la sua città ha guarnigione d'avanzo, o
   * se l'invasore minaccia proprio la sua città (difenderla attaccandolo è il compito della guarnigione).
   */
  const free = (a: Army, threat: LngLat) => {
    if (used.has(a.id)) return false;
    const city = cityOf(a);
    if (!city) return true;
    const at = centres.get(city.id)!;
    if (flatKm(at, threat) <= BOT_DEFENSE.frontKm) return true;
    return garrisonAt(at, new Set([...used, a.id])) >= need(city.id, at);
  };
  // Invasori: nemici visti nelle province del bot, in quelle che erano sue (da riprendere) o vicino alle sue città.
  const invaders = enemies
    .filter((e) => {
      const at = enemyAt.get(e.id)!;
      const id = provinceIdAt(nav, at);
      return (id && (state.provinces[id]?.owner === bot || index.get(id)?.nation === bot)) || cities.some((c) => flatKm(centres.get(c.id)!, at) <= BOT_DEFENSE.frontKm);
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const e of invaders) {
    const at = enemyAt.get(e.id)!;
    const strength = armyStrength(e, knowsComposition(state, vision!, e, t));
    const near = idle
      .filter((a) => free(a, at) && flatKm(armyPosition(a, t), at) <= BOT_DEFENSE.responseKm)
      .sort((a, b) => flatKm(armyPosition(a, t), at) - flatKm(armyPosition(b, t), at));
    const team: Army[] = [];
    let sum = 0;
    for (const a of near) {
      if (sum >= strength * BOT_DEFENSE.counterRatio) break;
      team.push(a);
      sum += armyStrength(a);
    }
    if (team.length > 0 && sum >= strength * BOT_DEFENSE.counterRatio) {
      for (const a of team) {
        orders.push({ type: "move", army: a.id, target: at, attack: true });
        used.add(a.id);
      }
      continue;
    }
    // Troppo forte: la più vicina rinforza la città minacciata (la città del bot più vicina all'invasore).
    const city = [...cities].sort((a, b) => flatKm(centres.get(a.id)!, at) - flatKm(centres.get(b.id)!, at))[0];
    const helper = near.find((a) => cityOf(a)?.id !== city?.id);
    if (city && helper) {
      orders.push({ type: "move", army: helper.id, target: centres.get(city.id)! });
      used.add(helper.id);
    }
  }

  // Arruolare dove la guarnigione manca, dalle città più scoperte.
  const deficits = cities
    .map((c) => {
      const at = centres.get(c.id)!;
      const queued = (state.production[c.id] ?? []).reduce((n, item) => n + (UNIT_TYPES[item.unitType as UnitTypeId]?.defense.soft ?? 0), 0);
      return { id: c.id, at, gap: need(c.id, at) - garrisonAt(at) - queued, infantry: garrisonAt(at) / UNIT_TYPES.infantry.defense.soft };
    })
    .filter((c) => c.gap > 0)
    .sort((a, b) => b.gap - a.gap || (a.id < b.id ? -1 : 1));
  let budget = state;
  for (const c of deficits) {
    const wantArtillery = danger === "war" && front(c.at) && c.infantry >= BOT_DEFENSE.artilleryEvery;
    const choices: UnitTypeId[] = wantArtillery ? ["artillery", "infantry"] : ["infantry"];
    for (const type of choices) {
      const spec = UNIT_TYPES[type];
      if (recruitMissing(budget, c.id, type) || !affordsWithReserve(budget, bot, spec.cost, spec.upkeepPerDay)) continue;
      orders.push({ type: "recruit", province: c.id, unitType: type });
      // Le risorse spese contano per le città dopo.
      const stock = { ...budget.nations[bot]!.stock };
      for (const [r, v] of Object.entries(spec.cost)) stock[r as ResourceId] -= v ?? 0;
      budget = { ...budget, nations: { ...budget.nations, [bot]: { ...budget.nations[bot]!, stock } } };
      break;
    }
  }

  // Riparare un edificio danneggiato (il primo, fuori dal fronte), se avanza la riserva.
  for (const [id, cond] of Object.entries(state.buildingCondition ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (state.provinces[id]?.owner !== bot || state.construction[id] || front(centres.get(id) ?? index.get(id)!.center)) continue;
    const building = Object.keys(cond).sort()[0] as keyof typeof cond | undefined;
    const option = building ? repairOption(state, id, building) : null;
    if (option && affordsWithReserve(budget, bot, option.cost)) {
      orders.push({ type: "repairBuilding", province: id, building: building! });
      break;
    }
  }
  return orders;
}

/** Giro di difesa dei bot al minuto `t`. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botDefense(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const bots = Object.keys(s.nations)
    .filter((n) => !isHuman(s, n) && world.map.provinces.some((p) => s.provinces[p.id]?.owner === n))
    .sort();
  for (const bot of bots)
    for (const order of defenseOrders(s, w, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
