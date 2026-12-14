import { levelStrength, maxHpOf } from "../data/research.js";
import { MORALE } from "../data/morale.js";
import { OPINION } from "../data/diplomacy.js";
import { UNIT_TYPES } from "../data/units.js";
import type { MapData, NationId, ProvinceId } from "../map/types.js";
import { flatKm, provinceIdAt } from "../nav/grid.js";
import type { NavData } from "../nav/types.js";
import { effectiveLevel } from "./buildings.js";
import { atWar, changeOpinion, hasAgreement } from "./diplomacy.js";
import { MinHeap } from "../nav/heap.js";
import { mapIndex } from "./mapIndex.js";
import { armyPosition } from "./movement.js";
import type { Army, GameState } from "./state.js";

// Morale delle province (30/11/2026, docs/game-design.md §4). Ogni provincia tende a un obiettivo fatto di una base
// (più bassa per le conquistate) e di influenze: capitale, vicini, armate nemiche, cibo, guarnigione. A ogni cambio
// giorno il morale si sposta di una parte della distanza. Nelle conquistate sotto il 30% nasce la milizia: se è più forte
// della guarnigione la provincia si ribella. La caduta della capitale cambia il morale subito, una volta sola.

export type MoraleFactorId =
  | "base"
  | "capital"
  | "distance"
  | "neighbors"
  | "enemyArmy"
  | "food"
  | "garrison"
  | "peace"
  | "propaganda"
  | "propagandaRelief";

export interface MoraleFactor {
  id: MoraleFactorId;
  /** Punti (positivi o negativi) che l'influenza aggiunge all'obiettivo. */
  value: number;
}

export interface MoraleTarget {
  /** Obiettivo da 0 a 100. */
  target: number;
  /** Le voci che lo compongono (solo quelle diverse da zero, la base sempre). */
  factors: MoraleFactor[];
  /** Forza delle armate del padrone ferme nella provincia. */
  garrison: number;
}

/** Dati comuni a tutte le province in un dato momento: armate ferme e nemiche per provincia. */
export interface MoraleContext {
  state: GameState;
  map: MapData;
  /** Forza della guarnigione per provincia (armate ferme del padrone). */
  garrison: Map<ProvinceId, number>;
  /** Nazioni con armate dentro ogni provincia. */
  present: Map<ProvinceId, Set<NationId>>;
  nav: NavData | undefined;
  /** Ore di viaggio dalla capitale per nazione (calcolate alla prima richiesta). */
  hours: Map<NationId, Map<ProvinceId, number>>;
}

/** Forza di un'armata come guarnigione: difesa contro i non corazzati di ogni unità, in proporzione alla vita. */
export function garrisonStrengthOf(army: Army): number {
  let strength = 0;
  for (const u of army.units) {
    const type = UNIT_TYPES[u.type];
    strength += type.defense.soft * levelStrength(u.level) * (u.hp / maxHpOf(u));
  }
  return strength;
}

export function moraleContext(state: GameState, map: MapData, nav: NavData | undefined, t: number): MoraleContext {
  const garrison = new Map<ProvinceId, number>();
  const present = new Map<ProvinceId, Set<NationId>>();
  if (nav)
    for (const a of Object.values(state.armies)) {
      if (a.units.length === 0) continue;
      const id = provinceIdAt(nav, armyPosition(a, t));
      if (!id) continue;
      let set = present.get(id);
      if (!set) present.set(id, (set = new Set()));
      set.add(a.owner);
      if (!a.move && state.provinces[id]?.owner === a.owner) garrison.set(id, (garrison.get(id) ?? 0) + garrisonStrengthOf(a));
    }
  return { state, map, garrison, present, nav, hours: new Map() };
}

/**
 * Ore di viaggio dalla capitale `capitalId` di `owner` a ogni provincia raggiungibile passando solo per province sue, sulla
 * rete delle strade (`nav.links`): in treno dove c'è la ferrovia, altrimenti su strada (`MORALE.capitalRailKmh`,
 * `capitalRoadKmh`). Senza rete (mappe di prova) nessuna provincia: si usa la linea d'aria.
 */
function hoursFromCapital(state: GameState, nav: NavData | undefined, owner: NationId, capitalId: ProvinceId): Map<ProvinceId, number> {
  const out = new Map<ProvinceId, number>();
  if (!nav?.links?.length) return out;
  const adj = new Map<ProvinceId, { to: ProvinceId; h: number }[]>();
  const mine = (id: ProvinceId) => state.provinces[id]?.owner === owner;
  for (const l of nav.links) {
    if (l.harbor || !mine(l.a) || !mine(l.b)) continue;
    const h = l.km / (l.rail && !l.ferry ? MORALE.capitalRailKmh : MORALE.capitalRoadKmh);
    for (const [x, y] of [[l.a, l.b], [l.b, l.a]] as const) {
      let list = adj.get(x);
      if (!list) adj.set(x, (list = []));
      list.push({ to: y, h });
    }
  }
  const ids = [...adj.keys()];
  if (!adj.has(capitalId)) ids.push(capitalId);
  const index = new Map(ids.map((id, i) => [id, i]));
  const done = new Set<number>();
  const heap = new MinHeap();
  out.set(capitalId, 0);
  heap.push(index.get(capitalId)!, 0);
  while (heap.size > 0) {
    const i = heap.pop();
    if (done.has(i)) continue;
    done.add(i);
    const id = ids[i]!;
    const h = out.get(id)!;
    for (const e of adj.get(id) ?? []) {
      const nh = h + e.h;
      if (nh < (out.get(e.to) ?? Infinity)) {
        out.set(e.to, nh);
        heap.push(index.get(e.to)!, nh);
      }
    }
  }
  return out;
}

/** Ore di viaggio dalla capitale alla provincia (vedi `MORALE.capitalRailKmh`). */
export function capitalHours(ctx: MoraleContext, owner: NationId, capitalId: ProvinceId, id: ProvinceId): number {
  let table = ctx.hours.get(owner);
  if (!table) ctx.hours.set(owner, (table = hoursFromCapital(ctx.state, ctx.nav, owner, capitalId)));
  const h = table.get(id);
  if (h !== undefined) return h;
  const index = mapIndex(ctx.map).provinces;
  const km = flatKm(index.get(capitalId)!.center, index.get(id)!.center);
  // Senza rete si va in treno in linea d'aria; con la rete, una provincia tagliata fuori conta come se fosse senza strade.
  return km / (ctx.nav?.links?.length ? MORALE.capitalRoadKmh : MORALE.capitalRailKmh);
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Obiettivo di morale della provincia, con le voci che lo compongono. */
export function moraleTarget(ctx: MoraleContext, id: ProvinceId): MoraleTarget {
  const { state, map } = ctx;
  const index = mapIndex(map).provinces;
  const province = index.get(id);
  const ps = state.provinces[id];
  if (!province || !ps) return { target: 0, factors: [], garrison: 0 };
  const owner = ps.owner;
  const factors: MoraleFactor[] = [{ id: "base", value: province.nation === owner ? MORALE.coreBase : MORALE.conqueredBase }];
  const add = (factor: MoraleFactorId, value: number) => {
    const v = round1(value);
    if (v !== 0) factors.push({ id: factor, value: v });
  };

  // Capitale: la propria tiene alto il morale; le province lontane dalla capitale (se la nazione ce l'ha) lo perdono.
  const capitalId = map.nations.find((n) => n.id === owner)?.capitalProvince ?? null;
  const capital = capitalId && state.provinces[capitalId]?.owner === owner ? index.get(capitalId) : undefined;
  if (capitalId === id && capital) add("capital", MORALE.capitalBonus);
  else if (capital) {
    const hours = capitalHours(ctx, owner, capital.id, id);
    add("distance", -Math.min(MORALE.capitalMaxMalus, Math.max(0, hours - MORALE.capitalFreeHours) * MORALE.capitalPointsPerHour));
  }

  // Vicini: propri e alleati contenti aiutano, quelli di chi è in guerra con il padrone pesano.
  const neighbors = province.neighbors.map((n) => state.provinces[n.id]).filter((n) => n !== undefined);
  if (neighbors.length > 0) {
    let sum = 0;
    for (const n of neighbors) {
      if (n.owner === owner || hasAgreement(state, owner, n.owner, "alliance")) sum += n.morale / 100;
      else if (atWar(state, owner, n.owner)) sum -= 1;
    }
    add("neighbors", (sum / neighbors.length) * MORALE.neighborsMax);
  }

  if ([...(ctx.present.get(id) ?? [])].some((n) => atWar(state, owner, n))) add("enemyArmy", -MORALE.enemyArmyMalus);
  if ((state.nations[owner]?.stock.food ?? 1) <= 0) add("food", -MORALE.foodShortageMalus);

  const garrison = ctx.garrison.get(id) ?? 0;
  add("garrison", Math.min(MORALE.garrisonMax, garrison * MORALE.garrisonPointsPerStrength));

  if (!Object.keys(state.nations).some((n) => atWar(state, owner, n))) add("peace", MORALE.peaceBonus);

  // Propaganda: punti in più e una parte dei malus compensata.
  const level = effectiveLevel(state, id, "propaganda");
  if (level > 0) {
    const malus = factors.filter((f) => f.value < 0).reduce((n, f) => n - f.value, 0);
    add("propaganda", level * MORALE.propagandaPerLevel);
    add("propagandaRelief", Math.min(1, level * MORALE.propagandaReliefPerLevel) * malus);
  }

  const target = Math.max(0, Math.min(100, factors.reduce((n, f) => n + f.value, 0)));
  return { target: round1(target), factors, garrison: round1(garrison) };
}

/** Morale del giorno dopo: si sposta di `MORALE.dailyStep` della distanza dall'obiettivo (sotto mezzo punto lo raggiunge). */
export function nextMorale(morale: number, target: number): number {
  const gap = target - morale;
  return Math.abs(gap) < 0.5 ? target : morale + gap * MORALE.dailyStep;
}

/**
 * Forza della milizia: nelle province conquistate con il morale sotto `MORALE.militiaBelow` la popolazione si arma
 * contro il padrone, in proporzione agli abitanti e a quanto il morale (quello di adesso, o `morale`) è sotto la soglia.
 * Zero altrimenti.
 */
export function militiaStrength(state: GameState, map: MapData, id: ProvinceId, morale = state.provinces[id]?.morale ?? 100): number {
  const province = mapIndex(map).provinces.get(id);
  const ps = state.provinces[id];
  if (!province || !ps || ps.owner === province.nation || morale >= MORALE.militiaBelow) return 0;
  // La popolazione della mappa è in migliaia di abitanti.
  return ((province.population / 1000) * MORALE.militiaPerMillion * (MORALE.militiaBelow - morale)) / MORALE.militiaBelow;
}

/**
 * Città conquistata da `to` (non con una rivolta): il morale delle province che `to` ha conquistato (non sue all'inizio),
 * compresa quella appena presa, sale subito di `MORALE.cityTakenBonus`. Modifica `state`. True se era una città.
 */
export function applyCityTaken(state: GameState, map: MapData, cityId: ProvinceId, to: NationId): boolean {
  const index = mapIndex(map).provinces;
  if (index.get(cityId)?.type !== "urban") return false;
  // Opinione: chi perde la città, e tutti gli altri un po' (un conquistatore fa paura).
  const from = index.get(cityId)!.nation;
  for (const n of Object.keys(state.nations)) if (n !== to) changeOpinion(state, n, to, n === from ? OPINION.cityLost : OPINION.cityAlarm);
  for (const [id, ps] of Object.entries(state.provinces)) {
    const home = index.get(id)?.nation;
    if (ps.owner === to && home && home !== to) state.provinces[id] = { ...ps, morale: Math.min(100, ps.morale + MORALE.cityTakenBonus) };
  }
  return true;
}

/**
 * Caduta della capitale: se `capitalId` era la capitale della nazione `from` e ora è di `to`, il morale delle province
 * rimaste a `from` scende subito, quello delle province che `to` ha tolto a `from` sale subito. Modifica `state`.
 * Restituisce true se è successo.
 */
export function applyCapitalFall(state: GameState, map: MapData, capitalId: ProvinceId, from: NationId, to: NationId): boolean {
  if (from === to || map.nations.find((n) => n.id === from)?.capitalProvince !== capitalId) return false;
  const index = mapIndex(map).provinces;
  for (const [id, ps] of Object.entries(state.provinces)) {
    if (ps.owner === from) state.provinces[id] = { ...ps, morale: Math.max(0, ps.morale - MORALE.capitalFallMalus) };
    else if (ps.owner === to && index.get(id)?.nation === from) state.provinces[id] = { ...ps, morale: Math.min(100, ps.morale + MORALE.capitalTakenBonus) };
  }
  return true;
}
