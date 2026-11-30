import type { ResourceId } from "../map/types.js";

// Edifici delle province e valori di partenza per il bilanciamento (vedi docs/game-design.md, §5).

export type BuildingId =
  | "barracks"
  | "tankFactory"
  | "artilleryFactory"
  | "aircraftFactory"
  | "shipyard"
  | "recruitmentOffice"
  | "propaganda"
  | "industry"
  | "syntheticFuel"
  | "fortifications"
  | "airfield"
  | "port";

export interface BuildingType {
  id: BuildingId;
  name: string;
  /** Cosa permette, in breve (per l'interfaccia). */
  description: string;
  /** "urban": solo nelle città; "any": in qualsiasi provincia. */
  where: "urban" | "any";
  /** Solo nelle province costiere. */
  coastal?: boolean;
  /** Lo costruisce il genio sul posto (lavoro di un'armata) invece della provincia. */
  byEngineers?: boolean;
  maxLevel: number;
  /** Costo del livello 1: il livello n costa n volte tanto. */
  cost: Partial<Record<ResourceId, number>>;
  /** Ore di gioco per il livello 1: il livello n ci mette n volte tanto (il genio divide per il proprio numero). */
  hours: number;
}

export const BUILDING_TYPES: Record<BuildingId, BuildingType> = {
  barracks: {
    id: "barracks",
    name: "Caserma",
    description: "Arruola fanteria, genio e sanità.",
    where: "urban",
    maxLevel: 3,
    cost: { goods: 1200, metal: 400, money: 1500 },
    hours: 12,
  },
  tankFactory: {
    id: "tankFactory",
    name: "Fabbrica di mezzi corazzati",
    description: "Costruisce carri e autoblindo, già con l'equipaggio.",
    where: "urban",
    maxLevel: 3,
    cost: { goods: 1500, metal: 1500, money: 2500 },
    hours: 24,
  },
  artilleryFactory: {
    id: "artilleryFactory",
    name: "Fabbrica di artiglieria",
    description: "Costruisce l'artiglieria.",
    where: "urban",
    maxLevel: 3,
    cost: { goods: 1500, metal: 1200, money: 2000 },
    hours: 18,
  },
  aircraftFactory: {
    id: "aircraftFactory",
    name: "Fabbrica aeronautica",
    description: "Costruisce gli aerei e fa da base per le squadriglie.",
    where: "urban",
    maxLevel: 3,
    cost: { goods: 2000, metal: 1500, oil: 500, money: 3000 },
    hours: 24,
  },
  shipyard: {
    id: "shipyard",
    name: "Cantiere navale",
    description: "Costruisce le navi.",
    // In ogni provincia sul mare, non solo nelle città (deciso il 19/11/2026).
    where: "any",
    coastal: true,
    maxLevel: 3,
    cost: { goods: 2000, metal: 2000, money: 3000 },
    hours: 24,
  },
  recruitmentOffice: {
    id: "recruitmentOffice",
    name: "Ufficio di reclutamento",
    description: "Più manodopera dalla provincia.",
    where: "any",
    maxLevel: 3,
    cost: { goods: 800, money: 1500 },
    hours: 12,
  },
  propaganda: {
    id: "propaganda",
    name: "Ufficio di propaganda",
    description: "Morale più alto nella provincia: alza l'obiettivo e compensa una parte dei malus.",
    where: "any",
    maxLevel: 3,
    cost: { goods: 500, money: 1000 },
    hours: 3,
  },
  industry: {
    id: "industry",
    name: "Industria",
    description: "Più produzione di tutto ciò che la provincia produce: risorsa principale (anche il petrolio) e denaro.",
    where: "any",
    maxLevel: 3,
    cost: { goods: 1500, metal: 800, money: 2000 },
    hours: 18,
  },
  syntheticFuel: {
    id: "syntheticFuel",
    name: "Impianto di carburante sintetico",
    description: "Trasforma metallo (carbone) in petrolio: costoso e poco efficiente, ma non dipende da pozzi né da importazioni.",
    where: "urban",
    maxLevel: 3,
    cost: { goods: 2000, metal: 2500, money: 3500 },
    hours: 36,
  },
  fortifications: {
    id: "fortifications",
    name: "Fortificazioni",
    description: "Meno danni alle tue armate che difendono nella provincia.",
    where: "any",
    byEngineers: true,
    maxLevel: 3,
    cost: { goods: 800, metal: 600, money: 800 },
    hours: 8,
  },
  airfield: {
    id: "airfield",
    name: "Aeroporto",
    description: "Base per decollo e atterraggio degli aerei: ogni livello accorcia rifornimento e riparazioni.",
    where: "any",
    byEngineers: true,
    maxLevel: 3,
    cost: { goods: 1000, metal: 500, oil: 300, money: 1200 },
    hours: 12,
  },
  port: {
    id: "port",
    name: "Porto",
    description: "Imbarco e sbarco delle truppe (in arrivo con la marina).",
    where: "any",
    coastal: true,
    byEngineers: true,
    maxLevel: 1,
    cost: { goods: 1500, metal: 800, money: 1500 },
    hours: 16,
  },
};

export const BUILDING_IDS = Object.keys(BUILDING_TYPES) as BuildingId[];

export const BUILDINGS = {
  /** Ogni livello oltre il primo riduce di questa frazione i tempi di arruolamento nella provincia. */
  productionTimeCutPerLevel: 0.15,
  /** Industria: + produzione di tutto ciò che la provincia produce (risorsa principale e denaro; la manodopera no) per livello. */
  industryBonusPerLevel: 0.25,
  /** Ufficio di reclutamento: + manodopera per livello. */
  recruitmentBonusPerLevel: 0.25,
  /** Carburante sintetico: metallo consumato e petrolio prodotto al giorno, per livello. */
  syntheticMetalPerLevel: 500,
  syntheticOilPerLevel: 250,
  /** Fortificazioni: danno subito in meno, per livello, da chi difende nella provincia. */
  fortDefensePerLevel: 0.15,
  /**
   * Danni agli edifici (deciso il 19/11/2026, dal wiki del riferimento): ogni livello ha questi punti vita. La condizione
   * (0–1) riduce l'effetto in proporzione; a zero l'edificio perde un livello e la condizione torna piena.
   */
  hpPerLevel: 20,
  /** Gli edifici si colpiscono combattendo, bombardando o sparando entro questa distanza dal centro della provincia. */
  damageNearKm: 5,
  /** Riparazione (solo con il tasto Ripara): costo e tempo come frazione del livello attuale, per la parte danneggiata. */
  repairCostFraction: 0.5,
  repairTimeFraction: 0.5,
  /** Livelli persi da ogni edificio quando la provincia cambia padrone (conquista o rivolta). */
  conquestLevelLoss: 1,
} as const;

/** Edifici con cui iniziano le città. */
export const STARTING_BUILDINGS: {
  capital: Partial<Record<BuildingId, number>>;
  city: Partial<Record<BuildingId, number>>;
} = {
  capital: { barracks: 2, tankFactory: 1, artilleryFactory: 1 },
  city: { barracks: 1 },
};
