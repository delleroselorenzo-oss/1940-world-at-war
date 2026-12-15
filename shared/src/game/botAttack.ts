import { maxHpOf, unitStrength } from "../data/research.js";
import { BOT_ATTACK, BOT_DEFENSE, personalityOf } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat, MapData, NationId, Province } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { affordsWithReserve, armyStrength, botSituation } from "./botDefense.js";
import { recruitMissing } from "./buildings.js";
import { atWar, isHuman } from "./diplomacy.js";
import { armyPosition, destination } from "./movement.js";
import { applyOrder, type Order } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { knowsComposition } from "./vision.js";

// Bot, strato 4: attacco (5/12/2026, docs/game-design.md §11). In guerra, ogni `BOT_ATTACK.everyMinutes`, un bot non
// neutrale:
//  1. sceglie la provincia nemica più conveniente: vicina (a una sua città o armata) e poco difesa (con la nebbia: una città
//     che non vede vale la guarnigione di partenza); le città prima, ma anche le campagne (14/12/2026: prima restavano al
//     nemico), che contano `ruralKm` in più;
//  2. conta le armate che ci stanno già marciando all'attacco e aggiunge, dalla più vicina, quelle libere (che non servono
//     alla guarnigione della loro città) finché il gruppo è `superiority` volte più forte della difesa: allora attaccano;
//  3. se non bastano, arruola per l'attacco nella sua città più vicina all'obiettivo (oltre la guarnigione, con la riserva).
// Conquistata la città, al giro dopo passa alla prossima. La pace la decide la diplomazia (bots.ts).

/** Le decisioni d'attacco di `bot` al minuto `t`, in ordine. */
export function attackOrders(state: GameState, world: { map: MapData; nav: NavData }, bot: NationId, t: number): Order[] {
  if (personalityOf(bot, state.mode) === "neutral") return [];
  const situation = botSituation(state, world, bot, t);
  const { danger, centres, idle, vision, enemies, enemyAt, cities, spare } = situation;
  if (danger !== "war" || !vision) return [];
  const orders: Order[] = [];

  // Armate: dove sono, e quelle che marciano già all'attacco (con la loro meta).
  const mine = Object.values(state.armies).filter((a) => a.owner === bot && a.units.length > 0);
  const attacking = mine.filter((a) => a.move && a.attacking).map((a) => ({ army: a, to: destination(a) }));
  const bases: LngLat[] = [...cities.map((c) => centres.get(c.id)!), ...mine.map((a) => armyPosition(a, t))];

  // 1. Province nemiche (le città prima: una campagna conta `ruralKm` in più) con la loro difesa vista (o stimata) e la distanza.
  const targets = world.map.provinces
    .filter((p) => atWar(state, bot, state.provinces[p.id]?.owner ?? bot))
    .map((p) => {
      const at = centres.get(p.id)!;
      const guards = enemies.filter((e) => flatKm(enemyAt.get(e.id)!, at) <= BOT_ATTACK.defenseKm);
      const seen = vision.provinces.has(p.id);
      const unknown = p.type === "urban" ? BOT_ATTACK.unknownCityDefense : BOT_ATTACK.unknownRuralDefense;
      const defense = guards.length > 0 ? guards.reduce((n, e) => n + armyStrength(e, knowsComposition(state, vision, e, t)), 0) : seen ? 0 : unknown;
      const km = Math.min(...bases.map((b) => flatKm(b, at))) + (p.type === "urban" ? 0 : BOT_ATTACK.ruralKm);
      return { province: p, at, defense, km };
    })
    .filter((x) => x.km <= BOT_ATTACK.maxTargetKm)
    .sort((a, b) => a.km + a.defense * BOT_ATTACK.kmPerDefense - (b.km + b.defense * BOT_ATTACK.kmPerDefense) || (a.province.id < b.province.id ? -1 : 1));
  const target = targets[0];
  if (!target) return [];

  // 2. Gruppo d'attacco: chi ci marcia già, poi le armate libere dalla più vicina.
  const need = Math.max(target.defense, 1) * BOT_ATTACK.superiority;
  let strength = attacking.filter((x) => x.to && flatKm(x.to, target.at) <= BOT_ATTACK.committedKm).reduce((n, x) => n + armyStrength(x.army), 0);
  const used = new Set<string>();
  const team: Army[] = [];
  const free = idle
    .filter((a) => spare(a, used))
    .sort((a, b) => flatKm(armyPosition(a, t), target.at) - flatKm(armyPosition(b, t), target.at) || (a.id < b.id ? -1 : 1));
  for (const a of free) {
    if (strength >= need) break;
    if (!spare(a, used)) continue;
    team.push(a);
    used.add(a.id);
    strength += armyStrength(a);
  }
  if (strength >= need) {
    for (const a of team) orders.push({ type: "move", army: a.id, target: target.at, attack: true });
    return orders;
  }

  // Le guarnigioni con forza d'avanzo staccano la parte in più ("Dividi"): al giro dopo sarà un'armata libera.
  const { garrisonAt, need: garrisonNeed, cityOf } = situation;
  for (const a of idle) {
    const city = cityOf(a);
    if (!city || a.units.length < 2) continue;
    const at = centres.get(city.id)!;
    let surplus = garrisonAt(at) - garrisonNeed(city.id, at);
    const split: string[] = [];
    for (const u of [...a.units].sort((x, y) => (x.id < y.id ? -1 : 1))) {
      const value = UNIT_TYPES[u.type].defense.soft * unitStrength(u) * (u.hp / maxHpOf(u));
      if (value > surplus || split.length >= a.units.length - 1) continue;
      split.push(u.id);
      surplus -= value;
    }
    if (split.length > 0) orders.push({ type: "splitArmy", army: a.id, units: split });
  }

  // 3. Non basta: si arruola per l'attacco nella propria città più vicina all'obiettivo che può arruolare.
  const homes: Province[] = [...cities].sort((a, b) => flatKm(centres.get(a.id)!, target.at) - flatKm(centres.get(b.id)!, target.at));
  for (const home of homes) {
    const infantryThere = idle.filter((a) => flatKm(armyPosition(a, t), centres.get(home.id)!) <= BOT_DEFENSE.garrisonKm).reduce((n, a) => n + a.units.filter((u) => u.type === "infantry").length, 0);
    const choices: UnitTypeId[] = infantryThere >= BOT_DEFENSE.artilleryEvery ? ["artillery", "infantry"] : ["infantry"];
    const type = choices.find((x) => !recruitMissing(state, home.id, x) && affordsWithReserve(state, bot, UNIT_TYPES[x].cost, UNIT_TYPES[x].upkeepPerDay));
    if (type) {
      orders.push({ type: "recruit", province: home.id, unitType: type });
      break;
    }
  }
  return orders;
}

/** Giro d'attacco dei bot al minuto `t`. Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa. */
export function botAttack(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const bots = Object.keys(s.nations)
    .filter((n) => !isHuman(s, n) && world.map.provinces.some((p) => s.provinces[p.id]?.owner === n))
    .sort();
  for (const bot of bots)
    for (const order of attackOrders(s, w, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
