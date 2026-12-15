import type { ResourceId } from "../map/types.js";
import { AIRCRAFT_TYPES, productionType, type ProducibleId } from "./air.js";
import { isShipType, SHIP_TYPES } from "./naval.js";
import { UNIT_LEVELS, UNIT_TYPES } from "./units.js";

// Ricerca (docs/game-design.md, §6; 14/12/2026). Ogni unità (di terra, aereo o nave) ha una linea di ricerca: tutte si
// arruolano dal livello 1, la ricerca porta la linea ai livelli 2–5. Un livello si può ricercare solo dal suo giorno di
// partita (`availableDay`, uguale per tutti) e dopo quello prima; al massimo `slots` ricerche insieme per nazione.
// Le unità nascono al livello ricercato quando si ordina l'arruolamento; quelle già in campo restano com'erano.

export const RESEARCH = {
  /** Ricerche contemporanee per nazione. */
  slots: 2,
  maxLevel: UNIT_LEVELS.max,
  /** Linee con meno livelli (14/12/2026, scelta di Lorenzo): genio e sanità ne hanno 3, sono unità di supporto. */
  lineMaxLevel: { engineer: 3, medic: 3 } as Partial<Record<ProducibleId, number>>,
  /**
   * Ogni livello oltre il primo: +25% di attacco, difesa, contraerea, danni a navi ed edifici e punti vita. Al livello 5
   * un'unità ha il doppio della vita e fa il doppio dei danni: in combattimento vale circa 4 unità di livello 1.
   */
  strengthPerLevel: 0.25,
  /**
   * Genio e sanità (14/12/2026, scelta di Lorenzo): il livello non li rafforza in combattimento ma nel loro lavoro: ogni
   * livello oltre il primo +25% di velocità (la sanità cura più in fretta, il genio finisce prima i lavori).
   */
  supportPerLevel: 0.25,
  /**
   * Guastatori (14/12/2026, idea di Lorenzo): ogni livello del genio oltre il primo dà +50% di danno agli edifici e +25%
   * all'attacco contro i mezzi corazzati (cariche da demolizione); in difesa niente.
   */
  sapperBuildingPerLevel: 0.5,
  sapperArmorPerLevel: 0.25,
  /** Ogni livello oltre il primo: +25% sul costo dell'unità (il doppio al livello 5). Il tempo cresce con `UNIT_LEVELS`. */
  costPerLevel: 0.25,
  /** Giorno di partita (1 = il primo) da cui si può ricercare il livello. */
  availableDay: { 2: 1, 3: 3, 4: 6, 5: 10 } as Record<number, number>,
  /** Costo e durata del livello rispetto alla base della linea (`RESEARCH_BASE`). */
  costFactor: { 2: 1, 3: 1.8, 4: 2.8, 5: 4 } as Record<number, number>,
  hoursFactor: { 2: 1, 3: 1.6, 4: 2.4, 5: 3.4 } as Record<number, number>,
} as const;

/** Base di una linea di ricerca: costo e ore del livello 2 (poi `costFactor` e `hoursFactor`). */
export interface ResearchBase {
  hours: number;
  cost: Partial<Record<ResourceId, number>>;
}

const LIGHT: ResearchBase = { hours: 4, cost: { money: 1500, goods: 750 } };
const SUPPORT: ResearchBase = { hours: 5, cost: { money: 2000, goods: 1000, metal: 500 } };
const ARMOR: ResearchBase = { hours: 6, cost: { money: 2500, goods: 800, metal: 1200 } };
const AIR: ResearchBase = { hours: 6, cost: { money: 3000, goods: 1000, metal: 1000 } };
const SEA: ResearchBase = { hours: 8, cost: { money: 3500, goods: 1000, metal: 2000 } };

/** Base di ogni linea (fanteria livello 4: 4 × 2,4 ≈ 10 ore, come nel gioco di riferimento). */
export const RESEARCH_BASE: Record<ProducibleId, ResearchBase> = {
  infantry: LIGHT,
  engineer: LIGHT,
  medic: LIGHT,
  motorized: SUPPORT,
  artillery: SUPPORT,
  antiTank: SUPPORT,
  antiAircraft: SUPPORT,
  mobileAntiAir: ARMOR,
  armoredCar: ARMOR,
  lightTank: ARMOR,
  tankDestroyer: ARMOR,
  heavyTank: { hours: 7, cost: { money: 3000, goods: 1000, metal: 1600 } },
  fighter: AIR,
  tacticalBomber: AIR,
  torpedoBomber: AIR,
  recon: { hours: 5, cost: { money: 2000, goods: 800, metal: 600 } },
  strategicBomber: { hours: 7, cost: { money: 3500, goods: 1200, metal: 1400 } },
  submarine: SEA,
  destroyer: SEA,
  cruiser: { hours: 9, cost: { money: 4000, goods: 1200, metal: 2500 } },
  battleship: { hours: 10, cost: { money: 5000, goods: 1500, metal: 3500 } },
  carrier: { hours: 10, cost: { money: 5000, goods: 1500, metal: 3000 } },
};

/** Livello massimo della linea (5, o meno per genio e sanità). */
export function maxLevelOf(line: ProducibleId): number {
  return RESEARCH.lineMaxLevel[line] ?? RESEARCH.maxLevel;
}

/** Tutte le linee di ricerca, nell'ordine di unità di terra, aerei e navi. */
export const RESEARCH_LINES = Object.keys(RESEARCH_BASE) as ProducibleId[];

const clampLevel = (level: number | undefined) => Math.min(RESEARCH.maxLevel, Math.max(1, Math.floor(level ?? 1)));

/** Moltiplicatore di attacco, difesa e vita di un'unità del livello dato (assente = 1). */
export function levelStrength(level?: number): number {
  return 1 + RESEARCH.strengthPerLevel * (clampLevel(level) - 1);
}

/** Unità di supporto (genio e sanità): il livello migliora il lavoro, non attacco, difesa e vita. */
export function isSupportLine(id: string): boolean {
  return id in UNIT_TYPES && UNIT_TYPES[id as keyof typeof UNIT_TYPES].role !== undefined;
}

/** Moltiplicatore di combattimento di un'unità, di un aereo o di una nave (1 per genio e sanità a ogni livello). */
export function unitStrength(item: { type: string; level?: number }): number {
  return isSupportLine(item.type) ? 1 : levelStrength(item.level);
}

/** Moltiplicatore del danno agli edifici: il livello, e per il genio i guastatori. */
export function buildingStrength(item: { type: string; level?: number }): number {
  if (item.type === "engineer") return 1 + RESEARCH.sapperBuildingPerLevel * (clampLevel(item.level) - 1);
  return unitStrength(item);
}

/** Moltiplicatore dell'attacco o della difesa contro la classe `vs`: il livello, e per il genio all'attacco i guastatori. */
export function damageStrength(item: { type: string; level?: number }, vs: "soft" | "light" | "heavy", offensive: boolean): number {
  if (item.type === "engineer" && offensive && vs !== "soft") return 1 + RESEARCH.sapperArmorPerLevel * (clampLevel(item.level) - 1);
  return unitStrength(item);
}

/** Velocità del lavoro di genio o sanità al livello dato (1 al livello 1). */
export function supportSpeed(level?: number): number {
  return 1 + RESEARCH.supportPerLevel * (clampLevel(level) - 1);
}

/** Vita piena di un'unità, di un aereo o di una nave, secondo il suo livello. */
export function maxHpOf(item: { type: string; level?: number }): number {
  const id = item.type as ProducibleId;
  const base = id in UNIT_TYPES ? UNIT_TYPES[id as keyof typeof UNIT_TYPES].hp : isShipType(id) ? SHIP_TYPES[id].hp : AIRCRAFT_TYPES[id as keyof typeof AIRCRAFT_TYPES].hp;
  return base * unitStrength(item);
}

/** Costo di arruolamento di un'unità al livello dato. */
export function unitCostAt(id: ProducibleId, level = 1): Partial<Record<ResourceId, number>> {
  const f = 1 + RESEARCH.costPerLevel * (clampLevel(level) - 1);
  const out: Partial<Record<ResourceId, number>> = {};
  for (const [r, v] of Object.entries(productionType(id).cost)) out[r as ResourceId] = Math.round((v ?? 0) * f);
  return out;
}

/** Costo e ore per ricercare il livello `level` (2–5) della linea `id`. */
export function researchCost(id: ProducibleId, level: number): { cost: Partial<Record<ResourceId, number>>; hours: number } {
  const base = RESEARCH_BASE[id];
  const f = RESEARCH.costFactor[level] ?? 1;
  const cost: Partial<Record<ResourceId, number>> = {};
  for (const [r, v] of Object.entries(base.cost)) cost[r as ResourceId] = Math.round((v ?? 0) * f);
  return { cost, hours: base.hours * (RESEARCH.hoursFactor[level] ?? 1) };
}
