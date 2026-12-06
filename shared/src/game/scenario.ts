import type { BuildingId } from "../data/buildings.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat, MapData, NationId, Province } from "../map/types.js";
import { pairKey } from "./diplomacy.js";
import type { Army, GameState, Relation, ResourceAmounts } from "./state.js";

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
  /** Dove: id, nome o città della provincia (il suo centro), oppure un punto. */
  at: string | LngLat;
  units: Partial<Record<UnitTypeId, number>>;
}

export interface Scenario {
  name: string;
  /** Primo giorno della partita, "AAAA-MM-GG" (calendario e capi). */
  date: string;
  note?: string;
  occupations?: ScenarioOccupation[];
  /** Morale di partenza (in ordine: l'ultimo che tocca una provincia vince; le occupazioni col loro morale dopo). */
  morale?: ScenarioMorale[];
  relations?: ScenarioRelation[];
  buildings?: ScenarioBuildings[];
  /** Armate di partenza: una nazione che ne ha qui perde quelle di regola (capitale e città). */
  armies?: ScenarioArmy[];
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

export function findProvince(map: MapData, key: string): Province | undefined {
  return map.provinces.find((p) => p.id === key) ?? map.provinces.find((p) => p.name === key || p.city === key);
}

/** Applica lo scenario a una partita appena creata (`createGame`). */
export function applyScenario(state: GameState, map: MapData, scenario: Scenario): void {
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
      let at: LngLat;
      if (typeof spec.at === "string") {
        const p = findProvince(map, spec.at);
        if (!p) throw new Error(`Scenario: provincia sconosciuta "${spec.at}"`);
        at = p.center;
      } else at = spec.at;
      const army: Army = { id: `a${state.nextId++}`, owner: spec.nation, units: [], position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null };
      for (const [type, count] of Object.entries(spec.units) as [UnitTypeId, number][])
        for (let i = 0; i < count; i++) army.units.push({ id: `u${state.nextId++}`, type, hp: UNIT_TYPES[type].hp });
      state.armies[army.id] = army;
    }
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
