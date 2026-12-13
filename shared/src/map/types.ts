// Tipi della mappa di gioco. Sono condivisi tra lo script che genera la mappa,
// il server (regole) e il client (rendering).

export type NationId = string;
export type ProvinceId = string;

/** Coordinate geografiche [longitudine, latitudine] in gradi. */
export type LngLat = [number, number];

export type ProvinceType = "urban" | "rural";

export type Terrain = "plains" | "hills" | "mountains" | "forest" | "urban";

/** Risorse "principali": ogni provincia ne produce al massimo una. */
export type MainResourceId = "food" | "goods" | "metal" | "oil";

/** Tutte le risorse: le principali più denaro e manodopera, prodotte da ogni provincia. */
export type ResourceId = MainResourceId | "money" | "manpower";

export interface ProvinceNeighbor {
  id: ProvinceId;
  /** Distanza in km tra i centri delle due province. */
  distanceKm: number;
}

export interface Province {
  id: ProvinceId;
  name: string;
  /** Nazione proprietaria a inizio partita (le province iniziali sono "core"). */
  nation: NationId;
  type: ProvinceType;
  /** Nome della città, solo per le province urbane. */
  city?: string;
  isCapital: boolean;
  /** Ancora da assegnare: null nella bozza generata automaticamente. */
  terrain: Terrain | null;
  /** Risorsa principale prodotta; null per le province rurali che producono solo denaro e manodopera. */
  resource: MainResourceId | null;
  /** Popolazione stimata nel 1933, in migliaia di abitanti. */
  population: number;
  /** PIL pro capite della zona a fine anni '30 (dollari internazionali del 1990): misura quanto è sviluppata. */
  gdpPerCapita: number;
  /** Solo dove c'è un giacimento di petrolio: estrazione del 1938, in milioni di tonnellate all'anno. */
  oilMtPerYear?: number;
  /**
   * Produzione minima al giorno della risorsa principale (6/12/2026, mappa del mondo): le miniere vere in zone poco
   * abitate (Kiruna, Katanga, il rame cileno), che con la regola degli abitanti renderebbero quasi niente.
   */
  mainMinimum?: number;
  /** Centro della provincia, dove stazionano le guarnigioni. */
  center: LngLat;
  areaKm2: number;
  coastal: boolean;
  neighbors: ProvinceNeighbor[];
}

export interface Nation {
  id: NationId;
  name: string;
  color: string;
  capitalProvince: ProvinceId | null;
  /** Scorte di petrolio a inizio partita (al posto dei giorni di produzione, se di più). */
  oilReserve?: number;
  /** Petrolio al giorno delle concessioni all'estero, comprato a prezzo scontato (arriva via mare). */
  oilConcessionPerDay?: number;
}

/**
 * Collegamento tra due province confinanti (rete fissa, proposta: per ora solo disegnata; `links.json` di `build-links.ts`).
 * Segue la strada vera tra i due centri.
 */
export interface ProvinceLink {
  a: string;
  b: string;
  /** Lunghezza in km lungo il percorso. */
  km: number;
  /** Parte del percorso su strada o ferrovia (0–1); il resto è fuori strada (sterrato). */
  road: number;
  /** Il percorso esce dalle due province: tra loro non c'è un passaggio diretto. */
  detour: boolean;
  /** Punti della linea [lng, lat], dal centro di `a` a quello di `b`. */
  points: LngLat[];
  /** Per ogni tratto (points[i] → points[i+1]): true se è su strada o ferrovia, false se è sterrato. */
  onRoad?: boolean[];
  /** Ponti attraversati (id di `nav.bridges`): se uno è distrutto il collegamento è interrotto. */
  bridges?: string[];
  /** C'è una ferrovia tra le due province: si può prendere il treno. */
  rail?: boolean;
  /** Traghetto: il collegamento attraversa un tratto di mare (nome del passaggio, es. "Stretto di Messina"). */
  ferry?: string;
  /** Stretto attraversato dal traghetto (id di `nav.sea.straits`), se c'è: chiuso a chi è in guerra con le rive. */
  strait?: string;
  /** Per ogni tratto: true se è in mare (in traghetto). */
  sea?: boolean[];
  /** Km del percorso vero / km della linea (dritta): i tratti a terra durano quanto il percorso vero. Assente = 1. */
  stretch?: number;
  /**
   * Approdo di una provincia costiera (allora `b` è vuoto): dal centro a un punto della costa, l'ultimo della linea, dove
   * le armate si imbarcano e sbarcano. Le navi attraccano nella cella di mare lì davanti (`nav.sea.harbor`).
   */
  harbor?: boolean;
}

export interface MapData {
  id: string;
  name: string;
  /** Data storica dei confini (ISO, es. "1933-06-01"). */
  date: string;
  /** Proiezione per il disegno (assente = Lambert centrata sull'Europa); la cilindrica si srotola (mappa del mondo). */
  projection?: import("./projection.js").ProjectionSpec;
  nations: Nation[];
  provinces: Province[];
  /** Condizioni di partenza della partita storica (`game/scenario.ts`; il client lo legge da `scenario.json`). */
  scenario?: import("../game/scenario.js").Scenario;
}
