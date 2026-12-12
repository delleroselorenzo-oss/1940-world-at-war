import { AIRCRAFT_TYPES, type AircraftTypeId } from "../data/air.js";
import type { BuildingId } from "../data/buildings.js";
import { SHIP_TYPES, type ShipTypeId } from "../data/naval.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import { ECONOMY } from "../data/economy.js";
import { nationProductionPerDay } from "./economy.js";
import type { LngLat, MapData, NationId, Province } from "../map/types.js";
import type { NavData } from "../nav/types.js";
import { pairKey, relationOf } from "./diplomacy.js";
import { harborPoint } from "./navy.js";
import type { Army, Fleet, GameState, Relation, ResourceAmounts, Squadron } from "./state.js";

// Scenario di partenza della partita storica (6/12/2026, docs/mappa-mondo.md, "Condizioni di partenza"): le condizioni
// vere di una data (il 1° giugno 1939) sopra la mappa. La mappa dice di chi è ogni provincia d'origine; lo scenario chi
// la tiene il primo giorno (terre occupate), il morale, i rapporti, gli edifici, le armate e le scorte.
// Le province si scelgono senza i loro id (che cambiano quando si rigenera la mappa): per nome o città, per nazione
// d'origine, o con un poligono che ne contiene il centro.

/** Quali province: l'unione di quelle elencate, delle nazioni d'origine e di quelle col centro dentro l'area. */
export interface ProvinceSelector {
  /** Id, nome o città della provincia. */
  provinces?: string[];
  /** Tutte le province di queste nazioni d'origine. */
  nations?: NationId[];
  /** Poligono [lng, lat]: le province col centro dentro (con `nations`, solo quelle di quelle nazioni). */
  area?: LngLat[];
}

/** Terre occupate: le tiene `by`, restano della nazione d'origine (la rivolta gliele restituisce). */
export interface ScenarioOccupation extends ProvinceSelector {
  by: NationId;
  /** Morale di partenza (assente = quello di `morale`, o 100). */
  morale?: number;
}

export interface ScenarioMorale extends ProvinceSelector {
  morale: number;
}

export interface ScenarioRelation {
  a: NationId;
  b: NationId;
  war?: boolean;
  alliance?: boolean;
  passage?: boolean;
  sharedVision?: boolean;
}

/** Edifici: i livelli indicati sostituiscono quelli di partenza (gli altri edifici restano). */
export interface ScenarioBuildings extends ProvinceSelector {
  levels: Partial<Record<BuildingId, number>>;
}

/** Un'armata di partenza (scala del 6/12/2026: un'unità di fanteria = una divisione vera). */
export interface ScenarioArmy {
  nation: NationId;
  /** Dove: id, nome o città della provincia (il suo centro), oppure un punto; assente = la capitale. */
  at?: string | LngLat;
  units: Partial<Record<UnitTypeId, number>>;
}

/** Una flotta di partenza, con le navi vere (`Scenario.scale` dice quante navi vere fa una nave del gioco). */
export interface ScenarioFleet {
  nation: NationId;
  /** Il porto: id, nome o città di una provincia sul mare. */
  at: string;
  ships: Partial<Record<ShipTypeId, number>>;
}

/** Una squadriglia di partenza, con gli aerei veri; la base riceve l'aeroporto se non ce l'ha. */
export interface ScenarioSquadron {
  nation: NationId;
  at: string;
  aircraft: Partial<Record<AircraftTypeId, number>>;
}

/** Quanti mezzi veri fa un'unità del gioco (assente = uno a uno). */
export interface ScenarioScale {
  ships?: Partial<Record<ShipTypeId, number>>;
  aircraft?: number;
}

export interface Scenario {
  name: string;
  /** Primo giorno della partita, "AAAA-MM-GG" (calendario e capi). */
  date: string;
  note?: string;
  /** Nazioni giocabili di partenza (le altre si possono spuntare nella Nuova partita). */
  playable?: NationId[];
  occupations?: ScenarioOccupation[];
  /** Morale di partenza (in ordine: l'ultimo che tocca una provincia vince; le occupazioni col loro morale dopo). */
  morale?: ScenarioMorale[];
  relations?: ScenarioRelation[];
  buildings?: ScenarioBuildings[];
  /** Armate di partenza: una nazione che ne ha qui perde quelle di regola (capitale e città). */
  armies?: ScenarioArmy[];
  /**
   * Le nazioni senza armate qui: al posto di quelle di regola un presidio nella capitale, tante fanterie quante ne paga
   * `moneyShare` del denaro prodotto (al massimo `max`, anche nessuna), così le piccole nazioni non partono con un
   * esercito che non possono mantenere.
   */
  garrisons?: { moneyShare: number; max: number };
  fleets?: ScenarioFleet[];
  squadrons?: ScenarioSquadron[];
  scale?: ScenarioScale;
  /**
   * Divisioni più piccole del normale (6/12/2026: le italiane "binarie", tre quarti): le armate di quelle nazioni hanno
   * le unità moltiplicate per questo fattore (almeno una per voce).
   */
  armyScale?: Record<NationId, number>;
  /**
   * Riserve di petrolio in milioni di tonnellate (6/12/2026), convertite con la stessa scala della produzione dei
   * giacimenti (`ECONOMY.perDay.oilPerMt` al giorno per ogni milione di tonnellate all'anno).
   */
  oilReserveMt?: Record<NationId, number>;
  /** Scorte di partenza per nazione (sostituiscono quelle di regola, risorsa per risorsa). */
  stocks?: Record<NationId, Partial<ResourceAmounts>>;
}

/** Le province scelte da un selettore. Un nome che non c'è è un errore (lo scenario va corretto). */
export function selectProvinces(map: MapData, sel: ProvinceSelector): Province[] {
  const out = new Set<Province>();
  for (const key of sel.provinces ?? []) {
    const p = findProvince(map, key);
    if (!p) throw new Error(`Scenario: provincia sconosciuta "${key}"`);
    out.add(p);
  }
  const nations = sel.nations ? new Set(sel.nations) : null;
  for (const p of map.provinces) {
    if (sel.area) {
      if (inPolygon(p.center, sel.area) && (!nations || nations.has(p.nation))) out.add(p);
    } else if (nations?.has(p.nation)) out.add(p);
  }
  return [...out];
}

/** Per id, poi per città (Bari la città prima della regione somala che si chiama anche lei Bari), poi per nome. */
export function findProvince(map: MapData, key: string): Province | undefined {
  return map.provinces.find((p) => p.id === key) ?? map.provinces.find((p) => p.city === key) ?? map.provinces.find((p) => p.name === key);
}

/** Petrolio del gioco per un milione di tonnellate in magazzino: un anno della produzione di un giacimento da 1 Mt. */
export function oilPerMtStock(): number {
  return ECONOMY.perDay.oilPerMt * 365;
}

/** Quante unità del gioco fanno `real` mezzi veri a `per` per unità: almeno una se ce n'è almeno uno. */
export function scaledCount(real: number, per = 1): number {
  return real <= 0 ? 0 : Math.max(1, Math.round(real / per));
}

/**
 * La provincia dove mettere le forze di una nazione: prima tra quelle che tiene il primo giorno (due province possono
 * chiamarsi uguali, come Odessa sovietica e rumena), poi tra tutte; deve essere sua o di un alleato o di chi le dà il
 * passaggio, altrimenti le truppe dichiarerebbero guerra appena entrano in partita.
 */
function placeOf(state: GameState, map: MapData, nation: NationId, key: string | undefined): Province {
  if (key === undefined) {
    const id = map.nations.find((n) => n.id === nation)?.capitalProvince;
    const capital = id ? map.provinces.find((p) => p.id === id) : undefined;
    if (!capital) throw new Error(`Scenario: ${nation} non ha una capitale`);
    return capital;
  }
  const own = map.provinces.filter((p) => state.provinces[p.id]?.owner === nation);
  const p = findProvince({ ...map, provinces: own }, key) ?? findProvince(map, key);
  if (!p) throw new Error(`Scenario: provincia sconosciuta "${key}"`);
  const owner = state.provinces[p.id]!.owner;
  if (owner !== nation && !relationOf(state, owner, nation).passage)
    throw new Error(`Scenario: ${nation} non può stare in "${key}" (di ${owner}) senza alleanza o passaggio`);
  return p;
}

/** Applica lo scenario a una partita appena creata (`createGame`); con la rete le flotte stanno nell'approdo. */
export function applyScenario(state: GameState, map: MapData, scenario: Scenario, nav?: NavData): void {
  state.startDate = scenario.date;
  for (const m of scenario.morale ?? []) for (const p of selectProvinces(map, m)) state.provinces[p.id]!.morale = m.morale;
  for (const o of scenario.occupations ?? []) {
    if (!map.nations.some((n) => n.id === o.by)) throw new Error(`Scenario: nazione sconosciuta "${o.by}"`);
    for (const p of selectProvinces(map, o)) {
      const ps = state.provinces[p.id]!;
      ps.owner = o.by;
      if (o.morale !== undefined) ps.morale = o.morale;
    }
  }
  // Le nazioni che il primo giorno non tengono nessuna provincia (Cecoslovacchia, Albania, Etiopia occupate) partono
  // senza esercito: le armate di regola sono nate nelle loro città, che adesso sono dell'occupante.
  const holding = new Set(Object.values(state.provinces).map((p) => p.owner));
  for (const [id, a] of Object.entries(state.armies)) if (!holding.has(a.owner)) delete state.armies[id];
  for (const r of scenario.relations ?? []) {
    const rel: Relation = { war: !!r.war, passage: !!(r.passage || r.alliance), sharedVision: !!(r.sharedVision || r.alliance) };
    if (r.war) rel.warSince = state.time;
    if (r.alliance) rel.alliance = true;
    state.relations[pairKey(r.a, r.b)] = rel;
  }
  for (const b of scenario.buildings ?? [])
    for (const p of selectProvinces(map, b)) state.buildings[p.id] = { ...state.buildings[p.id], ...b.levels };
  if (scenario.armies?.length) {
    const replaced = new Set(scenario.armies.map((a) => a.nation));
    for (const [id, a] of Object.entries(state.armies)) if (replaced.has(a.owner)) delete state.armies[id];
    for (const spec of scenario.armies) {
      const at: LngLat = Array.isArray(spec.at) ? spec.at : placeOf(state, map, spec.nation, spec.at).center;
      const army: Army = { id: `a${state.nextId++}`, owner: spec.nation, units: [], position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null };
      const size = Number(scenario.armyScale?.[spec.nation] ?? 1);
      for (const [type, real] of Object.entries(spec.units) as [UnitTypeId, number][])
        for (let i = 0, count = real > 0 ? Math.max(1, Math.round(real * size)) : 0; i < count; i++) army.units.push({ id: `u${state.nextId++}`, type, hp: UNIT_TYPES[type].hp });
      state.armies[army.id] = army;
    }
  }
  if (scenario.garrisons) {
    const listed = new Set((scenario.armies ?? []).map((a) => a.nation));
    const perInfantry = UNIT_TYPES.infantry.upkeepPerDay.money ?? 60;
    for (const n of map.nations) {
      if (listed.has(n.id) || !n.capitalProvince || state.provinces[n.capitalProvince]?.owner !== n.id) continue;
      for (const [id, a] of Object.entries(state.armies)) if (a.owner === n.id) delete state.armies[id];
      const money = nationProductionPerDay(map, state, n.id).money;
      // Chi non può pagare neanche una fanteria (Islanda, Bhutan, Tibet) parte senza esercito.
      const count = Math.min(scenario.garrisons.max, Math.floor((scenario.garrisons.moneyShare * money) / perInfantry));
      if (count <= 0) continue;
      const capital = map.provinces.find((p) => p.id === n.capitalProvince)!;
      const army: Army = { id: `a${state.nextId++}`, owner: n.id, units: [], position: capital.center, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null };
      for (let i = 0; i < count; i++) army.units.push({ id: `u${state.nextId++}`, type: "infantry", hp: UNIT_TYPES.infantry.hp });
      state.armies[army.id] = army;
    }
  }
  const scale = scenario.scale ?? {};
  if (scenario.fleets?.length) {
    const replaced = new Set(scenario.fleets.map((f) => f.nation));
    for (const [id, f] of Object.entries(state.fleets)) if (replaced.has(f.owner)) delete state.fleets[id];
    for (const spec of scenario.fleets) {
      const port = placeOf(state, map, spec.nation, spec.at);
      if (!port.coastal) throw new Error(`Scenario: "${spec.at}" non è sul mare`);
      const fleet: Fleet = { id: `f${state.nextId++}`, owner: spec.nation, ships: [], position: harborPoint(map, nav, port.id), voyage: null, port: port.id };
      for (const [type, real] of Object.entries(spec.ships) as [ShipTypeId, number][])
        for (let i = 0; i < scaledCount(real, scale.ships?.[type]); i++) fleet.ships.push({ id: `u${state.nextId++}`, type, hp: SHIP_TYPES[type].hp });
      if (fleet.ships.length) state.fleets[fleet.id] = fleet;
    }
  }
  if (scenario.squadrons?.length) {
    const replaced = new Set(scenario.squadrons.map((q) => q.nation));
    for (const [id, q] of Object.entries(state.squadrons)) if (replaced.has(q.owner)) delete state.squadrons[id];
    for (const spec of scenario.squadrons) {
      const base = placeOf(state, map, spec.nation, spec.at);
      const b = (state.buildings[base.id] ??= {});
      if (!b.airfield && !b.aircraftFactory) b.airfield = 1;
      const sq: Squadron = { id: `s${state.nextId++}`, owner: spec.nation, aircraft: [], base: base.id, flight: null, readyAt: state.time, mission: null };
      for (const [type, real] of Object.entries(spec.aircraft) as [AircraftTypeId, number][])
        for (let i = 0; i < scaledCount(real, scale.aircraft); i++) sq.aircraft.push({ id: `u${state.nextId++}`, type, hp: AIRCRAFT_TYPES[type].hp });
      if (sq.aircraft.length) state.squadrons[sq.id] = sq;
    }
  }
  for (const [nation, mt] of Object.entries(scenario.oilReserveMt ?? {})) {
    const n = typeof mt === "number" ? state.nations[nation] : undefined;
    if (n) n.stock.oil = Math.round(mt * oilPerMtStock());
  }
  for (const [nation, stock] of Object.entries(scenario.stocks ?? {})) {
    const n = state.nations[nation];
    if (n) n.stock = { ...n.stock, ...stock };
  }
}

/** Il punto sta dentro il poligono (pari/dispari; i poligoni degli scenari non passano il bordo del mondo). */
function inPolygon(p: LngLat, poly: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
