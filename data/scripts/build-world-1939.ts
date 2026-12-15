// Mappa del mondo 1933 per la partita storica (docs/mappa-mondo.md).
//
// Fase 1 (6/12/2026): province vere.
//  - Territori del 1933 da CShapes 2.0, ognuno assegnato alla nazione padrona (colonie, mandati e protettorati alla
//    madrepatria, `config.json`: `units`); le terre che CShapes non copre (Groenlandia, Kuwait…) per codice del paese di
//    Natural Earth (`adm0Fallback`).
//  - Le regioni amministrative di Natural Earth, tagliate sui confini del 1933 (tutto su una griglia di 0,1°: ogni cella
//    ha il suo territorio e la sua regione, e la coppia è un "pezzo"), si fondono con le vicine dello stesso territorio
//    finché ogni provincia ha un peso di almeno 1: superficie / `AREA_UNIT_KM2` + abitanti (di oggi, solo come misura di
//    quanto la zona è fitta) / `POP_UNIT`. Così le province sono piccole dove c'è gente e enormi nei deserti.
//  - La terra è l'unione delle province, con i confini semplificati una volta sola e in comune tra vicine
//    (`lib/topology.ts`); le isole piccole diventano mare.
// Popolazione, economia e città arrivano con la fase 2; il mare (zone, stretti) con la 4. Per ora: una zona di mare sola,
// ogni provincia collegata alle confinanti con una linea dritta tra i centri, rilievo piatto.
//
// Uscita in data/maps/world-1939/ (fuori da git tranne config.json): map.json, provinces.geojson, borders.json, nav.json,
// links.json, relief.jpg/.json.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as turf from "@turf/turf";
import polylabel from "polylabel";
import sharp from "sharp";
import type { FeatureCollection, MultiPolygon, Point, Polygon } from "geojson";
import {
  buildSeaNetwork,
  cellAt,
  cellCenter,
  encodeNav,
  flatKm,
  haversineKm,
  lerpLngLat,
  millerProjection,
  neighborCell,
  type LngLat,
  type MainResourceId,
  type MapData,
  type Nation,
  type NavData,
  type Province,
  type ProvinceLink,
} from "@waw/shared";
import { EMPTY, Raster, SEA } from "./lib/raster.js";
import { provinceTopology } from "./lib/topology.js";
import { insideRing, ringsOf } from "./lib/planar.js";
import { buildWorldRoads, centerInside } from "./lib/worldRoads.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, "maps", "world-1939");
/** Il mondo senza Antartide e senza il Polo. */
const BBOX: [number, number, number, number] = [-180, -56, 180, 84];
/** Griglia dei pezzi e delle forme (gradi). */
const STEP = 0.1;
/** Semplificazione di coste e confini (gradi, circa 10 km). */
const TOLERANCE = 0.09;
/** Le terre più piccole di così diventano mare (km²). */
const MIN_ISLAND_KM2 = 1500;
/** Peso di una provincia: superficie / AREA_UNIT_KM2 + abitanti / POP_UNIT; si fonde finché il peso è sotto 1. */
const AREA_UNIT_KM2 = 50_000;
/** Una provincia più piccola di così si fonde comunque (le regioni-città come Milano o Napoli stanno dentro una provincia). */
const MIN_PROVINCE_KM2 = 12_000;
const POP_UNIT = 2_000_000;
/**
 * Una parte di una provincia tagliata prende il nome della sua città principale se ha almeno tanti abitanti (6/12/2026:
 * anche le cittadine dei deserti, come Kalgoorlie o Alice Springs, meglio di "Australia Occidentale (sud-est)").
 */
const TOWN_NAME_MIN = 5_000;
/** Distanza minima tra due città (km). */
const CITY_GAP_KM = 60;
/** Griglia della rete di movimento (gradi). */
const NAV_STEP = 0.125;
/** Un mare è aperto alle navi se ha almeno tante celle (il Mar Nero sì, una laguna no). */
const OPEN_SEA_CELLS = 250;

type Shape = Polygon | MultiPolygon;
interface Config {
  id: string;
  name: string;
  date: string;
  nations: Record<string, { name: string; color?: string; home?: number; capital?: { name: string; at: LngLat } }>;
  units: Record<string, string>;
  adm0Fallback: Record<string, string>;
  overrides?: {
    owner: string;
    name: string;
    regions?: string[];
    regionsEastOf?: Record<string, number>;
    adm0?: string[];
    /** Solo le celle di questi territori CShapes (la Slovacchia dentro la Cecoslovacchia del 1939, non quella di oggi). */
    onlyIn?: number[];
    /** La forma di un territorio CShapes di un'altra data (Danzica, che CShapes chiude nel 1938). */
    cshapes?: number;
  }[];
  economy: {
    /** gwcode → [abitanti nel 1933 (milioni), quota urbana, PIL pro capite]. */
    territories: Record<string, [number, number, number]>;
    overrideTerritories: Record<string, [number, number, number]>;
    nations: Record<string, { oilReserve?: number; oilConcessionPerDay?: number }>;
    oilFields: { name: string; at: LngLat; mt: number }[];
    cities: {
      perSqrtMillion: number;
      max: number;
      minMillion: number;
      /**
       * Città scelte a mano per territorio (gwcode, o nome del territorio ritagliato): nomi delle città di Natural Earth
       * (anche il nome del 1939 di `cityRenames`). La capitale c'è sempre. I territori senza lista seguono la regola.
       */
      lists?: Record<string, string[]>;
    };
  };
  cityRenames?: Record<string, string>;
  /**
   * Isole e basi che contano per il gioco (Malta, Singapore): non diventano mare e non si fondono con la vicina; con
   * `grow` la terra intorno al punto si allarga di quelle celle, perché si veda e abbia una forma (come nel riferimento).
   */
  keep?: { name: string; at: LngLat; grow?: number }[];
  modernTowns?: { names: string[] };
  resources: {
    /** Città senza bacino: beni se il PIL pro capite arriva a `richCityGdp`, altrimenti cibo. */
    richCityGdp: number;
    ruralShare: number;
    ruralWeights: Partial<Record<MainResourceId, number>>;
    overrides: Record<string, MainResourceId>;
    /**
     * Bacini industriali e minerari veri (6/12/2026): [nome, risorsa, lng, lat, km, minimo al giorno?]. Una provincia
     * prende la risorsa del bacino che la contiene o del più vicino entro `km` dal suo centro; le miniere in zone poco
     * abitate hanno una produzione minima (`Province.mainMinimum`).
     */
    regions: [string, MainResourceId, number, number, number, number?][];
  };
}
type UnitProps = { cntry_name: string; capname: string; caplong: number; caplat: number; gwcode: number; gwsdate: string; gwedate: string };
type RegionProps = { name: string; name_it?: string | null; adm0_a3: string; admin: string };
type PlaceProps = { NAME: string; NAME_IT?: string | null; POP_MAX: number; LATITUDE: number; LONGITUDE: number };

/** Un territorio: un pezzo di CShapes o una terra scoperta presa dal paese di Natural Earth. */
interface Unit {
  owner: string;
  name: string;
  /** Terra scoperta presa dal paese di Natural Earth: si fonde con qualsiasi territorio dello stesso padrone. */
  fallback?: boolean;
  /** Territorio ritagliato di `config.overrides` (il nome è già in italiano). */
  override?: boolean;
  /** Abitanti nel 1933, quota urbana e PIL pro capite (assenti per le terre scoperte). */
  econ?: { pop: number; urban: number; gdp: number };
  capital?: { name: string; at: LngLat };
}

/** Una città di Natural Earth: nome da mostrare (del 1939) e tutti i nomi con cui la si può cercare. */
interface Town {
  name: string;
  at: LngLat;
  pop: number;
  names: string[];
}

interface Group {
  id: number;
  unit: number;
  cells: number;
  km2: number;
  pop: number;
  /** Celle per regione (indice + 1 in `regions`; 0 = nessuna regione). */
  regions: Map<number, number>;
  /** Contatti (lati di cella) con gli altri gruppi. */
  nbr: Map<number, number>;
  version: number;
}

function main() {
  const config = readJson<Config>(join(OUT, "config.json"));
  const cshapes = readJson<FeatureCollection<Shape, UnitProps>>(join(ROOT, "raw", "cshapes-2.0.geojson"));
  const admin1 = readJson<FeatureCollection<Shape, RegionProps>>(join(ROOT, "raw", "ne_10m_admin_1_states_provinces.geojson"));
  const places = readJson<FeatureCollection<Point, PlaceProps>>(join(ROOT, "raw", "ne_10m_populated_places.geojson"));
  // Le città nate dopo il 1933 (Abuja, Islamabad…) non contano.
  const modern = new Set(config.modernTowns?.names ?? []);
  places.features = places.features.filter((f) => !modern.has(f.properties.NAME) && !modern.has(f.properties.NAME_IT ?? ""));

  // 1. Territori del 1933 e regioni sulla griglia.
  const at = Date.parse(config.date);
  const active = cshapes.features.filter((f) => parseDate(f.properties.gwsdate) <= at && parseDate(f.properties.gwedate) > at);
  const units: Unit[] = [];
  const unitRaster = new Raster(BBOX, STEP);
  for (const f of active) {
    const owner = config.units[String(f.properties.gwcode)];
    if (!owner) throw new Error(`Territorio senza padrone in config.json: ${f.properties.cntry_name} (${f.properties.gwcode})`);
    const e = config.economy.territories[String(f.properties.gwcode)];
    if (!e) throw new Error(`Mancano abitanti e PIL in config.json: ${f.properties.cntry_name} (${f.properties.gwcode})`);
    units.push({
      owner,
      name: f.properties.cntry_name,
      capital: { name: f.properties.capname, at: [f.properties.caplong, f.properties.caplat] },
      econ: { pop: e[0] * 1e6, urban: e[1], gdp: e[2] },
    });
    unitRaster.fill(f.geometry, units.length);
  }
  const homeUnit = new Map<string, number>();
  active.forEach((f, i) => {
    for (const [id, n] of Object.entries(config.nations)) {
      if (n.home !== f.properties.gwcode) continue;
      homeUnit.set(id, i + 1);
      // Capitale del 1933 diversa da quella di CShapes (Nanchino per la Cina).
      if (n.capital) units[i]!.capital = n.capital;
    }
  });
  console.log(`· ${active.length} territori al ${config.date}`);

  const regionRaster = new Raster(BBOX, STEP);
  admin1.features.forEach((f, i) => regionRaster.fill(f.geometry, i + 1));
  // Territori ritagliati dalle regioni con un padrone diverso da CShapes (Manciukuò, Hong Kong, Macao).
  const overrideUnit = new Map<number, { unit: number; eastOf?: number; onlyIn?: Set<number> }>();
  /** Territorio CShapes di ogni cella prima dei ritagli (gwcode). */
  const gwOfUnit = (u: number) => (u > 0 && u <= active.length ? active[u - 1]!.properties.gwcode : -1);
  for (const o of config.overrides ?? []) {
    const home = config.nations[o.owner];
    const e = config.economy.overrideTerritories[o.name];
    units.push({ owner: o.owner, name: o.name, override: true, ...(e ? { econ: { pop: e[0] * 1e6, urban: e[1], gdp: e[2] } } : {}), ...(home?.capital && home.home === undefined ? { capital: home.capital } : {}) });
    const u = units.length;
    if (home && home.home === undefined) homeUnit.set(o.owner, u);
    const onlyIn = o.onlyIn ? new Set(o.onlyIn) : undefined;
    admin1.features.forEach((f, i) => {
      const { name, adm0_a3 } = f.properties;
      if (o.regions?.includes(name) || o.adm0?.includes(adm0_a3)) overrideUnit.set(i + 1, { unit: u, onlyIn });
      const east = o.regionsEastOf?.[name];
      if (east !== undefined) overrideUnit.set(i + 1, { unit: u, eastOf: east, onlyIn });
    });
    if (o.cshapes !== undefined) {
      // L'ultima forma di quel territorio (Danzica: 1919-1938).
      const f = cshapes.features.filter((x) => x.properties.gwcode === o.cshapes).sort((a, b) => parseDate(b.properties.gwsdate) - parseDate(a.properties.gwsdate))[0];
      if (!f) throw new Error(`Territorio CShapes sconosciuto: ${o.cshapes}`);
      const r = new Raster(BBOX, STEP);
      r.fill(f.geometry, 1);
      for (let i = 0; i < r.cells.length; i++) if (r.cells[i] === 1) unitRaster.cells[i] = u;
    }
  }
  for (let i = 0; i < unitRaster.cells.length; i++) {
    const o = overrideUnit.get(regionRaster.cells[i]!);
    if (!o) continue;
    if (o.eastOf !== undefined && BBOX[0] + ((i % unitRaster.width) + 0.5) * STEP < o.eastOf) continue;
    if (o.onlyIn && !o.onlyIn.has(gwOfUnit(unitRaster.cells[i]!))) continue;
    unitRaster.cells[i] = o.unit;
  }
  for (const [k, u] of units.entries()) {
    if (k < active.length) continue;
    let cells = 0;
    for (let i = 0; i < unitRaster.cells.length; i++) if (unitRaster.cells[i] === k + 1) cells++;
    console.log(`  ${u.name} (${u.owner}): ${cells} celle`);
  }
  // Terre che CShapes non copre: un territorio per paese di Natural Earth, se la tabella dice di chi è.
  const fallbackUnit = new Map<string, number>();
  const uncovered = new Map<string, number>();
  const n = unitRaster.cells.length;
  for (let i = 0; i < n; i++) {
    if (unitRaster.cells[i]! > 0) continue;
    const r = regionRaster.cells[i]!;
    if (r <= 0) continue;
    const adm0 = admin1.features[r - 1]!.properties.adm0_a3;
    const owner = config.adm0Fallback[adm0];
    if (!owner) {
      uncovered.set(adm0, (uncovered.get(adm0) ?? 0) + 1);
      continue;
    }
    let u = fallbackUnit.get(adm0);
    if (!u) {
      units.push({ owner, name: admin1.features[r - 1]!.properties.admin, fallback: true });
      u = units.length;
      fallbackUnit.set(adm0, u);
    }
    unitRaster.cells[i] = u;
  }
  const bigUncovered = [...uncovered].filter(([, c]) => c > 30).sort((a, b) => b[1] - a[1]);
  if (bigUncovered.length) console.log(`  terre scoperte senza padrone (celle): ${bigUncovered.map(([k, c]) => `${k} ${c}`).join(", ")}`);

  // Isole e basi da tenere: la terra intorno al punto prende il territorio del punto.
  const keepCells = new Set<number>();
  for (const k of config.keep ?? []) {
    const c0 = Math.floor((k.at[0] - BBOX[0]) / STEP);
    const r0 = Math.floor((BBOX[3] - k.at[1]) / STEP);
    const at = r0 * unitRaster.width + c0;
    const u = unitRaster.cells[at]! > 0 ? unitRaster.cells[at]! : nearestValue(unitRaster.cells, unitRaster.width, unitRaster.height, c0, r0, 3);
    if (u <= 0) {
      console.log(`  ! isola da tenere fuori da ogni territorio: ${k.name}`);
      continue;
    }
    const g = k.grow ?? 0;
    for (let dr = -g; dr <= g; dr++)
      for (let dc = -g; dc <= g; dc++) {
        if (dr * dr + dc * dc > g * g + g) continue;
        const i = (r0 + dr) * unitRaster.width + ((c0 + dc + unitRaster.width) % unitRaster.width);
        if (unitRaster.cells[i]! <= 0 || unitRaster.cells[i] === u) {
          unitRaster.cells[i] = u;
          if (regionRaster.cells[i]! <= 0) regionRaster.cells[i] = regionRaster.cells[at]! > 0 ? regionRaster.cells[at]! : 0;
          keepCells.add(i);
        }
      }
    keepCells.add(at);
  }

  // 2. Pezzi: coppie territorio + regione; isole piccole tolte.
  const pieceOf = new Int32Array(n).fill(-1);
  const pieceKey = new Map<string, number>();
  const pieces: { unit: number; region: number }[] = [];
  for (let i = 0; i < n; i++) {
    const u = unitRaster.cells[i]!;
    if (u <= 0) continue;
    const r = Math.max(0, regionRaster.cells[i]!);
    const key = `${u}:${r}`;
    let p = pieceKey.get(key);
    if (p === undefined) {
      p = pieces.length;
      pieces.push({ unit: u, region: r });
      pieceKey.set(key, p);
    }
    pieceOf[i] = p;
  }
  const dropped = dropSmallIslands(pieceOf, unitRaster.width, unitRaster.height, MIN_ISLAND_KM2, keepCells);
  console.log(`· ${pieces.length} pezzi (territorio × regione), ${dropped} celle di isole piccole diventano mare`);
  // Abitanti del 1933 per cella: decidono le fusioni, i tagli e la popolazione delle province.
  const cellPeople = peoplePerCell(pieceOf, pieces, units, places, unitRaster.width, unitRaster.height);

  // 3. Fusione.
  // Si fonde dentro lo stesso territorio; le terre scoperte con qualsiasi territorio dello stesso padrone.
  const groups = mergePieces(pieceOf, pieces, cellPeople, unitRaster.width, unitRaster.height, (a, b) => {
    if (a === b) return true;
    const ua = units[a - 1]!;
    const ub = units[b - 1]!;
    return ua.owner === ub.owner && !!(ua.fallback || ub.fallback);
  });
  // Le province troppo pesanti (regioni enormi e popolose: Cina, India, Giava) si tagliano a metà del peso.
  const groupIndex = new Map(groups.map((g, i) => [g.id, i]));
  const provOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (pieceOf[i]! >= 0) provOf[i] = groupIndex.get(find(pieceOf[i]!))!;
  const finals = splitHeavy(provOf, groups, pieceOf, pieces, cellPeople, unitRaster.width);
  const moved = absorbFragments(provOf, finals, unitRaster.width, unitRaster.height, units, keepCells);
  // I frammenti passati alla confinante portano con sé i loro abitanti (prima andavano persi: al Giappone mancavano 15
  // milioni di abitanti, all'Italia 4).
  for (const f of finals) {
    f.pop = 0;
    f.regions.clear();
    f.regionPop.clear();
  }
  for (let i = 0; i < n; i++) {
    const f = finals[provOf[i]!];
    if (!f) continue;
    const r = pieces[pieceOf[i]!]!.region;
    f.pop += cellPeople[i]!;
    if (cellPeople[i]) f.regionPop.set(r, (f.regionPop.get(r) ?? 0) + cellPeople[i]!);
    f.regions.set(r, (f.regions.get(r) ?? 0) + 1);
  }
  console.log(`· ${moved} celle di frammenti staccati passate alla provincia confinante`);
  console.log(`· ${groups.length} province dalla fusione, ${finals.length} dopo i tagli`);

  // 4. Province sulla griglia, forme e confini in comune.
  const shapeRaster = new Raster(BBOX, STEP);
  for (let i = 0; i < n; i++) if (provOf[i]! >= 0) shapeRaster.cells[i] = provOf[i]! + 1;
  shapeRaster.markSea(50);
  const topo = provinceTopology(shapeRaster, { fillPasses: 3, minPartCells: 5, tolerance: TOLERANCE });

  // 5. Province: nome, centro, capitali.
  const regionName = (r: number) => {
    const p = admin1.features[r - 1]?.properties;
    return p ? (p.name_it || p.name) : "";
  };
  const placesByGroup = new Map<number, Town[]>();
  for (const f of places.features) {
    const { LONGITUDE: lng, LATITUDE: lat, POP_MAX: pop } = f.properties;
    // Le città sulla costa possono cadere in mare con la costa semplificata (Venezia, Bengasi, Marsiglia): si prende la
    // provincia più vicina entro due celle.
    const c0 = Math.floor((lng - BBOX[0]) / STEP);
    const r0 = Math.floor((BBOX[3] - lat) / STEP);
    let v = shapeRaster.valueAt(lng, lat);
    if (v <= 0) v = nearestValue(shapeRaster.cells, shapeRaster.width, shapeRaster.height, c0, r0, 2);
    if (v <= 0) continue;
    const list = placesByGroup.get(v) ?? [];
    const modern = f.properties.NAME_IT || f.properties.NAME;
    const name = config.cityRenames?.[modern] ?? config.cityRenames?.[f.properties.NAME] ?? modern;
    list.push({ name, at: [lng, lat], pop, names: [name, f.properties.NAME, ...(f.properties.NAME_IT ? [f.properties.NAME_IT] : [])] });
    placesByGroup.set(v, list);
  }
  // Capitale: la provincia della madrepatria sotto la capitale, o la più vicina (capitali sulla costa semplificata).
  const capitalGroup = new Map<string, number>();
  for (const [owner, u] of homeUnit) {
    const cap = units[u - 1]!.capital!.at;
    const v = shapeRaster.valueAt(cap[0], cap[1]);
    if (v > 0 && finals[v - 1]!.unit === u) {
      capitalGroup.set(owner, v);
      continue;
    }
    let best = -1;
    let bestKm = Infinity;
    const reach = 20;
    for (let dr = -reach; dr <= reach; dr++)
      for (let dc = -reach; dc <= reach; dc++) {
        const lng = cap[0] + dc * STEP;
        const lat = cap[1] + dr * STEP;
        const w = shapeRaster.valueAt(lng, lat);
        if (w <= 0 || finals[w - 1]!.unit !== u) continue;
        const km = haversineKm(cap, [lng, lat]);
        if (km < bestKm) [best, bestKm] = [w, km];
      }
    if (best > 0) capitalGroup.set(owner, best);
  }
  const used = new Set<string>();
  const usedNames = new Set<string>();
  const provinces: Province[] = [];
  const shapes: { id: string; geometry: Shape }[] = [];
  const idOf = new Map<number, string>();
  const capitalOf = new Map<string, Province>();
  const unitOfProvince = new Map<Province, number>();
  const biggestTown = new Map<Province, Town>();
  const provinceTowns = new Map<Province, Town[]>();
  finals.forEach((g, i) => {
    const geometry = topo.shapes.get(i + 1);
    if (!geometry) return;
    const unit = units[g.unit - 1]!;
    // Prima la regione più popolosa (quella della città principale), poi la più grande.
    const regions = [...g.regions]
      .filter(([r]) => r > 0)
      .sort((a, b) => (g.regionPop.get(b[0]) ?? 0) - (g.regionPop.get(a[0]) ?? 0) || b[1] - a[1]);
    const total = regions.reduce((s, [, c]) => s + c, 0);
    const main = regions.filter(([, c], k) => k === 0 || (k < 2 && c >= total * 0.25)).map(([r]) => regionName(r));
    // Un territorio ritagliato fatto di una provincia sola si chiama come il territorio (Hong Kong).
    const single = unit.override && finals.filter((f, k) => f.unit === g.unit && topo.shapes.has(k + 1)).length === 1;
    const base = single ? unit.name : main.length ? main.join(" e ") : unit.name;
    const towns = (placesByGroup.get(i + 1) ?? []).sort((a, b) => b.pop - a.pop);
    // Le parti di una regione tagliata prendono il nome della loro città principale (come nel gioco di riferimento),
    // altrimenti regione e direzione.
    const town = g.dirs.length && towns[0] && towns[0].pop >= TOWN_NAME_MIN ? towns[0].name : null;
    let name = town ?? (g.dirs.length ? `${base} (${directionLabel(g.dirs)})` : base);
    // Nome già usato: prima la direzione (se non c'è già), poi un numero dentro la parentesi ("(sud-ovest 2)").
    if (usedNames.has(`${unit.owner}|${name}`) && !name.endsWith(")")) name = `${name} (${directionLabel(g.dirs.length ? g.dirs : ["centro"])})`;
    const stem = name;
    for (let k = 2; usedNames.has(`${unit.owner}|${name}`); k++) name = stem.endsWith(")") ? `${stem.slice(0, -1)} ${k})` : `${stem} ${k}`;
    usedNames.add(`${unit.owner}|${name}`);
    const id = uniqueId(`${unit.owner}_${slug(town ?? main[0] ?? unit.name)}`, used);
    idOf.set(i + 1, id);
    const isCapital = capitalGroup.get(unit.owner) === i + 1;
    const center: LngLat = isCapital ? round2(unit.capital!.at) : towns[0] ? round2(towns[0].at) : visualCenter(geometry);
    const p: Province = {
      id,
      name,
      nation: unit.owner,
      type: isCapital ? "urban" : "rural",
      ...(isCapital ? { city: unit.capital!.name } : {}),
      isCapital,
      terrain: null,
      resource: null,
      population: Math.max(1, Math.round(g.pop / 1000)),
      gdpPerCapita: unit.econ?.gdp ?? units[homeUnit.get(unit.owner)! - 1]?.econ?.gdp ?? 1000,
      center,
      areaKm2: Math.round(turf.area(geometry) / 1e6),
      coastal: false,
      neighbors: [],
    };
    if (isCapital) {
      capitalOf.set(unit.owner, p);
      // Il nome italiano della capitale, dalla città di Natural Earth lì vicino (CShapes li ha in inglese).
      let near: string | null = null;
      let nearKm = 20;
      for (const f of places.features) {
        const km = haversineKm([f.properties.LONGITUDE, f.properties.LATITUDE], unit.capital!.at);
        if (km >= nearKm) continue;
        const name = f.properties.NAME_IT || f.properties.NAME;
        [near, nearKm] = [config.cityRenames?.[name] ?? name, km];
      }
      if (near) p.city = near;
    }
    unitOfProvince.set(p, g.unit);
    if (towns[0]) biggestTown.set(p, towns[0]);
    provinceTowns.set(p, towns);
    provinces.push(p);
    shapes.push({ id, geometry });
  });
  const byId = new Map(provinces.map((p) => [p.id, p]));

  // Confinanti e costa dai tratti di confine.
  const shared = new Map<string, number>();
  const coast = new Map<string, number>();
  for (const c of topo.chains) {
    let km = 0;
    for (let k = 1; k < c.points.length; k++) km += haversineKm(c.points[k - 1] as LngLat, c.points[k] as LngLat);
    const a = idOf.get(c.left);
    const b = idOf.get(c.right);
    if (a && b) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      shared.set(key, (shared.get(key) ?? 0) + km);
    } else if (a ?? b) coast.set((a ?? b)!, (coast.get((a ?? b)!) ?? 0) + km);
  }
  for (const [key, km] of shared) {
    if (km < 10) continue;
    const [a, b] = key.split("|").map((id) => byId.get(id)!) as [Province, Province];
    const distanceKm = Math.round(haversineKm(a.center, b.center));
    a.neighbors.push({ id: b.id, distanceKm });
    b.neighbors.push({ id: a.id, distanceKm });
  }
  for (const p of provinces) {
    p.neighbors.sort((x, y) => x.id.localeCompare(y.id));
    p.coastal = (coast.get(p.id) ?? 0) >= 20;
  }
  // Città: per ogni territorio round(perSqrtMillion × √milioni di abitanti), le province con le città più grandi (la
  // capitale sempre). La provincia-città prende il nome della città, come nel gioco di riferimento.
  const { perSqrtMillion, max, minMillion } = config.economy.cities;
  const lists = Object.fromEntries(Object.entries(config.economy.cities.lists ?? {}).filter(([k]) => !k.startsWith("_"))) as Record<string, string[]>;
  const makeCity = (p: Province, town: Town) => {
    p.type = "urban";
    p.city = town.name;
    p.center = round2(town.at);
  };
  const listed = new Set<string>();
  for (const [k, unit] of units.entries()) {
    const list = provinces.filter((p) => unitOfProvince.get(p) === k + 1);
    if (!list.length) continue;
    // Città scritte a mano (6/12/2026): la provincia che contiene quella città.
    const key = k < active.length ? String(active[k]!.properties.gwcode) : unit.name;
    const hand = lists[key];
    if (hand) {
      listed.add(key);
      for (const name of hand) {
        const hits = list.flatMap((p) => (provinceTowns.get(p) ?? []).filter((t) => t.names.includes(name)).map((t) => [p, t] as const));
        const hit = hits.sort((a, b) => b[1].pop - a[1].pop)[0];
        if (!hit) console.log(`  ! città non trovata in ${unit.name}: ${name}`);
        else if (hit[0].isCapital) console.log(`  · ${name} è già la capitale di ${unit.owner}`);
        else if (hit[0].type === "urban") console.log(`  ! ${name} sta nella stessa provincia di ${hit[0].city} (${unit.name})`);
        else makeCity(hit[0], { ...hit[1], name: config.cityRenames?.[name] ?? hit[1].name });
      }
      continue;
    }
    const millions = (unit.econ?.pop ?? 0) / 1e6;
    const want = millions < minMillion ? 0 : Math.min(max, Math.round(perSqrtMillion * Math.sqrt(millions)));
    const ranked = list
      .filter((p) => !p.isCapital && biggestTown.has(p))
      .sort((a, b) => biggestTown.get(b)!.pop - biggestTown.get(a)!.pop);
    // Mai due città a meno di `CITY_GAP_KM` (una grande città divisa tra due province, come Manila o Washington).
    const chosen: LngLat[] = provinces.filter((p) => p.isCapital).map((p) => p.center);
    let left = want - list.filter((p) => p.isCapital).length;
    for (const p of ranked) {
      if (left <= 0) break;
      const town = biggestTown.get(p)!;
      if (chosen.some((c) => haversineKm(c, town.at) < CITY_GAP_KM)) continue;
      chosen.push(town.at);
      left--;
      makeCity(p, town);
    }
  }
  // Alle città basta un tratto di mare corto per avere il porto (Tokyo sulla sua baia).
  for (const p of provinces) if ((p.type === "urban" || p.isCapital) && (coast.get(p.id) ?? 0) >= 5) p.coastal = true;
  for (const key of Object.keys(lists)) if (!listed.has(key)) console.log(`  ! lista di città per un territorio che non c'è: ${key}`);
  // Rapporto per scrivere le liste a mano (cities-report.json, fuori da git): per territorio le città scelte e le più
  // grandi di ogni provincia.
  const cityReport = units
    .map((unit, k) => {
      const list = provinces.filter((p) => unitOfProvince.get(p) === k + 1);
      return {
        key: k < active.length ? String(active[k]!.properties.gwcode) : unit.name,
        name: unit.name,
        owner: unit.owner,
        millions: Math.round((unit.econ?.pop ?? 0) / 1e5) / 10,
        cities: list.filter((p) => p.type === "urban").map((p) => p.city ?? p.name),
        provinces: list.map((p) => `${p.name}: ${(provinceTowns.get(p) ?? []).slice(0, 4).map((t) => t.name).join(", ")}`),
      };
    })
    .filter((r) => r.provinces.length);
  writeFileSync(join(OUT, "cities-report.json"), JSON.stringify(cityReport, null, 1));
  const cityNames = new Set<string>();
  for (const p of provinces) {
    if (p.type !== "urban" || !p.city) continue;
    const name = cityNames.has(`${p.nation}|${p.city}`) ? p.name : p.city;
    cityNames.add(`${p.nation}|${name}`);
    p.name = name;
  }
  // Petrolio: i giacimenti veri del 1938, nella provincia sotto il punto (o la più vicina entro 600 km: la costa è semplificata e in Patagonia le province sono enormi).
  for (const f of config.economy.oilFields) {
    let p = byId.get(idOf.get(shapeRaster.valueAt(f.at[0], f.at[1])) ?? "");
    if (!p) {
      const near = provinces.map((q) => [q, haversineKm(q.center, f.at)] as const).sort((a, b) => a[1] - b[1])[0];
      if (near && near[1] < 600) p = near[0];
    }
    if (!p) {
      console.log(`  ! giacimento fuori dalle province: ${f.name}`);
      continue;
    }
    p.resource = "oil";
    p.oilMtPerYear = Math.round(((p.oilMtPerYear ?? 0) + f.mt) * 100) / 100;
  }
  assignResources(provinces, config.resources, (at) => byId.get(idOf.get(shapeRaster.valueAt(at[0], at[1])) ?? ""));
  const side = (v: number) => idOf.get(v) ?? "";
  const borders = topo.chains
    .filter((c) => idOf.has(c.left) || idOf.has(c.right))
    .map((c) => (idOf.has(c.left) ? { a: side(c.left), b: side(c.right), points: c.points } : { a: side(c.right), b: side(c.left), points: [...c.points].reverse() }));

  const nations: Nation[] = Object.entries(config.nations)
    .filter(([id]) => provinces.some((p) => p.nation === id))
    .map(([id, n]) => ({
      id,
      name: n.name,
      color: n.color ?? colorOf(id),
      capitalProvince: capitalOf.get(id)?.id ?? null,
      ...config.economy.nations[id],
    }));
  for (const n of nations) if (!n.capitalProvince) console.log(`  ${n.name}: capitale non trovata`);

  // 6. Rete di movimento, collegamenti, rilievo provvisorio.
  provinces.sort((a, b) => a.id.localeCompare(b.id));
  const proj = millerProjection();
  // Prima di tutto i centri dentro le forme disegnate: le coste semplificate lasciavano in mare 130 città.
  const shapeOf = new Map(shapes.map((s) => [s.id, s]));
  for (const p of provinces) p.center = round4(centerInside(p.center, shapeOf.get(p.id)!, proj, p.type === "urban" || p.isCapital));
  const nav = buildNav(shapeRaster, provinces, idOf);
  centersInTheirCells(nav, provinces);
  carveStraits(nav);
  const sea = openSeaCells(nav);
  const indexOf = new Map(nav.provinceIds.map((id, i) => [id, i + 1]));
  const free = (p: LngLat, id: string) => [0, indexOf.get(id)].includes(nav.grid.province[cellAt(nav, p)]);
  const roads = buildWorldRoads(provinces, shapes, borders as { a: string; b: string; points: LngLat[] }[], proj, (p) => sea.has(cellAt(nav, p)), free, noFerry);
  const { links } = roads;
  roadsInTheirCells(nav, links);
  const rings = shapes.flatMap((s) => ringsOf(s, proj)).map((ring) => ({ ring, xs: ring.map((p) => p[0]), ys: ring.map((p) => p[1]) }));
  const boxes = rings.map(({ ring, xs, ys }) => ({ ring, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }));
  const onLand = (p: LngLat) => {
    const [x, y] = proj.project(p);
    return boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && insideRing([x, y], b.ring));
  };
  harborsOfRoads(nav, links, sea, onLand);
  // Rete fissa delle rotte, come in Europa ma con maglie da oceano.
  const channels = Object.fromEntries(STRAITS.map((s) => [s.id, s.channel]));
  const started = Date.now();
  const built = buildSeaNetwork(nav, { channels, spacingKm: 420, coastKm: 45, coastSpacingKm: 160, coastLinkKm: 330, maxEdgeKm: 1000, stretch: 1.15, coastPairKm: 0 });
  nav.sea!.network = built.network;
  console.log(`  rotte: ${built.network.nodes.length} punti, ${built.network.edges.length} tratti (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  for (const line of built.log) console.log(`    ${line.slice(0, 200)}`);
  console.log(`· Strade: ${links.filter((l) => !l.harbor).length} (${roads.pruned} doppie tolte, ${roads.merged} affiancate fatte confluire), ${roads.ferries.length} traghetti, ${links.filter((l) => l.harbor).length} approdi`);
  console.log(`  traghetti: ${roads.ferries.join("; ")}`);
  console.log(`  confinanti senza via di terra: ${roads.noWay.length} (${roads.noWay.join(", ")}); incroci: ${roads.crossings.length} ${roads.crossings.slice(0, 12).join("; ")}`);
  const [x0, y0] = proj.project([BBOX[0], BBOX[3]]);
  const [x1, y1] = proj.project([BBOX[2], BBOX[1]]);

  const map: MapData = { id: config.id, name: config.name, date: config.date, projection: { kind: "miller" }, nations, provinces };
  writeFileSync(join(OUT, "map.json"), JSON.stringify(map, null, 1) + "\n");
  writeFileSync(
    join(OUT, "provinces.geojson"),
    JSON.stringify({ type: "FeatureCollection", features: shapes.map((s) => turf.feature(s.geometry, { id: s.id })) }) + "\n",
  );
  writeFileSync(join(OUT, "borders.json"), JSON.stringify({ borders }) + "\n");
  writeFileSync(join(OUT, "nav.json"), JSON.stringify(encodeNav(nav)) + "\n");
  writeFileSync(join(OUT, "links.json"), JSON.stringify({ links }) + "\n");
  writeFileSync(join(OUT, "relief.json"), JSON.stringify({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }) + "\n");
  void sharp({ create: { width: 64, height: 32, channels: 3, background: { r: 168, g: 196, b: 214 } } })
    .jpeg()
    .toFile(join(OUT, "relief.jpg"));
  report(provinces, nations, borders.length, links.length);
}

// --- Fusione dei pezzi ---------------------------------------------------------------------------------------------

const parent: number[] = [];
function find(i: number): number {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]!]!;
    i = parent[i]!;
  }
  return i;
}

const weightOf = (g: Group) => g.km2 / AREA_UNIT_KM2 + g.pop / POP_UNIT;
/** Ordine di fusione: prima le province troppo piccole (sotto 0,01), poi le leggere; si smette a 1. */
const priorityOf = (g: Group) => (g.km2 < MIN_PROVINCE_KM2 ? weightOf(g) / 1000 : weightOf(g));

function mergePieces(
  pieceOf: Int32Array,
  pieces: { unit: number; region: number }[],
  cellPeople: Float64Array,
  width: number,
  height: number,
  sameTerritory: (unitA: number, unitB: number) => boolean,
): Group[] {
  const groups: Group[] = pieces.map((p, id) => ({ id, unit: p.unit, cells: 0, km2: 0, pop: 0, regions: new Map(), nbr: new Map(), version: 0 }));
  parent.length = 0;
  for (let i = 0; i < pieces.length; i++) parent.push(i);
  const touch = (a: number, b: number) => {
    if (a === b) return;
    groups[a]!.nbr.set(b, (groups[a]!.nbr.get(b) ?? 0) + 1);
    groups[b]!.nbr.set(a, (groups[b]!.nbr.get(a) ?? 0) + 1);
  };
  for (let r = 0; r < height; r++) {
    const km2 = cellKm2(r);
    for (let c = 0; c < width; c++) {
      const i = r * width + c;
      const p = pieceOf[i]!;
      if (p < 0) continue;
      const g = groups[p]!;
      g.cells++;
      g.km2 += km2;
      g.pop += cellPeople[i]!;
      g.regions.set(pieces[p]!.region, (g.regions.get(pieces[p]!.region) ?? 0) + 1);
      const east = pieceOf[r * width + ((c + 1) % width)]!;
      if (east >= 0) touch(p, east);
      if (r + 1 < height) {
        const south = pieceOf[i + width]!;
        if (south >= 0) touch(p, south);
      }
    }
  }

  // Dal più leggero: si unisce alla vicina dello stesso territorio con più confine in comune rispetto al suo peso.
  const heap: [number, number, number][] = groups.map((g) => [priorityOf(g), g.id, 0]);
  const pop = () => {
    let best = 0;
    for (let k = 1; k < heap.length; k++) if (heap[k]![0] < heap[best]![0]) best = k;
    const [item] = heap.splice(best, 1);
    return item!;
  };
  // Coda semplice su un array ordinato a pezzi: i pezzi sono qualche migliaio.
  heap.sort((a, b) => a[0] - b[0]);
  while (heap.length) {
    const [w, id, version] = heap[0]![0] <= (heap[1]?.[0] ?? Infinity) ? heap.shift()! : pop();
    const g = groups[id]!;
    if (find(id) !== id || g.version !== version) continue;
    if (w >= 1) break;
    let best = -1;
    let bestScore = -Infinity;
    for (const [other, contact] of g.nbr) {
      const o = groups[other]!;
      if (!sameTerritory(o.unit, g.unit)) continue;
      const score = contact / Math.sqrt(weightOf(o) + 0.05);
      if (score > bestScore) [best, bestScore] = [other, score];
    }
    if (best < 0) continue; // isola o territorio di un pezzo solo: resta com'è
    const into = groups[best]!;
    parent[id] = best;
    into.cells += g.cells;
    into.km2 += g.km2;
    into.pop += g.pop;
    for (const [r, c] of g.regions) into.regions.set(r, (into.regions.get(r) ?? 0) + c);
    for (const [other, contact] of g.nbr) {
      const o = groups[other]!;
      o.nbr.delete(id);
      if (other === best) continue;
      into.nbr.set(other, (into.nbr.get(other) ?? 0) + contact);
      o.nbr.set(best, (o.nbr.get(best) ?? 0) + contact);
    }
    into.nbr.delete(id);
    into.version++;
    insertSorted(heap, [priorityOf(into), best, into.version]);
  }
  return groups.filter((g) => find(g.id) === g.id && g.cells > 0);
}

/** Peso oltre il quale una provincia si taglia in due. */
const MAX_WEIGHT = 2.2;
/**
 * Superficie massima di una provincia (km², 6/12/2026): anche le terre vuote si tagliano (Australia Occidentale, Siberia,
 * Canada del nord, Sahara), come le province grandi del gioco di riferimento; prima restavano province da milioni di km².
 */
const MAX_PROVINCE_KM2 = 300_000;

interface Final {
  unit: number;
  /** Abitanti di oggi (misura di quanto è fitta la zona). */
  pop: number;
  /** Abitanti per regione: il nome della provincia è quello della regione più popolosa. */
  regionPop: Map<number, number>;
  regions: Map<number, number>;
  /** Tagli fatti ("nord", "est"…), per il nome. */
  dirs: string[];
}

/**
 * Taglia le province con peso oltre `MAX_WEIGHT`: a metà del peso lungo il lato più lungo, finché serve (al massimo 5
 * tagli). Riscrive `provOf` con gli indici delle province finali.
 */
function splitHeavy(
  provOf: Int32Array,
  groups: Group[],
  pieceOf: Int32Array,
  pieces: { unit: number; region: number }[],
  cellPop: Float64Array,
  width: number,
): Final[] {
  const cellsOf: number[][] = groups.map(() => []);
  for (let i = 0; i < provOf.length; i++) if (provOf[i]! >= 0) cellsOf[provOf[i]!]!.push(i);
  const weight = (i: number) => cellKm2(Math.floor(i / width)) / AREA_UNIT_KM2 + cellPop[i]! / POP_UNIT;
  const out: Final[] = [];
  const todo: { unit: number; cells: number[]; dirs: string[] }[] = groups.map((g, k) => ({ unit: g.unit, cells: cellsOf[k]!, dirs: [] }));
  while (todo.length) {
    const part = todo.pop()!;
    const total = part.cells.reduce((s, i) => s + weight(i), 0);
    const people = part.cells.reduce((s, i) => s + cellPop[i]!, 0) / POP_UNIT;
    const km2 = part.cells.reduce((s, i) => s + cellKm2(Math.floor(i / width)), 0);
    // Si tagliano le province pesanti per la gente (a metà del peso) e quelle troppo grandi (a metà della superficie).
    const heavy = total > MAX_WEIGHT && people >= MAX_WEIGHT / 2;
    const huge = km2 > MAX_PROVINCE_KM2;
    if ((!heavy && !huge) || part.dirs.length >= 3 || part.cells.length < 40) {
      const regions = new Map<number, number>();
      const regionPop = new Map<number, number>();
      let pop = 0;
      for (const i of part.cells) {
        pop += cellPop[i]!;
        const r = pieces[pieceOf[i]!]!.region;
        if (cellPop[i]) regionPop.set(r, (regionPop.get(r) ?? 0) + cellPop[i]!);
        regions.set(r, (regions.get(r) ?? 0) + 1);
        provOf[i] = out.length;
      }
      out.push({ unit: part.unit, pop, regions, regionPop, dirs: part.dirs });
      continue;
    }
    // Coordinate della cella (longitudine relativa alla prima cella, per non spezzarsi sul bordo del mondo).
    const c0 = part.cells[0]! % width;
    const xy = part.cells.map((i) => {
      const r = Math.floor(i / width);
      let dc = (i % width) - c0;
      if (dc > width / 2) dc -= width;
      if (dc < -width / 2) dc += width;
      const lat = BBOX[3] - (r + 0.5) * STEP;
      return [dc * STEP * Math.cos((lat * Math.PI) / 180), lat] as const;
    });
    const xs = xy.map((p) => p[0]);
    const ys = xy.map((p) => p[1]);
    const wide = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys);
    const order = part.cells.map((_, k) => k).sort((a, b) => (wide ? xy[a]![0] - xy[b]![0] : xy[b]![1] - xy[a]![1]));
    const w = heavy ? weight : (i: number) => cellKm2(Math.floor(i / width));
    const half = (heavy ? total : km2) / 2;
    let acc = 0;
    let cut = 0;
    while (cut < order.length && acc + w(part.cells[order[cut]!]!) <= half) acc += w(part.cells[order[cut++]!]!);
    // Mai una metà minuscola attorno a una grande città: ogni parte ha almeno un terzo delle celle.
    cut = Math.max(Math.ceil(order.length / 3), Math.min(Math.floor((order.length * 2) / 3), cut));
    const first = order.slice(0, cut).map((k) => part.cells[k]!);
    const second = order.slice(cut).map((k) => part.cells[k]!);
    todo.push({ unit: part.unit, cells: first, dirs: [...part.dirs, wide ? "ovest" : "nord"] });
    todo.push({ unit: part.unit, cells: second, dirs: [...part.dirs, wide ? "est" : "sud"] });
  }
  return out;
}

/**
 * Pezzi staccati e province minuscole: ogni provincia tiene il suo pezzo più grande (e le sue isole); gli altri pezzi, e
 * le province sotto `TINY_KM2` che toccano altre province, passano alla confinante con più confine in comune (dello
 * stesso padrone, se c'è). Restituisce quante celle sono cambiate.
 */
const TINY_KM2 = 2500;
function absorbFragments(provOf: Int32Array, finals: Final[], width: number, height: number, units: Unit[], keepCells: Set<number>): number {
  let moved = 0;
  for (let pass = 0; pass < 3; pass++) {
    const seen = new Uint8Array(provOf.length);
    const parts: { prov: number; cells: number[]; km2: number; touch: Map<number, number> }[] = [];
    for (let start = 0; start < provOf.length; start++) {
      if (seen[start] || provOf[start]! < 0) continue;
      const prov = provOf[start]!;
      const cells: number[] = [];
      const touch = new Map<number, number>();
      let km2 = 0;
      const stack = [start];
      seen[start] = 1;
      while (stack.length) {
        const i = stack.pop()!;
        cells.push(i);
        const r = Math.floor(i / width);
        const c = i % width;
        km2 += cellKm2(r);
        for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
          const rr = r + dr;
          if (rr < 0 || rr >= height) continue;
          const j = rr * width + ((c + dc + width) % width);
          const q = provOf[j]!;
          if (q < 0) continue;
          if (q !== prov) touch.set(q, (touch.get(q) ?? 0) + 1);
          else if (!seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      parts.push({ prov, cells, km2, touch });
    }
    const largest = new Map<number, number>();
    const total = new Map<number, number>();
    for (const p of parts) {
      largest.set(p.prov, Math.max(largest.get(p.prov) ?? 0, p.km2));
      total.set(p.prov, (total.get(p.prov) ?? 0) + p.km2);
    }
    // Una provincia piccola che è tutto il suo territorio (Hong Kong) resta, se non è proprio minuscola.
    const biggest = new Map<number, number>();
    for (const [prov, km2] of total) {
      const u = finals[prov]!.unit;
      const b = biggest.get(u);
      if (b === undefined || km2 > total.get(b)!) biggest.set(u, prov);
    }
    // Le terre scoperte prese dal paese di Natural Earth non sono territori veri: un loro pezzetto staccato (la costa di
    // Kaliningrad, russa oggi) passa alla provincia confinante.
    const keep = (prov: number) => biggest.get(finals[prov]!.unit) === prov && total.get(prov)! >= 300 && !units[finals[prov]!.unit - 1]!.fallback;
    let changed = 0;
    for (const p of parts) {
      const stray = p.km2 < largest.get(p.prov)! || (total.get(p.prov)! < TINY_KM2 && !keep(p.prov));
      if (!stray || p.touch.size === 0 || p.cells.some((i) => keepCells.has(i))) continue;
      const owner = units[finals[p.prov]!.unit - 1]!.owner;
      let best = -1;
      let bestScore = -1;
      for (const [q, contact] of p.touch) {
        const score = contact + (units[finals[q]!.unit - 1]!.owner === owner ? 1e6 : 0);
        if (score > bestScore) [best, bestScore] = [q, score];
      }
      for (const i of p.cells) provOf[i] = best;
      changed += p.cells.length;
    }
    moved += changed;
    if (!changed) break;
  }
  return moved;
}

/**
 * Risorse principali come nella mappa europea: le città di una nazione hanno risorse diverse tra loro (`cityOrder`, la
 * capitale per prima); una parte delle province rurali (`ruralShare`) ne ha una scelta con i pesi `ruralWeights`. Il
 * petrolio c'è solo nei giacimenti veri. Tutto deterministico (stesso risultato a ogni generazione).
 */
function assignResources(provinces: Province[], config: Config["resources"], provinceAt: (at: LngLat) => Province | undefined): void {
  const byId = new Map(provinces.map((p) => [p.id, p]));
  for (const [id, resource] of Object.entries(config.overrides)) {
    const p = byId.get(id);
    if (p && p.resource !== "oil") p.resource = resource;
  }
  // Bacini veri: la provincia che contiene il punto, poi quelle col centro entro il raggio (vince il bacino più vicino).
  const fromRegion = new Map<Province, { resource: MainResourceId; km: number; minimum?: number }>();
  for (const [, resource, lng, lat, km, minimum] of config.regions) {
    const at: LngLat = [lng, lat];
    const home = provinceAt(at);
    if (home) fromRegion.set(home, { resource, km: -1, minimum });
    for (const p of provinces) {
      const d = haversineKm(p.center, at);
      if (d > km) continue;
      const best = fromRegion.get(p);
      if (!best || d < best.km) fromRegion.set(p, { resource, km: d, minimum });
    }
  }
  for (const [p, r] of fromRegion) {
    if (p.resource) continue;
    p.resource = r.resource;
    if (r.minimum) p.mainMinimum = r.minimum;
  }
  // Città fuori dai bacini: in ogni nazione la capitale fa beni e le prime città coprono beni, metallo e cibo (come in
  // Europa: anche una nazione povera mantiene la sua fanteria); le altre beni se ricche, cibo se povere.
  for (const nation of new Set(provinces.map((p) => p.nation))) {
    const cities = provinces
      .filter((p) => p.nation === nation && p.type === "urban")
      .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.population - a.population || a.id.localeCompare(b.id));
    const has = new Set(provinces.filter((p) => p.nation === nation).map((p) => p.resource));
    for (const city of cities) {
      if (city.resource) continue;
      const missing = city.isCapital ? "goods" : (["goods", "food", "metal"] as const).find((r) => !has.has(r));
      city.resource = missing ?? (city.gdpPerCapita >= config.richCityGdp ? "goods" : "food");
      has.add(city.resource);
    }
  }
  const weighted = Object.entries(config.ruralWeights) as [MainResourceId, number][];
  const totalWeight = weighted.reduce((s, [, w]) => s + w, 0);
  for (const p of provinces) {
    if (p.type !== "rural" || p.resource) continue;
    if (hash01(`${p.id}#share`) >= config.ruralShare) continue;
    let pick = hash01(`${p.id}#kind`) * totalWeight;
    for (const [resource, weight] of weighted) {
      pick -= weight;
      if (pick < 0) {
        p.resource = resource;
        break;
      }
    }
  }
  // Ogni nazione ha almeno una provincia per ciascuna risorsa (la più popolosa ancora senza): niente Irlanda senza cibo.
  for (const nation of new Set(provinces.map((p) => p.nation))) {
    const own = provinces.filter((p) => p.nation === nation);
    for (const r of ["food", "goods", "metal"] as const) {
      if (own.some((p) => p.resource === r)) continue;
      const free = own.filter((p) => !p.resource).sort((a, b) => b.population - a.population)[0];
      if (free) free.resource = r;
    }
  }
}

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** Riduce una sequenza di tagli a un'etichetta leggibile: ["nord","est","nord"] → "nord-est" (come per l'Europa). */
function directionLabel(dirs: string[]): string {
  // Ogni taglio pesa la metà del precedente: ["nord","est","sud"] → più a nord che a sud → "nord-est".
  let y = 0;
  let x = 0;
  dirs.forEach((d, k) => {
    const w = 1 / 2 ** k;
    if (d === "nord") y += w;
    else if (d === "sud") y -= w;
    else if (d === "est") x += w;
    else x -= w;
  });
  const ns = y > 0.2 ? "nord" : y < -0.2 ? "sud" : "";
  const ew = x > 0.2 ? "est" : x < -0.2 ? "ovest" : "";
  return [ns, ew].filter(Boolean).join("-") || "centro";
}

/**
 * Abitanti del 1933 per cella. Ogni territorio ha il suo totale del 1933 (`config.economy`): la parte urbana si divide
 * secondo le città di oggi di Natural Earth che cadono nella cella, quella rurale secondo la superficie, più fitta nelle
 * regioni con più città (così il Sahara o l'interno dell'Australia restano quasi vuoti) e meno a nord. Le terre scoperte
 * hanno 1 abitante per km².
 */
function peoplePerCell(
  pieceOf: Int32Array,
  pieces: { unit: number; region: number }[],
  units: Unit[],
  places: FeatureCollection<Point, PlaceProps>,
  width: number,
  height: number,
): Float64Array {
  const n = pieceOf.length;
  const towns = new Float64Array(n);
  for (const f of places.features) {
    const col = Math.floor((f.properties.LONGITUDE - BBOX[0]) / STEP);
    const row = Math.floor((BBOX[3] - f.properties.LATITUDE) / STEP);
    if (col < 0 || row < 0 || col >= width || row >= height) continue;
    const i = row * width + col;
    if (pieceOf[i]! >= 0) towns[i] = towns[i]! + Math.max(0, f.properties.POP_MAX);
  }
  // Densità delle città per regione e per territorio.
  const regionTowns = new Map<number, number>();
  const regionKm2 = new Map<number, number>();
  const unitTowns = new Float64Array(units.length + 1);
  const unitKm2 = new Float64Array(units.length + 1);
  for (let i = 0; i < n; i++) {
    const p = pieceOf[i]!;
    if (p < 0) continue;
    const { unit, region } = pieces[p]!;
    const km2 = cellKm2(Math.floor(i / width));
    regionTowns.set(region, (regionTowns.get(region) ?? 0) + towns[i]!);
    regionKm2.set(region, (regionKm2.get(region) ?? 0) + km2);
    unitTowns[unit] = unitTowns[unit]! + towns[i]!;
    unitKm2[unit] = unitKm2[unit]! + km2;
  }
  const rural = new Float64Array(n);
  const unitRural = new Float64Array(units.length + 1);
  for (let i = 0; i < n; i++) {
    const p = pieceOf[i]!;
    if (p < 0) continue;
    const { unit, region } = pieces[p]!;
    const row = Math.floor(i / width);
    const lat = BBOX[3] - (row + 0.5) * STEP;
    const unitDensity = unitTowns[unit]! / Math.max(1, unitKm2[unit]!);
    const regionDensity = (regionTowns.get(region) ?? 0) / Math.max(1, regionKm2.get(region) ?? 1);
    const rel = unitDensity > 0 ? Math.min(5, regionDensity / unitDensity) : 1;
    rural[i] = cellKm2(row) * (0.15 + 0.85 * rel) * northFactor(Math.abs(lat));
    unitRural[unit] = unitRural[unit]! + rural[i]!;
  }
  const people = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = pieceOf[i]!;
    if (p < 0) continue;
    const unit = pieces[p]!.unit;
    const e = units[unit - 1]!.econ;
    if (!e) {
      people[i] = cellKm2(Math.floor(i / width));
      continue;
    }
    const urban = unitTowns[unit]! > 0 ? e.urban : 0;
    people[i] = (e.pop * urban * towns[i]!) / Math.max(1, unitTowns[unit]!) + (e.pop * (1 - urban) * rural[i]!) / Math.max(1e-9, unitRural[unit]!);
  }
  return people;
}

/** Densità rurale relativa al clima: piena fino a 55° di latitudine, quasi nulla oltre il 66° (come per l'Europa). */
function northFactor(lat: number): number {
  return lat <= 55 ? 1 : Math.max(0.05, 1 - ((lat - 55) / 11) * 0.95);
}

function insertSorted(heap: [number, number, number][], item: [number, number, number]): void {
  let lo = 0;
  let hi = heap.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (heap[mid]![0] < item[0]) lo = mid + 1;
    else hi = mid;
  }
  heap.splice(lo, 0, item);
}

function cellKm2(row: number): number {
  return STEP * 111.32 * Math.cos(((BBOX[3] - (row + 0.5) * STEP) * Math.PI) / 180) * STEP * 110.57;
}

/** Toglie (mette a -1) le terre staccate più piccole di `minKm2` (celle collegate in 8 direzioni, anche oltre il bordo). */
/** Il valore positivo più vicino a (c0, r0) entro `radius` celle, o 0. */
function nearestValue(cells: ArrayLike<number>, width: number, height: number, c0: number, r0: number, radius: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let dr = -radius; dr <= radius; dr++)
    for (let dc = -radius; dc <= radius; dc++) {
      const r = r0 + dr;
      if (r < 0 || r >= height) continue;
      const v = cells[r * width + ((c0 + dc + width) % width)]!;
      const d = dr * dr + dc * dc;
      if (v > 0 && d < bestD) [best, bestD] = [v, d];
    }
  return best;
}

function dropSmallIslands(pieceOf: Int32Array, width: number, height: number, minKm2: number, keepCells: Set<number>): number {
  const seen = new Uint8Array(pieceOf.length);
  const stack: number[] = [];
  const part: number[] = [];
  let dropped = 0;
  for (let start = 0; start < pieceOf.length; start++) {
    if (seen[start] || pieceOf[start]! < 0) continue;
    part.length = 0;
    stack.push(start);
    seen[start] = 1;
    let km2 = 0;
    while (stack.length) {
      const i = stack.pop()!;
      part.push(i);
      const r = Math.floor(i / width);
      const c = i % width;
      km2 += cellKm2(r);
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          if (rr < 0 || rr >= height) continue;
          const j = rr * width + ((c + dc + width) % width);
          if (seen[j] || pieceOf[j]! < 0) continue;
          seen[j] = 1;
          stack.push(j);
        }
    }
    if (km2 >= minKm2 || part.some((i) => keepCells.has(i))) continue;
    for (const i of part) pieceOf[i] = -1;
    dropped += part.length;
  }
  return dropped;
}

// --- Rete di movimento ---------------------------------------------------------------------------------------------

function buildNav(raster: Raster, provinces: Province[], idOf: Map<number, string>): NavData {
  const width = Math.round(360 / NAV_STEP);
  const height = Math.round((BBOX[3] - BBOX[1]) / NAV_STEP);
  const index = new Map(provinces.map((p, i) => [p.id, i]));
  const province = new Uint16Array(width * height);
  const zone = new Uint8Array(width * height);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++) {
      const lng = BBOX[0] + (c + 0.5) * NAV_STEP;
      const lat = BBOX[3] - (r + 0.5) * NAV_STEP;
      const v = raster.valueAt(lng, lat);
      const id = idOf.get(v);
      if (id) province[r * width + c] = index.get(id)! + 1;
      else if (v === SEA || v === EMPTY) zone[r * width + c] = 1;
    }
  // Approdo: la cella di mare più vicina al centro, entro 3°.
  const harbor = new Int32Array(provinces.length).fill(-1);
  provinces.forEach((p, i) => {
    if (!p.coastal) return;
    const c0 = Math.floor((p.center[0] - BBOX[0]) / NAV_STEP);
    const r0 = Math.floor((BBOX[3] - p.center[1]) / NAV_STEP);
    let best = Infinity;
    const reach = Math.round(3 / NAV_STEP);
    for (let dr = -reach; dr <= reach; dr++)
      for (let dc = -reach; dc <= reach; dc++) {
        const r = r0 + dr;
        if (r < 0 || r >= height) continue;
        const cell = r * width + ((c0 + dc + width) % width);
        if (!zone[cell]) continue;
        const d = dr * dr + dc * dc;
        if (d < best) [best, harbor[i]] = [d, cell];
      }
  });
  return {
    mapId: "world-1939",
    provinceIds: provinces.map((p) => p.id),
    grid: { bbox: [BBOX[0], BBOX[1], BBOX[0] + width * NAV_STEP, BBOX[3]], step: NAV_STEP, width, height, province, blocked: new Uint8Array(width * height), wrap: true },
    roads: { nodes: new Float64Array(), nodeCell: new Int32Array(), edgeA: new Int32Array(), edgeB: new Int32Array(), edgeKind: new Uint8Array(), edgeBridge: new Int32Array() },
    bridges: [],
    rivers: [],
    sea: { zone, strait: new Uint8Array(width * height), zones: [{ id: "ocean", name: "Oceano", label: [-150, 0] }], straits: [], harbor, borders: [] },
  } as NavData;
}

/**
 * Il centro di ogni provincia (il nodo della rete, dove si conquista) deve stare in una cella della provincia: con celle
 * di 0,25° il centro di una città sulla costa cade spesso in una cella di mare, e quello di una città vicina al confine
 * in una cella della provincia accanto (Pechino in quella di Zhuozhou). Per il gioco la provincia diventava
 * irraggiungibile via terra. La cella del centro passa alla provincia (una cella di mare resta navigabile: è costa);
 * se due centri cadono nella stessa cella, il secondo va al centro della cella della sua provincia più vicina.
 */
function centersInTheirCells(nav: NavData, provinces: Province[]) {
  const { width, height, step, bbox } = nav.grid;
  const cellOf = (p: LngLat) => cellAt(nav, p);
  const claimed = new Map<number, string>();
  // Prima chi è già nella sua cella, così non la perde.
  const order = provinces.map((p, i) => ({ p, i, cell: cellOf(p.center) }));
  order.sort((a, b) => Number(nav.grid.province[b.cell] === b.i + 1) - Number(nav.grid.province[a.cell] === a.i + 1));
  let stamped = 0;
  let moved = 0;
  for (const { p, i, cell } of order) {
    if (cell < 0) continue;
    if (nav.grid.province[cell] === i + 1 && !claimed.has(cell)) {
      claimed.set(cell, p.id);
      continue;
    }
    if (!claimed.has(cell)) {
      nav.grid.province[cell] = i + 1;
      claimed.set(cell, p.id);
      stamped++;
      continue;
    }
    // Cella già presa dal centro di un'altra provincia: il centro della cella più vicina della provincia.
    const r0 = Math.floor(cell / width);
    const c0 = cell % width;
    let best = -1;
    let bestD = Infinity;
    for (let dr = -8; dr <= 8; dr++)
      for (let dc = -8; dc <= 8; dc++) {
        const r = r0 + dr;
        if (r < 0 || r >= height) continue;
        const k = r * width + ((c0 + dc + width) % width);
        if (nav.grid.province[k] !== i + 1 || claimed.has(k)) continue;
        const d = dr * dr + dc * dc;
        if (d < bestD) [bestD, best] = [d, k];
      }
    if (best < 0) {
      console.log(`  ${p.name}: nessuna cella libera per il centro`);
      continue;
    }
    p.center = round2([bbox[0] + ((best % width) + 0.5) * step, bbox[3] - (Math.floor(best / width) + 0.5) * step]);
    claimed.set(best, p.id);
    moved++;
  }
  console.log(`  centri: ${stamped} celle passate alla provincia del centro, ${moved} centri spostati in una cella della loro provincia`);
}

/** Niente traghetti dove la storia li vieta: la Manica, Gibilterra, il Bab el-Mandeb, lo stretto di Bering, La Pérouse. */
function noFerry(a: Province, b: Province): boolean {
  if (a.nation === b.nation) return false;
  const pair = [a.nation, b.nation].sort().join("|");
  return !["DNK|SWE", "GER|DNK", "DNK|GER"].includes(pair);
}

/**
 * Stretti e canali che la griglia tappa (o che contano per chi li controlla): le celle lungo il canale diventano
 * navigabili, anche dove sono terra di una provincia, e portano lo stretto. Le rive sono le province che lo toccano:
 * chi è in guerra con loro non passa (`closedStraits`).
 */
const STRAITS: { id: string; name: string; channel: LngLat[] }[] = [
  { id: "gibraltar", name: "Stretto di Gibilterra", channel: [[-5.75, 35.95], [-5.35, 35.98]] },
  { id: "oresund", name: "Øresund", channel: [[12.4, 56.35], [12.65, 56.04], [12.75, 55.6], [12.9, 55.2]] },
  { id: "great-belt", name: "Grande Belt", channel: [[10.9, 55.95], [11.0, 55.35], [10.95, 54.85], [11.1, 54.5]] },
  { id: "bosporus", name: "Bosforo", channel: [[29.2, 41.6], [29.06, 41.12], [28.85, 40.8]] },
  { id: "dardanelles", name: "Dardanelli", channel: [[25.8, 39.95], [26.2, 40.05], [26.45, 40.22], [26.75, 40.45], [27.3, 40.7]] },
  { id: "messina", name: "Stretto di Messina", channel: [[15.7, 38.4], [15.62, 38.2], [15.5, 37.9]] },
  { id: "suez", name: "Canale di Suez", channel: [[32.4, 31.6], [32.3, 30.9], [32.35, 30.4], [32.56, 29.9], [32.75, 29.3], [33.2, 28.6], [33.9, 27.6]] },
  { id: "panama", name: "Canale di Panama", channel: [[-80.0, 9.65], [-79.9, 9.2], [-79.6, 8.95], [-79.45, 8.6]] },
  { id: "bab-el-mandeb", name: "Bab el-Mandeb", channel: [[42.6, 13.8], [43.1, 13.0], [43.35, 12.6], [43.9, 12.1], [44.3, 11.9]] },
  { id: "kerch", name: "Stretto di Kerč", channel: [[36.5, 45.6], [36.6, 45.3], [36.5, 44.9]] },
];
/** Baie che la griglia chiude: si aprono soltanto, senza essere uno stretto da controllare. */
const BAYS: LngLat[][] = [[[139.8, 35.55], [139.75, 35.3], [139.65, 35.0]]];

function carveStraits(nav: NavData) {
  const sea = nav.sea!;
  for (const line of BAYS)
    for (let i = 1; i < line.length; i++) {
      const n = Math.ceil(flatKm(line[i - 1]!, line[i]!));
      for (let t = 0; t <= n; t++) sea.zone[cellAt(nav, lerpLngLat(line[i - 1]!, line[i]!, t / n))] = 1;
    }
  STRAITS.forEach((s, k) => {
    const shores = new Set<string>();
    const cells: number[] = [];
    for (let i = 1; i < s.channel.length; i++) {
      const [a, b] = [s.channel[i - 1]!, s.channel[i]!];
      const n = Math.ceil(flatKm(a, b));
      for (let t = 0; t <= n; t++) {
        const cell = cellAt(nav, lerpLngLat(a, b, t / n));
        const last = cells.at(-1);
        if (cell === last) continue;
        // Mai in diagonale: le navi non tagliano gli angoli di terra.
        if (last !== undefined && cell % nav.grid.width !== last % nav.grid.width && Math.floor(cell / nav.grid.width) !== Math.floor(last / nav.grid.width))
          cells.push(Math.floor(last / nav.grid.width) * nav.grid.width + (cell % nav.grid.width));
        cells.push(cell);
      }
    }
    for (const cell of cells) {
      sea.zone[cell] = 1;
      sea.strait[cell] = k + 1;
      for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = neighborCell(nav, cell % nav.grid.width, Math.floor(cell / nav.grid.width), dc, dr);
        const p = n < 0 ? 0 : nav.grid.province[n]!;
        if (p) shores.add(nav.provinceIds[p - 1]!);
      }
    }
    sea.straits.push({ id: s.id, name: s.name, at: s.channel[Math.floor(s.channel.length / 2)]!, provinces: [...shores].sort() });
    console.log(`  ${s.name}: ${cells.length} celle, rive ${[...shores].join(", ")}`);
  });
}

/** Celle del mare aperto: i mari grandi e collegati, non gli specchi d'acqua chiusi tra le province. */
function openSeaCells(nav: NavData): Set<number> {
  const zone = nav.sea!.zone;
  const { width, height } = nav.grid;
  const seen = new Uint8Array(zone.length);
  const out = new Set<number>();
  for (let i = 0; i < zone.length; i++) {
    if (!zone[i] || seen[i]) continue;
    const part = [i];
    seen[i] = 1;
    for (let k = 0; k < part.length; k++) {
      const c = part[k]! % width;
      const r = Math.floor(part[k]! / width);
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = neighborCell(nav, c, r, dc, dr);
        if (n < 0 || seen[n] || !zone[n] || r + dr >= height) continue;
        seen[n] = 1;
        part.push(n);
      }
    }
    if (part.length >= OPEN_SEA_CELLS) for (const k of part) out.add(k);
  }
  return out;
}

/**
 * Il motore legge il territorio dalla griglia: le celle dove passa una strada vanno a una delle sue due province, così
 * un'armata sulla strada non risulta mai in un paese terzo perché la cella è a cavallo del confine.
 */
function roadsInTheirCells(nav: NavData, links: ProvinceLink[]) {
  const index = new Map(nav.provinceIds.map((id, i) => [id, i + 1]));
  const centers = new Set<number>();
  const want = new Map<number, Map<number, number>>();
  for (const l of links) {
    const [a, b] = [index.get(l.a)!, index.get(l.b) ?? 0];
    centers.add(cellAt(nav, l.points[0]!));
    if (b) centers.add(cellAt(nav, l.points.at(-1)!));
    const total = l.points.slice(1).reduce((s, q, i) => s + flatKm(l.points[i]!, q), 0);
    let gone = 0;
    for (let i = 1; i < l.points.length; i++) {
      const [p, q] = [l.points[i - 1]!, l.points[i]!];
      const km = flatKm(p, q);
      const n = Math.max(1, Math.ceil(km));
      if (!l.sea?.[i - 1])
        for (let k = 0; k < n; k++) {
          const cell = cellAt(nav, lerpLngLat(p, q, (k + 0.5) / n));
          const now = nav.grid.province[cell]!;
          // Nella cella di una delle due resta com'è; altrimenti alla più vicina lungo la strada.
          const owner = now === a || now === b ? now : b && gone + (km * (k + 0.5)) / n > total / 2 ? b : a;
          const votes = want.get(cell) ?? new Map<number, number>();
          votes.set(owner, (votes.get(owner) ?? 0) + km / n);
          want.set(cell, votes);
        }
      gone += km;
    }
  }
  let moved = 0;
  for (const [cell, votes] of want) {
    if (centers.has(cell)) continue;
    const best = [...votes].sort((x, y) => y[1] - x[1])[0]![0];
    if (nav.grid.province[cell] === best) continue;
    nav.grid.province[cell] = best;
    moved++;
  }
  console.log(`  celle di confine date alla provincia della strada: ${moved}`);
}

/**
 * L'approdo per le navi è la cella di mare aperto più vicina al puntino sulla costa, se si può con il centro fuori dalle
 * province disegnate: lì si vede la flotta in porto.
 */
function harborsOfRoads(nav: NavData, links: ProvinceLink[], sea: Set<number>, onLand: (p: LngLat) => boolean) {
  const harbor = nav.sea!.harbor;
  harbor.fill(-1);
  const index = new Map(nav.provinceIds.map((id, i) => [id, i]));
  for (const l of links) {
    if (!l.harbor) continue;
    const at = l.points.at(-1)!;
    const home = cellAt(nav, at);
    const i = index.get(l.a)!;
    let best = Infinity;
    for (let dr = -5; dr <= 5; dr++)
      for (let dc = -5; dc <= 5; dc++) {
        const cell = neighborCell(nav, home % nav.grid.width, Math.floor(home / nav.grid.width), dc, dr);
        if (cell < 0 || !sea.has(cell)) continue;
        const km = flatKm(at, cellCenter(nav, cell));
        if (km >= best) continue;
        const cost = km + (onLand(cellCenter(nav, cell)) ? 30 : 0);
        if (cost < best) [best, harbor[i]] = [cost, cell];
      }
    if (harbor[i]! < 0) console.log(`  ! approdo senza mare davanti: ${l.a}`);
  }
}

// --- Varie ---------------------------------------------------------------------------------------------------------

function report(provinces: Province[], nations: Nation[], borders: number, links: number) {
  console.log(`· ${provinces.length} province, ${nations.length} nazioni, ${borders} tratti di confine, ${links} collegamenti`);
  const cities = new Map<string, number>();
  for (const p of provinces) if (p.type === "urban") cities.set(p.nation, (cities.get(p.nation) ?? 0) + 1);
  console.log(`  città: ${[...cities.values()].reduce((a, b) => a + b, 0)}; ${[...cities].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([n, c]) => `${n} ${c}`).join(", ")}`);
  const people = new Map<string, number>();
  for (const p of provinces) people.set(p.nation, (people.get(p.nation) ?? 0) + p.population);
  console.log(`  abitanti (milioni): ${[...people].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, c]) => `${n} ${Math.round(c / 1000)}`).join(", ")}`);
  const count = new Map<string, number>();
  for (const p of provinces) count.set(p.nation, (count.get(p.nation) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 14);
  console.log(`  province per nazione: ${top.map(([n, c]) => `${n} ${c}`).join(", ")}`);
  const areas = provinces.map((p) => p.areaKm2).sort((a, b) => a - b);
  const q = (f: number) => areas[Math.floor(f * (areas.length - 1))]!.toLocaleString("it-IT");
  console.log(`  superficie (km²): mediana ${q(0.5)}, 10% ${q(0.1)}, 90% ${q(0.9)}, massima ${q(1)}`);
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function parseDate(s: string): number {
  // "31.12.1885 23:00:00": giorno.mese.anno
  const [d, m, y] = s.split(" ")[0]!.split(".").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) + 86400000;
}

function visualCenter(shape: Shape): LngLat {
  const polys = shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates;
  const largest = polys.reduce((a, b) => (turf.area(turf.polygon(b)) > turf.area(turf.polygon(a)) ? b : a));
  const [lng, lat] = polylabel(largest as number[][][], 0.01);
  return round2([lng!, lat!]);
}

function colorOf(id: string): string {
  // Colore tenue (HSL con saturazione 35% e luce 62%) scritto in esadecimale come quelli dell'Europa.
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const s = 0.35;
  const l = 0.62;
  const f = (k0: number) => {
    const k = (k0 + hue / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let k = 2; used.has(id); k++) id = `${base}_${k}`;
  used.add(id);
  return id;
}

function round4(p: LngLat): LngLat {
  return [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
}

function round2(p: LngLat): LngLat {
  return [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
}

main();
