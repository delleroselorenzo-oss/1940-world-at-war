import { travelKmh } from "../data/movement.js";
import { CONVOY } from "../data/naval.js";
import { OPINION } from "../data/diplomacy.js";
import { RESOURCE_IDS } from "../data/economy.js";
import type { LngLat, MapData, NationId, ProvinceId, ResourceId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { findSeaRoute, harborOf, seaZoneAt } from "../nav/sea.js";
import type { NavData, SeaGate, Strait } from "../nav/types.js";
import { squadronPosition, squadronRangeKm } from "./air.js";
import { blockadedPorts, seaPorts } from "./blockade.js";
import { atWar, changeOpinion, logEvent } from "./diplomacy.js";
import { closedStraits, fleetPosition, newFleet } from "./navy.js";
import type { Convoy, Fleet, GameState, ResourceAmounts, StraitPolicy, Voyage } from "./state.js";
import { cargoKept, straitCharges, straitsOnRoute } from "./straits.js";
import { convoysActive, importCapacityPerDay, importFlows, seaFraction } from "./trade.js";

// Convogli mercantili (docs/game-design.md, §8 "Marina", passo 6; rifatti il 1/12/2026). Le importazioni dal mercato estero
// che non arrivano via terra viaggiano per mare: ogni giorno a mezzanotte parte un convoglio per ogni nazione con il carico
// del giorno, e quando si alza un contratto ne parte subito uno con la parte che manca fino a mezzanotte.
//  - Entra da una porta sull'oceano (`nav.sea.gates`: Atlantico, Suez, Persia) e va a un porto non bloccato della nazione.
//    Tra le rotte possibili sceglie quella che costa meno in tutto: nolo (cresce con i km), pedaggi e sequestri negli
//    stretti (`straits.ts`) e rischio (navi e aerei di chi è in guerra con la nazione vicino alla rotta).
//  - Arriva sempre entro `CONVOY.maxMinutes`: sulle rotte lunghe va più veloce.
//  - Senza sparare: lo attaccano le navi nemiche (sottomarini compresi), l'artiglieria della costa e gli aerei. Quello che
//    arriva è in proporzione ai punti vita rimasti. Negli stretti paga il pedaggio o viene sequestrato da chi li controlla.
//  - Se il porto non è più della nazione all'arrivo, prosegue verso un altro porto; se non ce n'è, il carico va perso.

/** Punti vita di un convoglio con questo carico. */
export function convoyHp(cargo: Partial<ResourceAmounts>): number {
  const total = Object.values(cargo).reduce((sum, v) => sum + (v ?? 0), 0);
  return Math.max(CONVOY.minHp, (total / 1000) * CONVOY.hpPer1000);
}

/** Carico che arriverebbe adesso (in proporzione ai punti vita rimasti). */
export function convoyCargoLeft(convoy: Convoy): Partial<ResourceAmounts> {
  const k = convoy.maxHp > 0 ? Math.max(0, convoy.hp) / convoy.maxHp : 0;
  const out: Partial<ResourceAmounts> = {};
  for (const [r, v] of Object.entries(convoy.cargo)) out[r as ResourceId] = (v ?? 0) * k;
  return out;
}

/** Km per minuto del convoglio su una rotta di `km`: almeno la sua velocità, di più se no non arriva in tempo. */
function convoyKmPerMinute(km: number): number {
  return Math.max(travelKmh(CONVOY.kmh) / 60, km / CONVOY.maxMinutes);
}

function voyageAt(points: LngLat[], t: number, kmPerMinute: number): Voyage {
  const times = [t];
  for (let i = 1; i < points.length; i++) times.push(times[i - 1]! + flatKm(points[i - 1]!, points[i]!) / kmPerMinute);
  return { points, times };
}

/** Uno stretto sulla rotta del convoglio, con le regole di chi lo controlla adesso. */
export interface RouteStrait {
  strait: Strait;
  at: LngLat;
  km: number;
  charges: { by: NationId; policy: StraitPolicy }[];
}

/** Rotta scelta per un convoglio, con i suoi costi (parti del valore del carico). */
export interface ConvoyPlan {
  gate: SeaGate | null;
  to: ProvinceId;
  points: LngLat[];
  km: number;
  /** Minuti di viaggio. */
  minutes: number;
  straits: RouteStrait[];
  /** Nolo, parte del valore del carico pagata in più alla partenza. */
  freight: number;
  /** Parte del carico che resta dopo pedaggi e sequestri (con le regole di adesso). */
  kept: number;
  /** Rischio: parte del carico che si rischia di perdere (navi e aerei nemici vicino alla rotta). */
  risk: number;
}

/** Ogni quanti km si guarda la rotta per il rischio. */
const RISK_STEP_KM = 25;

/** Rischio della rotta per `nation`: navi e squadriglie di chi è in guerra con lei che la raggiungono. */
function routeRisk(map: MapData, s: GameState, nation: NationId, points: readonly LngLat[], t: number): number {
  const samples: LngLat[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.max(1, Math.ceil(flatKm(a, b) / RISK_STEP_KM));
    for (let k = 1; k <= n; k++) samples.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const reaches = (at: LngLat, km: number) => samples.some((p) => flatKm(p, at) <= km);
  let risk = 0;
  for (const f of Object.values(s.fleets))
    if (f.ships.length > 0 && !f.convoy && !f.transport && atWar(s, nation, f.owner) && reaches(fleetPosition(f, t), CONVOY.riskKm))
      risk += f.ships.length * CONVOY.riskPerShip;
  for (const sq of Object.values(s.squadrons))
    if (sq.aircraft.length > 0 && atWar(s, nation, sq.owner) && reaches(squadronPosition(s, sq, map, t), squadronRangeKm(sq) / 2))
      risk += CONVOY.riskPerSquadron;
  return Math.min(1, risk);
}

/** Costo in tutto della rotta, come parte del valore del carico. */
export function planCost(p: Pick<ConvoyPlan, "freight" | "kept" | "risk">): number {
  return p.freight + (1 - p.kept) + p.risk * p.kept;
}

/** Porti provati per ogni porta (i più vicini in linea d'aria). */
const PORTS_PER_GATE = 2;

/**
 * Rotta del convoglio di `nation`: da una porta sull'oceano (o dal punto `from`) a un porto della nazione non bloccato.
 * Si provano i porti più vicini a ogni porta e si sceglie la rotta che costa meno in tutto (`planCost`). Null se nessun
 * porto si raggiunge.
 */
export function convoyPlan(map: MapData, s: GameState, nav: NavData, nation: NationId, from: LngLat | null, t: number): ConvoyPlan | null {
  const gates: (SeaGate | null)[] = from ? [null] : (nav.sea?.gates ?? []);
  const closed = blockadedPorts(map, s, nav, nation);
  const straits = closedStraits(s, nav, nation);
  const ports: { to: ProvinceId; harbor: LngLat }[] = [];
  for (const { province } of seaPorts(map, s, nation)) {
    if (closed.has(province)) continue;
    const harbor = harborOf(nav, province);
    if (harbor) ports.push({ to: province, harbor });
  }
  let best: ConvoyPlan | null = null;
  for (const gate of gates) {
    const start = from ?? gate!.at;
    const near = [...ports].sort((a, b) => flatKm(start, a.harbor) - flatKm(start, b.harbor) || (a.to < b.to ? -1 : 1));
    let found = 0;
    for (const port of near.slice(0, 6)) {
      if (found >= PORTS_PER_GATE) break;
      const route = findSeaRoute(nav, start, port.harbor, { closedStraits: straits });
      if (!route) continue;
      found++;
      const points = route.points;
      let km = 0;
      for (let i = 1; i < points.length; i++) km += flatKm(points[i - 1]!, points[i]!);
      const passages: RouteStrait[] = straitsOnRoute(nav, points).map((x) => ({ ...x, charges: straitCharges(s, x.strait, nation, t) }));
      const plan: ConvoyPlan = {
        gate,
        to: port.to,
        points,
        km,
        minutes: km / convoyKmPerMinute(km),
        straits: passages,
        freight: from ? 0 : (CONVOY.freightPer1000Km * km) / 1000,
        kept: cargoKept(passages.flatMap((x) => x.charges)),
        risk: routeRisk(map, s, nation, points, t),
      };
      if (!best || planCost(plan) < planCost(best) - 1e-9) best = plan;
    }
  }
  return best;
}

/** Importazioni via mare della nazione al giorno, per risorsa: quantità e costo. */
export function seaImportsPerDay(map: MapData, s: GameState, nation: NationId, nav: NavData): { cargo: Partial<ResourceAmounts>; cost: number } {
  const cargo: Partial<ResourceAmounts> = {};
  let cost = 0;
  if (!convoysActive(nav)) return { cargo, cost };
  const capacity = importCapacityPerDay(map, s, nation, nav);
  const flows = importFlows(map, s, nation, capacity);
  const part = seaFraction(flows, capacity);
  if (part <= 0) return { cargo, cost };
  for (const f of flows) {
    cargo[f.resource] = (cargo[f.resource] ?? 0) + f.perDay * part;
    cost += f.cost * part;
  }
  return { cargo, cost };
}

/**
 * Fa partire un convoglio di `nation` al minuto `t` con il carico `cargo` che vale `cost`: paga carico e nolo (fin dove basta
 * il denaro) e lo mette in viaggio. Modifica `s`. True se è partito.
 */
export function sendConvoy(s: GameState, world: { map: MapData; nav?: NavData }, nation: NationId, cargo: Partial<ResourceAmounts>, cost: number, t: number): boolean {
  const { map, nav } = world;
  const n = s.nations[nation];
  if (!nav || !n || cost <= 0) return false;
  const plan = convoyPlan(map, s, nav, nation, null, t);
  if (!plan) return false;
  const total = cost * (1 + plan.freight);
  const share = Math.min(1, n.stock.money / total);
  if (share <= 0) return false;
  const loaded: Partial<ResourceAmounts> = {};
  for (const [r, v] of Object.entries(cargo)) loaded[r as ResourceId] = (v ?? 0) * share;
  n.stock.money = Math.max(0, n.stock.money - total * share);
  const hp = convoyHp(loaded);
  const fleet = newFleet(s, nation, plan.points[0]!, null);
  const speed = convoyKmPerMinute(plan.km);
  fleet.convoy = { cargo: loaded, hp, maxHp: hp, to: plan.to, gate: plan.gate!.id, straits: plan.straits.map((x) => ({ strait: x.strait.id, time: t + x.km / speed })) };
  fleet.voyage = voyageAt(plan.points, t, speed);
  return true;
}

/** Partenza dei convogli del giorno (al minuto `t`): il carico via mare di un giorno. Modifica `s`. */
export function dispatchConvoys(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  const { map, nav } = world;
  if (!nav || !convoysActive(nav)) return false;
  let changed = false;
  for (const [nation, n] of Object.entries(s.nations).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!n.imports) continue;
    const { cargo, cost } = seaImportsPerDay(map, s, nation, nav);
    changed = sendConvoy(s, world, nation, cargo, cost, t) || changed;
  }
  return changed;
}

/**
 * Contratto cambiato al minuto `t` (`before` = importazioni via mare al giorno di prima): se ora ne arrivano di più, parte
 * subito un convoglio con la differenza per la parte di giorno che manca a mezzanotte. Modifica `s`.
 */
export function sendTopUpConvoy(
  s: GameState,
  world: { map: MapData; nav?: NavData },
  nation: NationId,
  before: { cargo: Partial<ResourceAmounts>; cost: number },
  t: number,
): boolean {
  const { map, nav } = world;
  if (!nav || !convoysActive(nav)) return false;
  const after = seaImportsPerDay(map, s, nation, nav);
  const left = (CONVOY.departEveryMinutes - (t % CONVOY.departEveryMinutes)) / CONVOY.departEveryMinutes;
  const unitCost = (cargo: Partial<ResourceAmounts>, cost: number) => {
    const total = Object.values(cargo).reduce((sum, v) => sum + (v ?? 0), 0);
    return total > 0 ? cost / total : 0;
  };
  const price = unitCost(after.cargo, after.cost);
  const cargo: Partial<ResourceAmounts> = {};
  let amount = 0;
  for (const r of RESOURCE_IDS) {
    const d = ((after.cargo[r] ?? 0) - (before.cargo[r] ?? 0)) * left;
    if (d > 1e-6) {
      cargo[r] = d;
      amount += d;
    }
  }
  return amount > 0 && sendConvoy(s, world, nation, cargo, amount * price, t);
}

/** Prossimo passaggio di un convoglio in uno stretto (Infinity se nessuno). */
export function nextConvoyEvent(s: GameState): number {
  let next = Infinity;
  for (const f of Object.values(s.fleets))
    for (const x of f.convoy?.straits ?? []) if (x.time > s.time) next = Math.min(next, x.time);
  return next;
}

/** Passaggio del convoglio nello stretto al minuto `t`: pedaggi e sequestri di chi lo controlla. True se il convoglio non c'è più. */
function passStrait(s: GameState, nav: NavData, fleet: Fleet, straitId: string, t: number): boolean {
  const convoy = fleet.convoy!;
  const strait = nav.sea?.straits.find((x) => x.id === straitId);
  if (!strait) return false;
  for (const { by, policy } of straitCharges(s, strait, fleet.owner, t)) {
    const left = convoyCargoLeft(convoy);
    const stock = s.nations[by]?.stock;
    if (policy.mode === "seize") {
      if (stock) for (const [r, v] of Object.entries(left)) stock[r as ResourceId] += v ?? 0;
      logEvent(s, { time: t, type: "convoySeized", owner: fleet.owner, by, strait: strait.id, cargo: left });
      changeOpinion(s, fleet.owner, by, OPINION.seized);
      delete s.fleets[fleet.id];
      return true;
    }
    const taken: Partial<ResourceAmounts> = {};
    for (const [r, v] of Object.entries(left)) {
      taken[r as ResourceId] = (v ?? 0) * policy.rate;
      if (stock) stock[r as ResourceId] += (v ?? 0) * policy.rate;
    }
    for (const [r, v] of Object.entries(convoy.cargo)) convoy.cargo[r as ResourceId] = (v ?? 0) * (1 - policy.rate);
    logEvent(s, { time: t, type: "convoyToll", owner: fleet.owner, by, strait: strait.id, rate: policy.rate, cargo: taken });
    changeOpinion(s, fleet.owner, by, OPINION.tollBase + OPINION.tollPerRate * policy.rate);
  }
  return false;
}

/** Convoglio perso: notizia e via dalla mappa. */
export function sinkConvoy(s: GameState, nav: NavData | undefined, fleet: Fleet, by: NationId | null, t: number) {
  const at = fleetPosition(fleet, t);
  logEvent(s, { time: t, type: "convoySunk", owner: fleet.owner, by, at, zone: nav ? (seaZoneAt(nav, at)?.name ?? null) : null, cargo: fleet.convoy!.cargo });
  delete s.fleets[fleet.id];
}

/** Arrivi dei convogli al minuto `t`: consegna del carico (o nuova rotta se il porto è perso). Modifica `s`. */
export function convoyOps(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  const { map, nav } = world;
  let changed = false;
  for (const fleet of Object.values(s.fleets)) {
    if (!fleet.convoy) continue;
    // Stretti passati fino a ora, in ordine.
    let gone = false;
    while (nav && !gone && fleet.convoy.straits?.length && fleet.convoy.straits[0]!.time <= t) {
      const [next, ...rest] = fleet.convoy.straits;
      fleet.convoy.straits = rest;
      gone = passStrait(s, nav, fleet, next!.strait, next!.time);
      changed = true;
    }
    if (gone) continue;
    const convoy = fleet.convoy;
    const v = fleet.voyage;
    if (!v || v.times[v.times.length - 1]! > t) continue;
    const at = v.points[v.points.length - 1]!;
    fleet.position = at;
    fleet.voyage = null;
    if (s.provinces[convoy.to]?.owner === fleet.owner) {
      const stock = s.nations[fleet.owner]?.stock;
      if (stock) for (const [r, amount] of Object.entries(convoyCargoLeft(convoy))) stock[r as ResourceId] += amount ?? 0;
      delete s.fleets[fleet.id];
      changed = true;
      continue;
    }
    const plan = nav ? convoyPlan(map, s, nav, fleet.owner, at, t) : null;
    if (plan) {
      const speed = convoyKmPerMinute(plan.km);
      fleet.convoy = { ...convoy, to: plan.to, straits: plan.straits.map((x) => ({ strait: x.strait.id, time: t + x.km / speed })) };
      fleet.voyage = voyageAt(plan.points, t, speed);
    } else sinkConvoy(s, nav, fleet, null, t);
    changed = true;
  }
  return changed;
}

/** Carico in mare della nazione (convogli in viaggio), per l'interfaccia. */
export function cargoAtSea(s: GameState, nation: NationId): { convoys: number; cargo: ResourceAmounts } {
  const cargo = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as ResourceAmounts;
  let convoys = 0;
  for (const f of Object.values(s.fleets)) {
    if (f.owner !== nation || !f.convoy) continue;
    convoys++;
    for (const [r, v] of Object.entries(convoyCargoLeft(f.convoy))) cargo[r as ResourceId] += v ?? 0;
  }
  return { convoys, cargo };
}
