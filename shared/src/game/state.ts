import type { AircraftTypeId, ProducibleId } from "../data/air.js";
import type { BuildingId } from "../data/buildings.js";
import type { ShipTypeId } from "../data/naval.js";
import type { UnitTypeId } from "../data/units.js";
import type { LngLat, MainResourceId, NationId, ProvinceId, ResourceId } from "../map/types.js";

export type ResourceAmounts = Record<ResourceId, number>;

export interface ProvinceState {
  owner: NationId;
  /** Morale 0–100: moltiplica la produzione. */
  morale: number;
  /** Pozzi di petrolio sabotati: non producono finché il genio non li ripara. */
  wellsSabotaged?: boolean;
  /**
   * Partita fiction (`game/fiction.ts`): risorsa principale e produzione di base al giorno (prima di edifici, morale e
   * province conquistate) al posto di quelle della mappa. Segue la provincia quando cambia padrone.
   */
  fiction?: { resource: MainResourceId | null; base: Partial<ResourceAmounts> };
}

export interface NationState {
  stock: ResourceAmounts;
  /** Contratti con il mercato estero: quanto comprare al giorno, per risorsa (si paga a ogni tick). */
  imports?: Partial<Record<ResourceId, number>>;
  /** Nazioni sotto embargo da parte di questa: niente scambi in borsa e niente importazioni attraverso di loro. */
  embargo?: NationId[];
  /** Ricerca (`game/research.ts`): assente = tutte le linee al livello 1, nessuna ricerca in corso. */
  research?: NationResearch;
}

/** Ricerca di una nazione. */
export interface NationResearch {
  /** Livello raggiunto da ogni linea (assente = 1). */
  levels: Partial<Record<ProducibleId, number>>;
  /** Ricerche in corso (al massimo `RESEARCH.slots`). */
  active: ResearchProject[];
}

export interface ResearchProject {
  line: ProducibleId;
  /** Livello che la linea avrà a fine ricerca. */
  level: number;
  startedAt: number;
  finishesAt: number;
  /** Risorse pagate (restituite se si annulla). */
  cost: Partial<Record<ResourceId, number>>;
}

export type ArmyId = string;

export interface Unit {
  id: string;
  /** Livello dell'unità (ricerca, `data/research.ts`); assente = 1. */
  level?: number;
  type: UnitTypeId;
  hp: number;
}

/**
 * Marcia in corso: l'armata passa per `points[i]` al minuto `times[i]`.
 * `points[0]` è il punto di partenza, l'ultimo è la destinazione; tra due punti
 * consecutivi si muove in linea retta a velocità costante.
 */
export interface ArmyMove {
  points: LngLat[];
  times: number[];
  /** Per ogni tratto: true se su strada o ferrovia (serve al disegno). */
  onRoad: boolean[];
  /**
   * Per ogni tratto: velocità del treno in km/h, 0 se non è in treno.
   * Salita e discesa sono soste in treno (tratti di lunghezza zero).
   */
  rail: number[];
  /** Per ogni tratto: moltiplicatore della velocità dovuto al terreno (assente nei salvataggi vecchi = 1). */
  terrain?: number[];
  /** Per ogni tratto: true se è in traghetto attraverso uno stretto (assente = mai). */
  sea?: boolean[];
  /** Per ogni tratto: minuti della sosta se è un guado (un tratto di lunghezza zero), altrimenti 0 (assente = mai). */
  waits?: number[];
  /** Per ogni tratto: true se la sosta è la costruzione di un ponte di barche, che resta alla fine (assente = mai). */
  builds?: boolean[];
}

/** Percorso senza orari (una marcia sospesa o da ricalcolare). */
export interface RouteLeg {
  points: LngLat[];
  onRoad: boolean[];
  rail: number[];
  /** Per ogni tratto: moltiplicatore della velocità dovuto al terreno (assente nei salvataggi vecchi = 1). */
  terrain?: number[];
  /** Per ogni tratto: true se è in traghetto (assente = mai). */
  sea?: boolean[];
  /** Per ogni tratto: minuti di sosta prima di percorrerlo (un guado; assente = nessuna). */
  waits?: number[];
}

export interface Army {
  id: ArmyId;
  owner: NationId;
  units: Unit[];
  /** Dove si trova l'armata ferma, o da dove è partita la marcia in corso. */
  position: LngLat;
  move: ArmyMove | null;
  /**
   * L'armata è andata all'assalto: è stata fermata dal contatto col nemico mentre marciava.
   * Combatte con i valori offensivi finché ha nemici a portata (o finché marcia).
   */
  attacking: boolean;
  /**
   * Resto della marcia interrotta dal contatto col nemico: finito il combattimento
   * l'armata riprende da sola. Un nuovo ordine lo cancella.
   */
  halted: RouteLeg | null;
  /**
   * Ordine di marcia: true = "Attacca" (al contatto va all'assalto),
   * false = "Muovi" (al contatto si ferma e si difende).
   */
  assault: boolean;
  /** Il giocatore ha scelto di usare il treno per questa marcia (dove conviene). */
  useRail: boolean;
  /** Il giocatore ha scelto di passare i fiumi senza ponte a guado (invece di girare intorno). */
  ford?: boolean;
  /** Il giocatore ha scelto di far saltare i ponti (e i ponti di barche) appena passati. */
  blowBridges?: boolean;
  /** Il genio costruisce un ponte di barche dove il fiume non ha ponte: minuti per ognuno (scelta del giocatore). */
  buildPontoons?: number;
  /**
   * Controllo del fuoco delle unità con gittata (artiglieria), come nel gioco di riferimento: "hold" non spara da
   * lontano, "return" solo se nell'ultima ora è stata colpita, "free" (di partenza) al nemico più vicino a portata,
   * "offensive" anche fermando la marcia quando un nemico entra a portata (poi la riprende).
   */
  fire?: FireMode;
  /** Ultimo minuto in cui è stata colpita (combattimento o tiro a distanza): serve a "rispondi al fuoco". */
  lastHitAt?: number;
  /** Marcia forzata: più veloce, ma le unità perdono vita mentre marciano (`MOVEMENT.forcedMarch*`). */
  forced?: boolean;
  /** Partenza ritardata ("Ritarda"): l'armata resta ferma e parte all'ora indicata verso `target`. */
  departure: { at: number; target: LngLat } | null;
  /**
   * Tappe scelte dal giocatore ("Aggiungi tappa"), in ordine, prima della meta: la marcia passa da lì.
   * Restano tutte finché c'è la marcia; quelle già passate si riconoscono dalla marcia (`remainingVia`).
   */
  via?: LngLat[] | null;
  /** Lavoro in corso (l'armata è ferma): un nuovo ordine di marcia lo interrompe. */
  task: ArmyTask | null;
  /** Minuto in cui si è fermata l'ultima volta (assente = ferma da sempre): conta per la messa in batteria dell'artiglieria. */
  settledAt?: number;
  /** Marcia oltre il mare: arrivata al porto d'imbarco l'armata diventa un trasporto (vedi `Transport`). */
  seaPlan?: SeaPlan | null;
}

/** Controllo del fuoco: non sparare, rispondi al fuoco, fuoco a volontà, offensiva. */
export type FireMode = "hold" | "return" | "free" | "offensive";

/** Piano di un viaggio per mare di un'armata. */
export interface SeaPlan {
  /** Provincia del porto d'imbarco (l'armata ci arriva a piedi o in treno). */
  embark: ProvinceId;
  /** Dove il trasporto arriva dal mare (una cella di mare accanto alla costa) e dove l'armata mette piede a terra. */
  landAt: LngLat;
  landPoint: LngLat;
  /** Meta finale, da raggiungere a piedi dopo lo sbarco. */
  target: LngLat;
  /**
   * La meta è un punto di mare (10/12/2026, come nel gioco di riferimento): il trasporto ci arriva e resta in mare in
   * attesa di ordini (fase "afloat"), senza sbarcare; `landAt`, `landPoint` e `target` sono quel punto.
   */
  atSea?: boolean;
}

/** Armata imbarcata: il trasporto è una flotta senza navi da guerra che porta l'armata. */
export interface Transport extends SeaPlan {
  army: Army;
  /** Imbarco nel porto, navigazione, in mare in attesa di ordini (`atSea`), sbarco. */
  phase: "boarding" | "sailing" | "afloat" | "landing";
  /** Fine dell'imbarco o dello sbarco. */
  until: number;
}

/** Convoglio mercantile: porta le importazioni via mare da una porta sull'oceano a un porto della nazione. */
export interface Convoy {
  /** Carico alla partenza (quello che arriva è in proporzione ai punti vita rimasti). */
  cargo: Partial<ResourceAmounts>;
  hp: number;
  maxHp: number;
  /** Porto di destinazione. */
  to: ProvinceId;
  /** Porta da cui è entrato (id di `nav.sea.gates`). */
  gate: string;
  /** Stretti ancora da passare (id di `nav.sea.straits`) con il minuto del passaggio: lì si paga il pedaggio o si perde il carico. */
  straits?: { strait: string; time: number }[];
}

/** Regola di chi controlla uno stretto verso i convogli di una nazione (assente = passaggio libero). */
export type StraitPolicy = { mode: "toll"; rate: number } | { mode: "seize" };

export type SquadronId = string;

/** Aereo di una squadriglia. */
export interface Aircraft {
  id: string;
  /** Livello dell'unità (ricerca, `data/research.ts`); assente = 1. */
  level?: number;
  type: AircraftTypeId;
  hp: number;
}

/** Volo in corso: in linea retta da `from` a `to`, a velocità costante. */
export interface Flight {
  from: LngLat;
  to: LngLat;
  /** Base d'arrivo; null nel tratto verso il bersaglio di un attacco. */
  base: ProvinceId | null;
  departAt: number;
  arriveAt: number;
  /** Portata che resterà all'arrivo (serve se la base d'arrivo non c'è più e bisogna ripiegare altrove). */
  fuelKm: number;
}

/**
 * Squadriglia: aerei che volano insieme (anche di tipi diversi: va alla velocità del più lento e ha la portata più corta).
 * A terra sta in una base: una provincia con l'aeroporto o una città con la fabbrica aeronautica, propria o di un alleato.
 */
export interface Squadron {
  id: SquadronId;
  owner: NationId;
  aircraft: Aircraft[];
  /** Base dove si trova a terra, o da cui è decollata. */
  base: ProvinceId;
  flight: Flight | null;
  /** A terra: pronta a decollare da questo minuto (fine del rifornimento). */
  readyAt: number;
  /** Attacco ordinato e non ancora concluso. */
  mission: StrikeMission | null;
  /**
   * Pattuglia (19/11/2026): vola sul punto e ci gira intorno (`AIR.patrolRadiusKm`) per `AIR.patrolMinutes`, poi rientra.
   * Attacca da sola gli aerei nemici che passano nel cerchio (una volta ciascuno) e la prima armata nemica dentro (poi
   * rientra). `since`: minuto d'inizio del giro sul punto (null mentre ci va).
   */
  patrol?: { at: LngLat; since: number | null; fought: SquadronId[] } | null;
  /**
   * Trasferimento oltre la portata (19/11/2026, `airTransfer.ts`): basi dove fare scalo (in ordine, dopo il volo in corso)
   * e, se non ci si arriva in volo, la base da raggiungere poi a terra come convoglio.
   */
  transfer?: { hops: ProvinceId[]; road: ProvinceId | null } | null;
  /** Convoglio a terra verso la base `to`: gli aerei viaggiano su strada (anche in treno), indifesi. */
  road?: { move: ArmyMove; to: ProvinceId } | null;
}

/** Attacco a un'armata nemica, ordinato dal giocatore. */
export interface StrikeMission {
  target: ArmyId;
  /** Punto da cui si misura il raggio d'azione: la base di decollo per l'attacco (o dove era la squadriglia, se l'ordine è arrivato in volo). */
  anchor: LngLat;
  /** Il bersaglio si insegue finché resta entro questa distanza da `anchor`. */
  radiusKm: number;
  /** Basi dove fare scalo (con rifornimento) prima di decollare per l'attacco, in ordine. */
  via: ProvinceId[];
}

export type FleetId = string;

export interface Ship {
  id: string;
  /** Livello dell'unità (ricerca, `data/research.ts`); assente = 1. */
  level?: number;
  type: ShipTypeId;
  hp: number;
}

/** Navigazione in corso: la flotta passa per `points[i]` al minuto `times[i]`, in linea retta tra due punti. */
export interface Voyage {
  points: LngLat[];
  times: number[];
}

/** Flotta: navi che navigano insieme, alla velocità della più lenta. */
export interface Fleet {
  id: FleetId;
  owner: NationId;
  ships: Ship[];
  /** Dove si trova ferma, o da dove è partita la navigazione in corso. */
  position: LngLat;
  voyage: Voyage | null;
  /** Trasporto delle truppe (allora `ships` è vuoto): si muove da solo, imbarco → navigazione → sbarco. */
  transport?: Transport;
  /** Convoglio mercantile (allora `ships` è vuoto): naviga da solo fino al suo porto e consegna il carico. */
  convoy?: Convoy;
  /** Solo sottomarini: dopo un attacco restano visibili al nemico fino a questo minuto. */
  revealedUntil?: number;
  /** Provincia del porto dove è ormeggiata (all'approdo di una provincia propria o alleata); null in mare o in viaggio. */
  port: ProvinceId | null;
}

/** Lavori sul campo. */
export type WorkType =
  | "demolish"
  | "repair"
  | "pontoon"
  | "hospital"
  | "fortify"
  | "airfield"
  | "port"
  | "sabotageWells"
  | "repairWells";

/** Su cosa si lavora: un ponte, un ponte di barche, un passaggio sul fiume (tra due celle) o il punto dov'è l'armata. */
export type WorkTarget =
  | { kind: "bridge"; id: string; at: LngLat }
  | { kind: "pontoon"; id: string; at: LngLat }
  | { kind: "river"; cells: [number, number]; at: LngLat; river: string | null }
  | { kind: "here"; at: LngLat }
  | { kind: "province"; id: ProvinceId; at: LngLat };

export interface ArmyTask {
  work: WorkType;
  target: WorkTarget;
  startedAt: number;
  finishesAt: number;
  /** Risorse pagate all'inizio (restituite se il lavoro viene interrotto). */
  cost?: Partial<Record<ResourceId, number>>;
}

/** Livelli degli edifici di una provincia (assente = non c'è). */
export type ProvinceBuildings = Partial<Record<BuildingId, number>>;

/** Edificio in costruzione in una provincia (una costruzione alla volta). */
export interface Construction {
  building: BuildingId;
  /** Livello che avrà a fine lavori. */
  level: number;
  startedAt: number;
  finishesAt: number;
  /** Risorse pagate (restituite se si annulla). */
  cost: Partial<Record<ResourceId, number>>;
  /** Riparazione: a fine lavori la condizione torna piena (il livello resta). */
  repair?: boolean;
}

/** Ponte di barche: riapre il passaggio sul fiume tra due celle. Lo può usare chiunque. */
export interface Pontoon {
  id: string;
  /** Chi l'ha costruito. */
  owner: NationId;
  cells: [number, number];
  at: LngLat;
  river: string | null;
}

/** Ospedale da campo: le armate della stessa nazione ferme nel raggio guariscono più in fretta. */
export interface FieldHospital {
  id: string;
  owner: NationId;
  at: LngLat;
}

/** Accordi tra due nazioni in pace, che una delle due può revocare quando vuole. */
export type AgreementKind = "passage" | "sharedVision" | "alliance";

/** Cosa si può proporre a un'altra nazione (la guerra si dichiara, l'embargo si decide da soli). */
export type ProposalKind = "peace" | "truce" | AgreementKind;

/** Rapporti tra due nazioni. Senza nessuna voce: pace, nessun accordo. */
export interface Relation {
  war: boolean;
  /** Minuto d'inizio della guerra in corso. */
  warSince?: number;
  /** Tregua in corso: niente combattimenti fino a questo minuto, poi la guerra riprende. */
  truceUntil?: number;
  /**
   * Dopo una pace o una tregua: fino a questo minuto le armate rimaste nel territorio dell'altro
   * possono muoversi (per ritirarsi) senza far ripartire la guerra.
   */
  withdrawUntil?: number;
  /** Diritto di passaggio reciproco. */
  passage: boolean;
  /** Visione condivisa della mappa. */
  sharedVision: boolean;
  /** Alleanza: passaggio e visione condivisa insieme. */
  alliance?: boolean;
  /** Ultimo tick con un combattimento navale tra le due nazioni (per dare la notizia solo all'inizio di una battaglia). */
  navalCombatAt?: number;
}

/** Proposta diplomatica di `from` a `to`. */
export interface Proposal {
  id: string;
  from: NationId;
  to: NationId;
  kind: ProposalKind;
  time: number;
  expiresAt: number;
  status: "pending" | "accepted" | "rejected" | "expired" | "withdrawn";
  /** Quando è stata chiusa. */
  closedAt?: number;
}

/** Messaggio nella chat tra due nazioni. */
export interface ChatMessage {
  time: number;
  from: NationId;
  text: string;
}

/** Ordine aperto nella borsa degli scambi: le risorse (o il denaro) sono già accantonate. */
export interface MarketOrder {
  id: string;
  nation: NationId;
  side: "buy" | "sell";
  resource: MainResourceId;
  /** Quantità ancora da scambiare. */
  amount: number;
  /** Denaro per unità. */
  price: number;
  time: number;
}

/** Scambio concluso in borsa. */
export interface MarketTrade {
  time: number;
  resource: MainResourceId;
  amount: number;
  price: number;
  seller: NationId;
  buyer: NationId;
}

/** Fatti da raccontare al giocatore (registro della partita). */
export type GameEvent =
  | { time: number; type: "war"; by: NationId; against: NationId }
  /** Pace o tregua firmata, accordo stretto. */
  | { time: number; type: "agreement"; kind: ProposalKind; nations: [NationId, NationId] }
  /** Accordo revocato da `by`. */
  | { time: number; type: "revoked"; kind: AgreementKind; by: NationId; against: NationId }
  /** Fine della tregua: la guerra riprende. */
  | { time: number; type: "truceEnded"; nations: [NationId, NationId] }
  | { time: number; type: "embargo"; by: NationId; against: NationId; on: boolean }
  | { time: number; type: "battle"; at: LngLat; province: ProvinceId | null; nations: [NationId, NationId] }
  /** Battaglia navale tra flotte (o tra una flotta e le batterie della costa): `zone` è il nome della zona di mare. */
  | { time: number; type: "navalBattle"; at: LngLat; zone: string | null; nations: [NationId, NationId] }
  /** Un'armata è sbarcata (`provinceOwner`: di chi era la provincia in quel momento). */
  | { time: number; type: "landing"; owner: NationId; at: LngLat; province: ProvinceId | null; provinceOwner: NationId | null }
  | { time: number; type: "fleetDestroyed"; fleet: FleetId; owner: NationId; by: NationId; at: LngLat; zone: string | null }
  /** Convoglio affondato (by = null: perso perché non aveva più un porto dove arrivare). */
  | { time: number; type: "convoySunk"; owner: NationId; by: NationId | null; at: LngLat; zone: string | null; cargo: Partial<ResourceAmounts> }
  /** Convoglio di `owner` passato da uno stretto controllato da `by`: pedaggio (parte del carico) o sequestro (tutto). */
  | { time: number; type: "convoyToll"; owner: NationId; by: NationId; strait: string; rate: number; cargo: Partial<ResourceAmounts> }
  | { time: number; type: "convoySeized"; owner: NationId; by: NationId; strait: string; cargo: Partial<ResourceAmounts> }
  | { time: number; type: "conquest"; province: ProvinceId; from: NationId; to: NationId }
  /** La provincia si è ribellata ed è tornata alla nazione d'origine. */
  | { time: number; type: "revolt"; province: ProvinceId; from: NationId; to: NationId }
  /** `from` ha perso la propria capitale `province`, presa da `to` (morale.ts, `applyCapitalFall`). */
  | { time: number; type: "capitalFallen"; province: ProvinceId; from: NationId; to: NationId }
  /** Edificio completato (dalla provincia o dal genio). */
  | { time: number; type: "built"; by: NationId; province: ProvinceId; building: BuildingId; level: number }
  /** Ricerca completata: la linea `line` è arrivata al livello `level`. */
  | { time: number; type: "researched"; by: NationId; line: ProducibleId; level: number }
  | { time: number; type: "armyDestroyed"; owner: NationId; by: NationId; at: LngLat; province: ProvinceId | null }
  /** La partita è vinta: soglia di punti vittoria raggiunta, o ultima nazione giocabile con delle città. */
  | { time: number; type: "victory"; nation: NationId; points: number }
  /** Attacco aereo: aerei abbattuti dalla contraerea e unità perse dal bersaglio. */
  | {
      time: number;
      type: "airStrike";
      by: NationId;
      against: NationId;
      at: LngLat;
      province: ProvinceId | null;
      aircraftLost: number;
      unitsLost: number;
      /** La squadriglia è stata abbattuta tutta / l'armata è stata distrutta. */
      squadronDestroyed: boolean;
      armyDestroyed: boolean;
      /** Il bersaglio era una flotta: `unitsLost` sono navi affondate, `armyDestroyed` la flotta distrutta. */
      naval?: boolean;
    }
  /** Squadriglia senza una base raggiungibile dove atterrare. */
  | { time: number; type: "squadronLost"; owner: NationId; at: LngLat; province: ProvinceId | null }
  /** Combattimento tra aerei: la pattuglia di `by` intercetta la squadriglia di `against`. */
  | { time: number; type: "airBattle"; by: NationId; against: NationId; at: LngLat; lostBy: number; lostAgainst: number }
  | {
      time: number;
      type: "works";
      what:
        | "bridgeDestroyed"
        | "bridgeRepaired"
        | "pontoonBuilt"
        | "pontoonDestroyed"
        | "hospitalBuilt"
        | "hospitalLost"
        | "wellsSabotaged"
        | "wellsRepaired";
      /** Chi ha fatto il lavoro (per "hospitalLost": chi l'ha perso). */
      by: NationId;
      at: LngLat;
      province: ProvinceId | null;
      river: string | null;
    };

/**
 * Unità in produzione in una città. La coda è una sola, ma ogni edificio (caserma, fabbriche, cantiere) lavora
 * le sue unità una alla volta, in parallelo con gli altri (`startProductionLines`).
 */
export interface ProductionItem {
  /** Unità di terra, aereo (esce in una squadriglia) o nave (esce in una flotta nel porto della città). */
  unitType: ProducibleId;
  /** Livello con cui uscirà (quello ricercato quando è stata ordinata); assente = 1. */
  level?: number;
  durationMinutes: number;
  /** Solo per l'unità in lavorazione nel suo edificio: quando sarà pronta (null = in attesa). */
  finishesAt: number | null;
}

/**
 * Orologio della partita. Il tempo di gioco si misura in minuti dall'inizio:
 *   minuti = gameAnchor + (oraReale − realAnchor) × speed
 * Cambiando velocità si sposta l'ancora, così il tempo già trascorso non cambia.
 */
export interface GameClock {
  realAnchorMs: number;
  gameAnchorMinutes: number;
  speed: number;
}

export interface GameState {
  mapId: string;
  clock: GameClock;
  /** Minuti di gioco già elaborati. */
  time: number;
  playerNation: NationId;
  /** Tipo di partita: storica (di partenza, anche nei salvataggi vecchi) o fiction, tutti alla pari (`game/fiction.ts`). */
  mode?: "historic" | "fiction";
  /** Primo giorno del calendario, "AAAA-MM-GG" (dallo scenario della mappa; assente = `CALENDAR_START`, giugno 1933). */
  startDate?: string;
  /**
   * Vittoria (scelte di chi crea la partita): soglia in percentuale dei punti vittoria della mappa e nazioni giocabili
   * (le altre ai bot). Assente nei salvataggi vecchi: soglia di partenza, nessuna vittoria per "ultima rimasta".
   */
  victory?: { percent: number; playable: NationId[]; winner?: NationId | null; wonAt?: number };
  provinces: Record<ProvinceId, ProvinceState>;
  nations: Record<NationId, NationState>;
  armies: Record<ArmyId, Army>;
  squadrons: Record<SquadronId, Squadron>;
  fleets: Record<FleetId, Fleet>;
  /** Rapporti tra nazioni, per coppia (chiave di `pairKey`). */
  relations: Record<string, Relation>;
  /** Opinione di una nazione sull'altra (chiave `opinionKey`, "A>B" = A su B), da −100 a +100; assente = la base. */
  opinions?: Record<string, number>;
  /** Regole di chi controlla uno stretto (prima chiave) verso i convogli di un'altra nazione (seconda). */
  straitPolicies?: Record<NationId, Record<NationId, StraitPolicy>>;
  /** Proposte diplomatiche, dalla più vecchia (quelle chiuse restano come storico). */
  proposals: Proposal[];
  /** Chat tra nazioni, per coppia (chiave di `pairKey`). */
  chats: Record<string, ChatMessage[]>;
  /** Borsa degli scambi tra nazioni. */
  market: { orders: MarketOrder[]; trades: MarketTrade[] };
  /** Ponti distrutti (id di `nav.bridges`), in ordine. */
  destroyedBridges: string[];
  pontoons: Record<string, Pontoon>;
  hospitals: Record<string, FieldHospital>;
  /** Registro degli eventi, dal più vecchio al più recente. */
  events: GameEvent[];
  /** Code di arruolamento per provincia. */
  production: Record<ProvinceId, ProductionItem[]>;
  /** Edifici per provincia. */
  buildings: Record<ProvinceId, ProvinceBuildings>;
  /** Condizione (0–1) degli edifici danneggiati per provincia; assente = intatti (`buildings.ts`, `conditionOf`). */
  buildingCondition?: Record<ProvinceId, Partial<Record<BuildingId, number>>>;
  /** Costruzioni in corso per provincia. */
  construction: Record<ProvinceId, Construction>;
  /** Seme per gli eventi casuali (rivolte): stessa partita, stessi esiti. */
  seed: number;
  /** Contatore per gli identificativi di armate e unità (deterministici). */
  nextId: number;
}
