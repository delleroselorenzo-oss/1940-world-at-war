import { gameKm } from "./scale.js";
import type { ResourceId } from "../map/types.js";
import type { BuildingId } from "./buildings.js";

// Tipi di unità e valori di partenza per il bilanciamento (vedi docs/game-design.md, §7).

export type UnitTypeId =
  | "infantry"
  | "motorized"
  | "armoredCar"
  | "lightTank"
  | "heavyTank"
  | "tankDestroyer"
  | "artillery"
  | "antiTank"
  | "antiAircraft"
  | "mobileAntiAir"
  | "engineer"
  | "medic";

/** Ruolo di supporto: il genio fa i lavori (ponti, ospedali), la sanità cura. */
export type UnitRole = "engineer" | "medic";

/** Classe di armatura dei bersagli a terra: decide quale valore di danno si usa contro un'unità. */
export type ArmorClass = "soft" | "light" | "heavy";

export const ARMOR_CLASSES: readonly ArmorClass[] = ["soft", "light", "heavy"];

export const ARMOR_CLASS_NAMES: Record<ArmorClass, string> = {
  soft: "Non corazzati",
  light: "Armatura leggera",
  heavy: "Armatura pesante",
};

/** Attacco e difesa contro un tipo di bersaglio. */
export interface AttackDefense {
  attack: number;
  defense: number;
}

export interface UnitType {
  id: UnitTypeId;
  name: string;
  role?: UnitRole;
  description: string;
  /** Edificio della città che la produce. */
  building: BuildingId;
  /** Velocità di marcia in km/h di gioco. */
  speedKmh: number;
  /** Vista: l'armata vede le armate nemiche entro questa distanza (con la nebbia di guerra, vedi vision.ts). */
  sightKm: number;
  hp: number;
  armor: ArmorClass;
  /** Danno per tick (30 minuti) contro ciascuna classe: `attack` quando attacca o marcia, `defense` quando difende da ferma. */
  attack: Record<ArmorClass, number>;
  defense: Record<ArmorClass, number>;
  /** Contraerea: danno inflitto agli aerei che attaccano l'armata (o un'armata della stessa nazione vicina). */
  antiAir: number;
  /** Contro navi e sottomarini (0 = nessun danno; scritto per ogni unità, controllo del 19/11/2026). */
  vsShip: AttackDefense;
  vsSub: AttackDefense;
  /** Danno agli edifici (arriverà con i bombardamenti; 0 = nessuno). */
  vsBuilding: number;
  /** Punti di morale tolti alla provincia del bersaglio a ogni colpo a distanza (fino a `COMBAT.moraleFloor`). */
  moraleDamage?: number;
  /**
   * Gittata in km: l'unità colpisce da lontano, ogni tick, l'armata nemica più vicina entro questa distanza,
   * senza che possa rispondere. Solo da ferma, dopo la messa in batteria (`COMBAT.setupMinutes`).
   */
  rangeKm?: number;
  /** Gittata e vista vere (le schede le mostrano; il gioco usa `rangeKm` e `sightKm`, allungati dalla scala di gioco). */
  realRangeKm?: number;
  realSightKm?: number;
  cost: Partial<Record<ResourceId, number>>;
  /**
   * Ore di gioco per arruolarla in una città, al livello 1 dell'unità e dell'edificio (6/12/2026: un terzo di prima; i tempi
   * di prima sono quelli del livello massimo, vedi `UNIT_LEVELS`).
   */
  productionHours: number;
  /** Consumo giornaliero, scalato a ogni tick come la produzione. */
  upkeepPerDay: Partial<Record<ResourceId, number>>;
}

const BASE_UNIT_TYPES: Record<UnitTypeId, UnitType> = {
  infantry: {
    id: "infantry",
    description: "Il grosso di ogni esercito: tiene il terreno e difende bene, ma soffre contro i carri.",
    building: "barracks",
    name: "Fanteria",
    speedKmh: 20,
    sightKm: 15.5,
    hp: 15,
    armor: "soft",
    attack: { soft: 3, light: 1.5, heavy: 1 },
    defense: { soft: 4.5, light: 2.3, heavy: 1.5 },
    antiAir: 1.5,
    vsShip: { attack: 0.5, defense: 0.8 },
    vsSub: { attack: 0.5, defense: 0.8 },
    vsBuilding: 0.2,
    cost: { food: 400, goods: 300, money: 600, manpower: 1000 },
    productionHours: 2,
    upkeepPerDay: { food: 60, goods: 30, money: 60 },
  },
  motorized: {
    id: "motorized",
    description: "Fanteria su camion, con più armi di supporto: più veloce e più forte della fanteria, ma costa di più e consuma petrolio.",
    building: "barracks",
    name: "Fanteria motorizzata",
    speedKmh: 32,
    sightKm: 26.5,
    hp: 18,
    armor: "soft",
    attack: { soft: 6, light: 3, heavy: 2.3 },
    defense: { soft: 4, light: 2, heavy: 1.5 },
    antiAir: 1.5,
    vsShip: { attack: 1.5, defense: 1 },
    vsSub: { attack: 1.5, defense: 1 },
    vsBuilding: 0.4,
    cost: { food: 400, goods: 800, oil: 400, money: 1200, manpower: 1000 },
    productionHours: 4,
    upkeepPerDay: { food: 60, oil: 50, money: 80 },
  },
  armoredCar: {
    id: "armoredCar",
    description: "Mezzo veloce con mitragliatrici e cannoncino per esplorare e coprire: ferma la fanteria, soprattutto in difesa, ma non regge contro i carri.",
    building: "tankFactory",
    name: "Autoblindo",
    speedKmh: 40,
    sightKm: 40,
    hp: 18,
    armor: "light",
    attack: { soft: 3.6, light: 1, heavy: 0.7 },
    defense: { soft: 5.4, light: 1.5, heavy: 1 },
    antiAir: 1.5,
    vsShip: { attack: 0.5, defense: 0.8 },
    vsSub: { attack: 0.5, defense: 0.8 },
    vsBuilding: 0.2,
    cost: { goods: 400, metal: 500, oil: 300, money: 1000, manpower: 600 },
    productionHours: 10 / 3,
    upkeepPerDay: { metal: 30, oil: 60, money: 80 },
  },
  lightTank: {
    id: "lightTank",
    description: "Carro per sfondare e avanzare, come i Panzer II e gli M13/40: forte in attacco, meno in difesa.",
    building: "tankFactory",
    name: "Carro leggero",
    speedKmh: 30,
    sightKm: 20,
    hp: 18,
    armor: "light",
    attack: { soft: 3.1, light: 4.6, heavy: 1.5 },
    defense: { soft: 2.1, light: 3.1, heavy: 1 },
    antiAir: 0.5,
    vsShip: { attack: 0.8, defense: 0.5 },
    vsSub: { attack: 0.8, defense: 0.5 },
    vsBuilding: 0.4,
    cost: { goods: 300, metal: 900, oil: 500, money: 1300, manpower: 600 },
    productionHours: 14 / 3,
    upkeepPerDay: { metal: 50, oil: 80, money: 100 },
  },
  heavyTank: {
    id: "heavyTank",
    description: "Carro dalla corazza spessa, come il Matilda II, il Char B1 e il KV-1: lento e costoso, forte in attacco contro tutto e i cannoni leggeri non lo scalfiscono. Lo fermano anticarro e cacciacarri.",
    building: "tankFactory",
    name: "Carro pesante",
    speedKmh: 22,
    sightKm: 15.5,
    hp: 36,
    armor: "heavy",
    attack: { soft: 4.5, light: 6.5, heavy: 3.5 },
    defense: { soft: 3, light: 4.3, heavy: 2.3 },
    antiAir: 0.5,
    vsShip: { attack: 1, defense: 0.7 },
    vsSub: { attack: 1, defense: 0.7 },
    vsBuilding: 0.6,
    cost: { goods: 500, metal: 1500, oil: 700, money: 2000, manpower: 800 },
    productionHours: 20 / 3,
    upkeepPerDay: { metal: 80, oil: 110, money: 140 },
  },
  tankDestroyer: {
    id: "tankDestroyer",
    description: "Cacciacarri (15/12/2026, idea di Lorenzo): un cannone anticarro su scafo cingolato, senza torretta o con una torretta aperta, come il Marder, lo StuG III, l'M10 e il SU-85. Segue le colonne corazzate e aspetta i carri in agguato: fortissimo contro i corazzati, soprattutto in difesa, debole contro la fanteria.",
    building: "tankFactory",
    name: "Cacciacarri",
    speedKmh: 26,
    sightKm: 15.5,
    hp: 36,
    armor: "heavy",
    attack: { soft: 0.7, light: 4, heavy: 6 },
    defense: { soft: 1.1, light: 6, heavy: 9 },
    antiAir: 0.8,
    vsShip: { attack: 1, defense: 1.5 },
    vsSub: { attack: 1, defense: 1.5 },
    vsBuilding: 0.4,
    cost: { goods: 400, metal: 1100, oil: 500, money: 1500, manpower: 600 },
    productionHours: 16 / 3,
    upkeepPerDay: { metal: 60, oil: 90, money: 110 },
  },
  artillery: {
    id: "artillery",
    description: "Obici da campagna: colpiscono da lontano (12 km) senza risposta e colpiscono bene anche i mezzi. Lenti e quasi indifesi se raggiunti: vanno protetti da altre unità.",
    building: "artilleryFactory",
    name: "Artiglieria",
    speedKmh: 18,
    sightKm: 20,
    hp: 9,
    armor: "soft",
    attack: { soft: 1.7, light: 2.7, heavy: 2 },
    defense: { soft: 0.4, light: 0.7, heavy: 0.5 },
    antiAir: 0.2,
    vsSub: { attack: 1, defense: 0.2 },
    vsShip: { attack: 2, defense: 0.5 },
    vsBuilding: 2.5,
    moraleDamage: 0.7,
    rangeKm: 14.5,
    cost: { goods: 500, metal: 700, money: 1000, manpower: 800 },
    productionHours: 4,
    upkeepPerDay: { goods: 40, metal: 40, money: 80 },
  },
  antiTank: {
    id: "antiTank",
    description: "Cannoni anticarro, come il Pak 36 e il 47/32: combattono da vicino e sono la miglior difesa contro i carri.",
    building: "artilleryFactory",
    name: "Anticarro",
    speedKmh: 18,
    sightKm: 15.5,
    hp: 14,
    armor: "soft",
    attack: { soft: 0.5, light: 2.3, heavy: 3 },
    defense: { soft: 1, light: 4.6, heavy: 6 },
    antiAir: 1,
    vsShip: { attack: 0.5, defense: 1 },
    vsSub: { attack: 0.5, defense: 1 },
    vsBuilding: 0.4,
    cost: { goods: 300, metal: 500, money: 800, manpower: 500 },
    productionHours: 8 / 3,
    upkeepPerDay: { goods: 30, metal: 20, money: 60 },
  },
  antiAircraft: {
    id: "antiAircraft",
    description: "Cannoni contraerei: proteggono le armate vicine dagli aerei e, puntati in basso, fermano anche qualche corazzato.",
    building: "artilleryFactory",
    name: "Antiaerea",
    speedKmh: 18,
    sightKm: 15.5,
    hp: 11,
    armor: "soft",
    attack: { soft: 0.5, light: 0.8, heavy: 1.3 },
    defense: { soft: 1, light: 1.6, heavy: 2.6 },
    antiAir: 5.6,
    vsShip: { attack: 0.5, defense: 1 },
    vsSub: { attack: 0.5, defense: 1 },
    vsBuilding: 0.2,
    cost: { goods: 400, metal: 600, money: 900, manpower: 600 },
    productionHours: 10 / 3,
    upkeepPerDay: { goods: 30, metal: 30, money: 70 },
  },
  mobileAntiAir: {
    id: "mobileAntiAir",
    description: "Contraerea su camion o su scafo di carro (14/12/2026): segue le colonne motorizzate e corazzate. Più forte contro gli aerei della trainata (come nel riferimento), con una corazza leggera; ai livelli alti (Wirbelwind, Ostwind) è un mezzo versatile anche a terra.",
    building: "artilleryFactory",
    name: "Contraerea semovente",
    speedKmh: 32,
    sightKm: 15.5,
    hp: 20,
    armor: "light",
    attack: { soft: 1, light: 2.3, heavy: 1.3 },
    defense: { soft: 2, light: 4.6, heavy: 2.6 },
    antiAir: 9.6,
    vsShip: { attack: 1, defense: 2 },
    vsSub: { attack: 1, defense: 2 },
    vsBuilding: 0.4,
    cost: { goods: 500, metal: 800, oil: 200, money: 1200, manpower: 600 },
    productionHours: 12 / 3,
    upkeepPerDay: { goods: 20, metal: 40, oil: 40, money: 80 },
  },
  engineer: {
    id: "engineer",
    description: "Costruisce e distrugge ponti, fortificazioni, aeroporti e porti.",
    building: "barracks",
    name: "Genio",
    role: "engineer",
    speedKmh: 20,
    sightKm: 15,
    hp: 15,
    armor: "soft",
    attack: { soft: 1.5, light: 0.8, heavy: 0.4 },
    defense: { soft: 2.3, light: 1.1, heavy: 0.8 },
    antiAir: 0.4,
    vsShip: { attack: 0.3, defense: 0.5 },
    vsSub: { attack: 0.3, defense: 0.5 },
    vsBuilding: 1.5,
    cost: { goods: 400, metal: 300, money: 800, manpower: 600 },
    productionHours: 8 / 3,
    upkeepPerDay: { food: 40, goods: 30, money: 60 },
  },
  medic: {
    id: "medic",
    description: "Cura le unità ferite dell'armata e allestisce gli ospedali da campo.",
    building: "barracks",
    name: "Sanità",
    role: "medic",
    speedKmh: 20,
    sightKm: 10,
    hp: 12,
    armor: "soft",
    attack: { soft: 0.8, light: 0.4, heavy: 0 },
    defense: { soft: 1.5, light: 0.8, heavy: 0.4 },
    antiAir: 0,
    vsShip: { attack: 0, defense: 0 },
    vsSub: { attack: 0, defense: 0 },
    vsBuilding: 0,
    cost: { food: 300, goods: 300, money: 700, manpower: 600 },
    productionHours: 8 / 3,
    upkeepPerDay: { food: 50, goods: 20, money: 60 },
  },
};

/**
 * Le unità come le usa il gioco: gittata e vista allungate dalla scala di gioco (`SCALE.combatKm`), con i valori veri in
 * `realRangeKm` e `realSightKm` per le schede.
 */
export const UNIT_TYPES: Record<UnitTypeId, UnitType> = Object.fromEntries(
  Object.entries(BASE_UNIT_TYPES).map(([id, t]) => [
    id,
    { ...t, sightKm: gameKm(t.sightKm), realSightKm: t.sightKm, ...(t.rangeKm ? { rangeKm: gameKm(t.rangeKm), realRangeKm: t.rangeKm } : {}) },
  ]),
) as Record<UnitTypeId, UnitType>;

export const UNIT_TYPE_IDS = Object.keys(UNIT_TYPES) as UnitTypeId[];

/** Armate con cui ogni nazione inizia la partita, nella capitale e nelle altre città. */
export const STARTING_ARMIES: { capital: Partial<Record<UnitTypeId, number>>; city: Partial<Record<UnitTypeId, number>> } = {
  capital: { infantry: 3, artillery: 1 },
  city: { infantry: 2 },
};

/**
 * Livelli delle unità (6/12/2026, per la ricerca che verrà): ogni livello oltre il primo allunga l'arruolamento di
 * `timePerLevel` del tempo del livello 1, così al livello `max` si torna ai tempi di prima (tre volte tanto). I livelli
 * dell'edificio lo accorciano (`BUILDINGS.productionTimeCutPerLevel`).
 */
export const UNIT_LEVELS = { max: 5, timePerLevel: 0.5 } as const;

/** Ore per arruolare un'unità di livello `level` con un edificio di livello 1. */
export function productionHoursAt(baseHours: number, level = 1): number {
  return baseHours * (1 + UNIT_LEVELS.timePerLevel * (Math.min(UNIT_LEVELS.max, Math.max(1, level)) - 1));
}
