import { gameKm } from "./scale.js";
import type { ResourceId } from "../map/types.js";
import type { ArmorClass, AttackDefense } from "./units.js";

// Marina: tipi di nave (vedi docs/game-design.md, §8 "Marina").
// Velocità di crociera (non la massima): una traversata da Odessa a Londra dura circa 9 giorni, come allora.
// I valori di combattimento sono di partenza e conteranno dal passo 3 (combattimento navale).

export type ShipTypeId = "submarine" | "destroyer" | "cruiser" | "battleship" | "carrier";

export interface ShipType {
  id: ShipTypeId;
  name: string;
  /** Edificio della città che la costruisce. */
  building: "shipyard";
  description: string;
  /** Velocità di crociera in km/h di gioco. */
  speedKmh: number;
  /** Vista: vede navi e armate entro questa distanza. */
  sightKm: number;
  hp: number;
  /** Contro le navi di superficie e contro i sottomarini. */
  vsShip: AttackDefense;
  vsSub: AttackDefense;
  /** Contraerea: danno agli aerei che attaccano la flotta. */
  antiAir: number;
  /** Tiro contro la costa (armate a terra entro la gittata), per classe di armatura. Tutti 0 = nessuno. */
  shore: Record<ArmorClass, number>;
  /** Danno agli edifici sulla costa (arriverà con i bombardamenti; 0 = nessuno). */
  vsBuilding: number;
  /** Gittata dei cannoni in km (0 = solo da vicino, come i siluri). */
  rangeKm: number;
  cost: Partial<Record<ResourceId, number>>;
  /** Ore di gioco per costruirla in una città con il cantiere navale. */
  productionHours: number;
  upkeepPerDay: Partial<Record<ResourceId, number>>;
  /** Scopre i sottomarini nemici entro questa distanza (sonar e cariche di profondità). */
  subDetectKm?: number;
  /** Valori veri per le schede (il gioco usa quelli allungati dalla scala di gioco). */
  realSightKm?: number;
  realRangeKm?: number;
  realSubDetectKm?: number;
  /** Solo portaerei: quanti aerei può ospitare (squadriglie con base sulla nave). */
  aircraftCapacity?: number;
}

const BASE_SHIP_TYPES: Record<ShipTypeId, ShipType> = {
  submarine: {
    id: "submarine",
    name: "Sottomarino",
    building: "shipyard",
    description: "Invisibile in immersione: lo scoprono solo i cacciatorpediniere vicini e gli aerei, oppure quando attacca. Affonda le navi e i convogli e taglia le importazioni via mare. Come i Type VII e i classe Ščuka.",
    speedKmh: 25,
    sightKm: 17.5,
    hp: 18,
    vsShip: { attack: 6.5, defense: 6.5 },
    vsSub: { attack: 3, defense: 3 },
    antiAir: 1,
    shore: { soft: 1, light: 1, heavy: 1 },
    vsBuilding: 0,
    rangeKm: 0,
    cost: { goods: 800, metal: 1800, oil: 600, money: 2500, manpower: 600 },
    productionHours: 4,
    upkeepPerDay: { metal: 60, oil: 80, money: 120 },
  },
  destroyer: {
    id: "destroyer",
    name: "Cacciatorpediniere",
    building: "shipyard",
    description: "Nave veloce di scorta: scopre i sottomarini entro 15 km, dà loro la caccia e protegge i convogli. Come i classe Tribal e i Z1.",
    speedKmh: 40,
    sightKm: 25,
    hp: 27,
    vsShip: { attack: 2.5, defense: 2.5 },
    vsSub: { attack: 7.5, defense: 7.5 },
    subDetectKm: 15,
    antiAir: 2,
    shore: { soft: 0.5, light: 0.5, heavy: 0.5 },
    vsBuilding: 0,
    rangeKm: 12,
    cost: { goods: 800, metal: 2000, oil: 800, money: 2800, manpower: 800 },
    productionHours: 4,
    upkeepPerDay: { metal: 70, oil: 120, money: 140 },
  },
  cruiser: {
    id: "cruiser",
    name: "Incrociatore",
    building: "shipyard",
    description: "Cannoni medi e buona velocità: caccia le navi leggere, scorta le flotte e appoggia gli sbarchi. Come i classe Town e il Kirov.",
    speedKmh: 35,
    sightKm: 30,
    hp: 32,
    vsShip: { attack: 4, defense: 4 },
    vsSub: { attack: 2.3, defense: 2.3 },
    antiAir: 6,
    shore: { soft: 1.5, light: 1.5, heavy: 1.5 },
    vsBuilding: 1.5,
    rangeKm: 20,
    cost: { goods: 1500, metal: 4000, oil: 1500, money: 5000, manpower: 1500 },
    productionHours: 6,
    upkeepPerDay: { metal: 120, oil: 220, money: 250 },
  },
  battleship: {
    id: "battleship",
    name: "Nave da battaglia",
    building: "shipyard",
    description: "Grandi cannoni contro le navi nemiche e le difese costiere; lenta e costosissima. Come la King George V e la Bismarck.",
    speedKmh: 30,
    sightKm: 30,
    hp: 50,
    vsShip: { attack: 8.3, defense: 8.3 },
    vsSub: { attack: 1.7, defense: 1.7 },
    antiAir: 1.7,
    shore: { soft: 3.3, light: 3.3, heavy: 3.3 },
    vsBuilding: 3.3,
    rangeKm: 30,
    cost: { goods: 3000, metal: 9000, oil: 3000, money: 10000, manpower: 3000 },
    productionHours: 8,
    upkeepPerDay: { metal: 250, oil: 450, money: 500 },
  },
  carrier: {
    id: "carrier",
    name: "Portaerei",
    building: "shipyard",
    description: "Porta caccia e bombardieri in mare aperto: i suoi aerei vedono e colpiscono lontano. Come l'Ark Royal.",
    speedKmh: 32,
    sightKm: 40,
    hp: 45,
    vsShip: { attack: 2, defense: 2 },
    vsSub: { attack: 1.5, defense: 1.5 },
    antiAir: 2,
    shore: { soft: 1, light: 1, heavy: 1 },
    vsBuilding: 0,
    rangeKm: 0,
    cost: { goods: 3000, metal: 7000, oil: 2500, money: 9000, manpower: 2500 },
    productionHours: 10,
    upkeepPerDay: { metal: 200, oil: 400, money: 450 },
    aircraftCapacity: 8,
  },
};

/** Le navi come le usa il gioco: gittata, vista e scoperta dei sottomarini allungate dalla scala di gioco (`SCALE.combatKm`). */
export const SHIP_TYPES: Record<ShipTypeId, ShipType> = Object.fromEntries(
  Object.entries(BASE_SHIP_TYPES).map(([id, t]) => [
    id,
    {
      ...t,
      sightKm: gameKm(t.sightKm),
      rangeKm: gameKm(t.rangeKm),
      realSightKm: t.sightKm,
      realRangeKm: t.rangeKm,
      ...(t.subDetectKm ? { subDetectKm: gameKm(t.subDetectKm), realSubDetectKm: t.subDetectKm } : {}),
    },
  ]),
) as Record<ShipTypeId, ShipType>;

export const SHIP_TYPE_IDS = Object.keys(SHIP_TYPES) as ShipTypeId[];

export function isShipType(id: string): id is ShipTypeId {
  return id in SHIP_TYPES;
}

export const NAVAL = {
  /** Riparazione per tick (frazione dei punti vita massimi) di una flotta ormeggiata in un porto proprio e non sotto il fuoco. */
  repairPerTick: 0.03,
  /** Una nuova notizia di battaglia navale tra le stesse due nazioni solo se in mare non si combatteva da più di questi minuti. */
  battleNewsGapMinutes: 120,
  /** Un sottomarino che attacca si scopre: resta visibile al nemico per questi minuti. */
  subRevealMinutes: 60,
  /** Trasporti delle truppe: velocità, imbarco e sbarco (più rapidi dove c'è un porto o un cantiere navale). */
  transportKmh: 25,
  boardMinutes: 180,
  boardPortMinutes: 120,
  landMinutes: 240,
  landPortMinutes: 120,
  /** Lo sbarco si cerca entro questo numero di celle (0,1°) dalla meta. */
  landingSearchCells: 40,
} as const;

/** Convogli mercantili e blocco navale (docs/game-design.md, §8 "Marina", passo 6). */
export const CONVOY = {
  /** Velocità dei mercantili (circa 10 nodi). */
  kmh: 20,
  /** Vista della scorta del convoglio. */
  sightKm: 10,
  /** Punti vita per ogni 1.000 di carico (almeno `minHp`): un convoglio grande regge di più. */
  hpPer1000: 4,
  minHp: 10,
  /** Ogni giorno a mezzanotte parte un convoglio per ogni nazione con importazioni via mare. */
  departEveryMinutes: 1440,
  /**
   * Il convoglio arriva sempre entro questi minuti di gioco dalla partenza (1/12/2026): sulle rotte lunghe va più veloce
   * di `kmh`, così le importazioni arrivano ogni giorno qualunque sia la distanza.
   */
  maxMinutes: 20 * 60,
  /** Nolo: parte del valore del carico pagata in più ogni 1.000 km di rotta (le rotte lunghe costano di più). */
  freightPer1000Km: 0.03,
  /**
   * Rischio nella scelta della rotta: per ogni nave (sottomarini compresi) o squadriglia di chi è in guerra con la nazione
   * che può raggiungere la rotta (navi entro `riskKm`, aerei entro il raggio d'azione dalla base) conta come perdere questa
   * parte del carico, fino a tutto.
   */
  riskPerShip: 0.1,
  riskPerSquadron: 0.05,
  riskKm: 50,
  /** Pedaggio massimo che chi controlla uno stretto può chiedere (parte del carico). */
  maxToll: 0.5,
  /**
   * Controllo degli stretti con la flotta: almeno `straitFleetMinShips` navi (anche sottomarini) entro `straitFleetKm`
   * dallo stretto e nessuna nave di chi ha la riva o dei suoi alleati: comanda la flotta al posto della riva.
   */
  straitFleetMinShips: 2,
  straitFleetKm: 25,
  /** Navi di superficie nemiche (o di chi ha messo l'embargo) che servono in una zona di mare per bloccarne i porti. */
  blockadeMinShips: 2,
} as const;
