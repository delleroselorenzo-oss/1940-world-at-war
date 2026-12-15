import type { ResourceId } from "../map/types.js";
import type { BuildingId } from "./buildings.js";
import { isShipType, SHIP_TYPES, type ShipTypeId } from "./naval.js";
import { UNIT_TYPES, type ArmorClass, type AttackDefense, type UnitTypeId } from "./units.js";

// Aviazione: tipi di aereo e valori di volo (vedi docs/game-design.md, §9 "Aviazione").
// Le portate partono da quelle storiche degli aerei della RAF, ridotte di circa il 10% per la mappa europea.

export type AircraftTypeId = "fighter" | "tacticalBomber" | "torpedoBomber" | "strategicBomber" | "recon";

export interface AircraftType {
  id: AircraftTypeId;
  name: string;
  /** Edificio della città che lo produce. */
  building: "aircraftFactory";
  description: string;
  /** Portata: distanza massima in linea d'aria di un volo di trasferimento. Il raggio d'azione è la metà. */
  rangeKm: number;
  /** Velocità di crociera in km/h di gioco. */
  speedKmh: number;
  /** Vista in volo: vede le armate e le squadriglie nemiche entro questa distanza. A terra vede la sua base. */
  sightKm: number;
  /** In volo scopre i sottomarini nemici entro questa distanza (assente = non li vede). */
  subDetectKm?: number;
  /** Può avere come base una portaerei. */
  carrier?: boolean;
  /** Minuti a terra per rifornirsi dopo ogni volo (senza costi: è compreso nel mantenimento). */
  refuelMinutes: number;
  hp: number;
  /** Danno di un attacco contro ciascuna classe di bersaglio a terra (ogni attacco è un solo passaggio sul bersaglio). */
  attack: Record<ArmorClass, number>;
  /** Contro altri aerei (intercettazione, in arrivo): il caccia attacca, i bombardieri si difendono con i mitraglieri. */
  vsAir: AttackDefense;
  /** Contro navi e sottomarini (con la marina) ed edifici (con i bombardamenti). 0 = nessun danno. */
  vsShip: number;
  vsSub: number;
  vsBuilding: number;
  /** Punti di morale tolti alla provincia del bersaglio a ogni attacco (fino a `COMBAT.moraleFloor`). */
  moraleDamage?: number;
  cost: Partial<Record<ResourceId, number>>;
  /** Ore di gioco per costruirlo in una città con la fabbrica aeronautica. */
  productionHours: number;
  /** Consumo giornaliero (il petrolio comprende i rifornimenti). */
  upkeepPerDay: Partial<Record<ResourceId, number>>;
}

export const AIRCRAFT_TYPES: Record<AircraftTypeId, AircraftType> = {
  fighter: {
    id: "fighter",
    carrier: true,
    name: "Caccia",
    building: "aircraftFactory",
    description: "Intercetta gli aerei nemici, scorta i bombardieri e pattuglia il cielo. Come lo Spitfire I e l'Hurricane I (~700 km).",
    rangeKm: 630,
    speedKmh: 450,
    sightKm: 50,
    refuelMinutes: 30,
    hp: 14,
    attack: { soft: 0.8, light: 0.5, heavy: 0.5 },
    vsAir: { attack: 6.9, defense: 4.6 },
    vsShip: 0.5,
    vsSub: 0.5,
    vsBuilding: 0.2,
    moraleDamage: 0.1,
    cost: { goods: 600, metal: 700, oil: 300, money: 1200, manpower: 300 },
    productionHours: 4,
    upkeepPerDay: { metal: 30, oil: 60, money: 80 },
  },
  tacticalBomber: {
    id: "tacticalBomber",
    subDetectKm: 10,
    carrier: true,
    name: "Bombardiere tattico",
    building: "aircraftFactory",
    description: "Colpisce le armate vicino al fronte. Come il Fairey Battle e il Blenheim IV (1.600–2.300 km).",
    rangeKm: 1450,
    speedKmh: 350,
    sightKm: 40,
    refuelMinutes: 30,
    hp: 23,
    attack: { soft: 4.5, light: 3, heavy: 1.5 },
    vsAir: { attack: 0, defense: 0.5 },
    vsShip: 1.5,
    vsSub: 1,
    vsBuilding: 1.5,
    moraleDamage: 1,
    cost: { goods: 700, metal: 900, oil: 400, money: 1500, manpower: 400 },
    productionHours: 16 / 3,
    upkeepPerDay: { metal: 40, oil: 80, money: 100 },
  },
  torpedoBomber: {
    id: "torpedoBomber",
    subDetectKm: 15,
    carrier: true,
    name: "Aerosilurante",
    building: "aircraftFactory",
    description: "Attacca le navi (con la marina). Come lo Swordfish e il Beaufort (850–2.600 km).",
    rangeKm: 1600,
    speedKmh: 300,
    sightKm: 50,
    refuelMinutes: 45,
    hp: 18,
    attack: { soft: 1, light: 1, heavy: 1 },
    vsAir: { attack: 0, defense: 0.5 },
    vsShip: 8.1,
    vsSub: 5.8,
    vsBuilding: 0.2,
    moraleDamage: 0.1,
    cost: { goods: 700, metal: 900, oil: 400, money: 1500, manpower: 400 },
    productionHours: 16 / 3,
    upkeepPerDay: { metal: 40, oil: 80, money: 100 },
  },
  strategicBomber: {
    id: "strategicBomber",
    name: "Bombardiere strategico",
    building: "aircraftFactory",
    description: "Colpisce edifici e città lontano dal fronte. Come il Wellington (~2.550 km).",
    rangeKm: 2300,
    speedKmh: 300,
    sightKm: 40,
    refuelMinutes: 45,
    hp: 27,
    attack: { soft: 1.3, light: 1.3, heavy: 1.3 },
    vsAir: { attack: 0, defense: 1 },
    vsShip: 1,
    vsSub: 0.8,
    vsBuilding: 12,
    moraleDamage: 2.5,
    cost: { goods: 900, metal: 1300, oil: 600, money: 2200, manpower: 600 },
    productionHours: 8,
    upkeepPerDay: { metal: 60, oil: 120, money: 150 },
  },
  recon: {
    id: "recon",
    subDetectKm: 30,
    name: "Ricognitore",
    building: "aircraftFactory",
    description: "Vede lontano e pattuglia il mare; attacca poco. Come l'Hudson e il Sunderland (~3.000 km).",
    rangeKm: 2700,
    speedKmh: 300,
    sightKm: 150,
    refuelMinutes: 45,
    hp: 11,
    attack: { soft: 0.8, light: 0.4, heavy: 0 },
    vsAir: { attack: 0, defense: 0.8 },
    vsShip: 0.8,
    vsSub: 1.5,
    vsBuilding: 0.4,
    cost: { goods: 500, metal: 500, oil: 300, money: 1000, manpower: 300 },
    productionHours: 10 / 3,
    upkeepPerDay: { metal: 20, oil: 50, money: 60 },
  },
};

export const AIRCRAFT_TYPE_IDS = Object.keys(AIRCRAFT_TYPES) as AircraftTypeId[];

export function isAircraftType(id: string): id is AircraftTypeId {
  return id in AIRCRAFT_TYPES;
}

export const AIR = {
  /** Ogni livello dell'aeroporto oltre il primo riduce di questa frazione i tempi a terra (rifornimento, riparazione). */
  airfieldTimeCutPerLevel: 0.15,
  /** Velocità del convoglio a terra quando l'aereo non può volare fino alla meta (come l'artiglieria). */
  convoyKmh: 18,
  /** Pattugliamento: raggio del cerchio e durata sul posto. */
  patrolRadiusKm: 60,
  patrolMinutes: 25,
  /** Riparazione a terra (tasto Ripara): costo e tempo come frazione di quelli di costruzione, per la parte danneggiata. */
  repairCostFraction: 0.5,
  repairTimeFraction: 0.25,
  /** L'attacco avviene quando la squadriglia arriva entro questa distanza dal bersaglio. */
  strikeKm: 5,
  /** Solo grafica: minuti per salire in quota dopo il decollo e per scendere prima di atterrare (al più metà del volo). */
  climbMinutes: 10,
} as const;

/** Ciò che si può arruolare o costruire in una città: un'unità di terra, un aereo o una nave. */
export type ProducibleId = UnitTypeId | AircraftTypeId | ShipTypeId;

/** Dati comuni per la produzione di un'unità, di un aereo o di una nave. */
export function productionType(id: ProducibleId): {
  name: string;
  building: BuildingId;
  cost: Partial<Record<ResourceId, number>>;
  productionHours: number;
} {
  return isAircraftType(id) ? AIRCRAFT_TYPES[id] : isShipType(id) ? SHIP_TYPES[id] : UNIT_TYPES[id];
}
