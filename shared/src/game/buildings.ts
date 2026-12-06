import { productionHoursAt } from "../data/units.js";
import { BUILDING_IDS, BUILDING_TYPES, BUILDINGS, type BuildingId } from "../data/buildings.js";
import { productionType, type ProducibleId } from "../data/air.js";
import type { NationId, Province, ProvinceId, ResourceId } from "../map/types.js";
import { canAfford } from "./economy.js";
import type { GameState, ProductionItem, ProvinceBuildings } from "./state.js";

// Edifici delle province: cosa si può costruire, quanto costa, che effetto hanno.
// Gli edifici "del genio" (fortificazioni, aeroporto, porto) si fanno con i lavori di un'armata (works.ts).

export function buildingLevel(state: GameState, provinceId: ProvinceId, building: BuildingId): number {
  return state.buildings[provinceId]?.[building] ?? 0;
}

/** Condizione dell'edificio (0–1): 1 se intatto. */
export function conditionOf(state: Pick<GameState, "buildingCondition">, provinceId: ProvinceId, building: BuildingId): number {
  return state.buildingCondition?.[provinceId]?.[building] ?? 1;
}

/** Livello "che lavora": il livello per la condizione (un edificio a metà rende come mezzo livello). */
export function effectiveLevel(state: GameState, provinceId: ProvinceId, building: BuildingId): number {
  return buildingLevel(state, provinceId, building) * conditionOf(state, provinceId, building);
}

/** Gli edifici della provincia con i livelli ridotti dalla condizione: per produzione, industria, porti e simili. */
export function effectiveBuildings(state: GameState, provinceId: ProvinceId): ProvinceBuildings | undefined {
  const buildings = state.buildings[provinceId];
  if (!buildings || !state.buildingCondition?.[provinceId]) return buildings;
  return Object.fromEntries(Object.entries(buildings).map(([b, l]) => [b, (l ?? 0) * conditionOf(state, provinceId, b as BuildingId)]));
}

/**
 * Danno `amount` agli edifici della provincia (modifica `s`): prima le fortificazioni, poi gli altri in parti uguali (deciso
 * il 19/11/2026: il riferimento sceglie a caso, noi no). Un edificio che arriva a zero perde un livello e torna intatto;
 * il danno che avanza passa ai successivi. Restituisce true se qualcosa è cambiato.
 */
export function damageBuildings(s: GameState, provinceId: ProvinceId, amount: number): boolean {
  let left = amount;
  let changed = false;
  for (let round = 0; round < 20 && left > 1e-9; round++) {
    const buildings = s.buildings[provinceId];
    if (!buildings) break;
    const present = (Object.keys(buildings) as BuildingId[]).filter((b) => (buildings[b] ?? 0) > 0).sort();
    if (present.length === 0) break;
    const targets = present.includes("fortifications") ? (["fortifications"] as BuildingId[]) : present;
    const share = left / targets.length;
    left = 0;
    for (const b of targets) {
      const level = buildings[b]!;
      const pool = conditionOf(s, provinceId, b) * level * BUILDINGS.hpPerLevel;
      const hit = Math.min(share, pool);
      left += share - hit;
      changed = true;
      const conditions = { ...s.buildingCondition?.[provinceId] };
      if (pool - hit <= 1e-9) {
        // Distrutto questo livello: scende di uno e torna intatto (o sparisce).
        const next = { ...s.buildings[provinceId] };
        if (level > 1) next[b] = level - 1;
        else delete next[b];
        s.buildings[provinceId] = next;
        delete conditions[b];
      } else conditions[b] = (pool - hit) / (level * BUILDINGS.hpPerLevel);
      s.buildingCondition = { ...s.buildingCondition, [provinceId]: conditions };
      if (Object.keys(conditions).length === 0) delete s.buildingCondition[provinceId];
    }
    if (Object.keys(s.buildings[provinceId] ?? {}).length === 0) delete s.buildings[provinceId];
  }
  return changed;
}

/** Riparazione di un edificio danneggiato: costo e minuti in proporzione al danno, o null se è intatto. */
export function repairOption(state: GameState, provinceId: ProvinceId, building: BuildingId): { cost: Partial<Record<ResourceId, number>>; minutes: number } | null {
  const level = buildingLevel(state, provinceId, building);
  const damage = 1 - conditionOf(state, provinceId, building);
  if (level === 0 || damage <= 1e-6) return null;
  const k = damage * BUILDINGS.repairCostFraction;
  const cost = Object.fromEntries(Object.entries(buildingCost(building, level)).map(([r, v]) => [r, Math.ceil((v ?? 0) * k)]));
  return { cost, minutes: Math.ceil(buildingMinutes(building, level) * damage * BUILDINGS.repairTimeFraction) };
}

/** Costo del livello indicato: il livello n costa n volte il livello 1. */
export function buildingCost(building: BuildingId, level: number): Partial<Record<ResourceId, number>> {
  return Object.fromEntries(Object.entries(BUILDING_TYPES[building].cost).map(([r, v]) => [r, (v ?? 0) * level]));
}

/** Durata in minuti del livello indicato (senza il genio). */
export function buildingMinutes(building: BuildingId, level: number): number {
  return BUILDING_TYPES[building].hours * 60 * level;
}

/** L'edificio può stare in questa provincia? (città o no, costa o no) */
export function allowedIn(building: BuildingId, province: Province): boolean {
  const type = BUILDING_TYPES[building];
  return (type.where === "any" || province.type === "urban") && (!type.coastal || province.coastal);
}

export interface BuildOption {
  building: BuildingId;
  /** Livello che si costruirebbe (1 = nuovo edificio). */
  level: number;
  cost: Partial<Record<ResourceId, number>>;
  minutes: number;
  /** Perché non si può adesso (null = si può). */
  missing: string | null;
}

/** Edifici che la provincia può costruire da sé (non quelli del genio), con il prossimo livello. */
export function buildOptions(state: GameState, province: Province, nation: NationId): BuildOption[] {
  const mine = state.provinces[province.id]?.owner === nation;
  const busy = state.construction[province.id] !== undefined;
  const stock = state.nations[nation]?.stock;
  return BUILDING_IDS.filter((b) => !BUILDING_TYPES[b].byEngineers && allowedIn(b, province)).map((b) => {
    const current = buildingLevel(state, province.id, b);
    const max = current >= BUILDING_TYPES[b].maxLevel;
    const level = max ? current : current + 1;
    const cost = buildingCost(b, level);
    const missing = !mine
      ? "Non è una tua provincia."
      : max
        ? "Livello massimo."
        : busy
          ? "C'è già una costruzione in corso."
          : !stock || !canAfford(stock, cost)
            ? "Risorse insufficienti."
            : null;
    return {
      building: b,
      level,
      cost,
      minutes: buildingMinutes(b, level),
      missing,
    };
  });
}

/** Perché l'unità non si può arruolare nella provincia (null = si può). */
export function recruitMissing(state: GameState, provinceId: ProvinceId, unitType: ProducibleId): string | null {
  const building = productionType(unitType).building;
  if (buildingLevel(state, provinceId, building) <= 0) return `Serve: ${BUILDING_TYPES[building].name}.`;
  return lineBusy(state, provinceId, building) ? `${BUILDING_TYPES[building].name}: già al lavoro, un'unità alla volta.` : null;
}

/**
 * La linea dell'edificio sta già producendo? Niente code (30/11/2026, scelta di progetto): ogni edificio di una città
 * produce un'unità alla volta e la prossima si ordina quando quella è pronta.
 */
export function lineBusy(state: Pick<GameState, "production">, provinceId: ProvinceId, building: BuildingId): boolean {
  return (state.production[provinceId] ?? []).some((item) => productionLine(item) === building);
}

/** Minuti per arruolare l'unità nella provincia: ogni livello dell'edificio oltre il primo accorcia i tempi. */
export function recruitMinutes(state: GameState, provinceId: ProvinceId, unitType: ProducibleId, unitLevel = 1): number {
  const type = productionType(unitType);
  const level = Math.max(1, buildingLevel(state, provinceId, type.building));
  // Un edificio danneggiato lavora più piano (a metà condizione ci mette il doppio, al massimo quattro volte tanto).
  const condition = Math.max(0.25, conditionOf(state, provinceId, type.building));
  return Math.round((productionHoursAt(type.productionHours, unitLevel) * 60 * (1 - BUILDINGS.productionTimeCutPerLevel * (level - 1))) / condition);
}

/** Edificio che lavora l'elemento della coda di una città: ognuno ha la sua linea, un'unità alla volta. */
export function productionLine(item: ProductionItem): BuildingId {
  return productionType(item.unitType).building;
}

/**
 * Fa partire al minuto `t` la prima unità in attesa di ogni edificio che non ne ha una in lavorazione
 * (modifica la coda). Così caserma, fabbriche e cantiere della stessa città producono insieme.
 */
export function startProductionLines(queue: ProductionItem[], t: number): void {
  const busy = new Set<BuildingId>();
  for (const item of queue) {
    const line = productionLine(item);
    if (busy.has(line)) continue;
    busy.add(line);
    if (item.finishesAt === null) item.finishesAt = t + item.durationMinutes;
  }
}

/** Frazione del danno subito da un'armata che difende in una provincia fortificata della sua nazione. */
export function fortDamageFactor(state: GameState, provinceId: ProvinceId | null, owner: NationId): number {
  if (!provinceId || state.provinces[provinceId]?.owner !== owner) return 1;
  return 1 - BUILDINGS.fortDefensePerLevel * effectiveLevel(state, provinceId, "fortifications");
}

/** Edifici dopo un cambio di padrone: ognuno perde dei livelli, chi arriva a zero è distrutto. */
export function downgradeBuildings(buildings: ProvinceBuildings | undefined): ProvinceBuildings | undefined {
  if (!buildings) return undefined;
  const out: ProvinceBuildings = {};
  for (const [b, level] of Object.entries(buildings) as [BuildingId, number][]) {
    const next = level - BUILDINGS.conquestLevelLoss;
    if (next > 0) out[b] = next;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
