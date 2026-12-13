// Genera la bozza della mappa "Europa 1933".
//
// Passi:
//  1. confini degli stati al 1933 da CShapes 2.0;
//  2. suddivisioni amministrative moderne da Natural Earth (pubblico dominio),
//     ritagliate dentro i confini del 1933 → "pezzi";
//  3. pezzi e confini disegnati su una griglia per trovare chi confina con chi;
//  4. i pezzi troppo piccoli vengono accorpati ai vicini della stessa nazione → province;
//  5. capitali e città principali diventano province urbane;
//  6. output: map.json (dati di gioco), provinces.geojson (forme), preview.html (controllo a occhio).
//
// Uso: npm run map:build   (dalla radice del progetto)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as turf from "@turf/turf";
import polylabel from "polylabel";
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon, Position } from "geojson";
import { haversineKm, type LngLat, type MainResourceId, type MapData, type Nation, type Province } from "@waw/shared";
import { EMPTY, FOREIGN_LAND, Raster, SEA } from "./lib/raster.js";
import { renderPreview } from "./lib/preview.js";
import { OUTSIDE_FOREIGN, provinceTopology } from "./lib/topology.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = join(ROOT, "raw");
const OUT = join(ROOT, "maps", "europe-1933");

const SOURCES = {
  cshapes: { file: "cshapes-2.0.geojson", url: "https://icr.ethz.ch/data/cshapes/CShapes-2.0.geojson" },
  admin1: {
    file: "ne_10m_admin_1_states_provinces.geojson",
    url: "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson",
  },
  cities: {
    file: "ne_10m_populated_places.geojson",
    url: "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places.geojson",
  },
};

/** Semplificazione delle forme in ingresso (gradi, ~1 km). */
const INPUT_SIMPLIFY = 0.01;
/** Semplificazione delle forme in uscita per il client (gradi, ~2 km). */
const OUTPUT_SIMPLIFY = 0.02;
/** Passo della griglia fine da cui si ricavano le forme con i lati in comune (gradi, ~1 km). */
const SHAPE_STEP = 0.01;
/** Passate di riempimento delle fessure tra le forme (celle): chiude fessure fino a ~6 km, i laghi più larghi restano. */
const GAP_FILL_PASSES = 3;
/** Pezzi staccati di una provincia sotto questa grandezza (celle) passano al vicino. */
const MIN_PART_CELLS = 8;
/** Un pezzo di suddivisione è considerato "tutto dentro" una nazione oltre questa quota. */
const DOMINANT_SHARE = 0.95;
/** Pezzi di bordo più piccoli di così (e sotto il 5% della suddivisione) sono scarti di ritaglio. */
const SLIVER_KM2 = 500;
/** Confine in comune minimo (km) per considerare due province confinanti. */
const MIN_SHARED_BORDER_KM = 2;
/** Contatti minimi con celle di mare per considerare una provincia costiera. */
const MIN_COAST_CONTACTS = 4;
/** Un'area d'acqua è "mare" (e non lago o fessura) sopra questa superficie, in celle della griglia. */
const MIN_SEA_CELLS = 20000;
/** Estensione massima di una provincia accorpata: questo fattore × √(area massima), in km. */
const MAX_SPAN_FACTOR = 1.6;

interface NationConfig {
  gwcode: number;
  id: string;
  name: string;
  color: string;
  minProvinceAreaKm2?: number;
  maxProvinceAreaKm2?: number;
  /** Suddivisioni di questi stati moderni (codici ISO a3) non entrano in questa nazione, es. l'Asia centrale per l'URSS. */
  excludeModernCountries?: string[];
}

interface MapConfig {
  id: string;
  name: string;
  date: string;
  bbox: [number, number, number, number];
  rasterStepDeg: number;
  minProvinceAreaKm2: number;
  maxProvinceAreaKm2: number;
  /** Le nazioni abbastanza grandi hanno almeno questo numero di province. */
  minProvincesPerNation: number;
  urban: {
    maxPerNation: number;
    areaPerCityKm2: number;
    /** Città in più, per nazione (nome in Natural Earth), oltre a quelle scelte per popolazione. */
    extra?: Record<string, string[]>;
    /**
     * Città scambiate, per nazione: quando la scelta per popolazione prenderebbe la prima, prende la seconda
     * (5/12/2026: Odessa al posto di Baku, il Caspio non è più un mare).
     */
    replace?: Record<string, Record<string, string>>;
  };
  /**
   * Laghi: distese d'acqua grandi che non contano come mare (un punto dentro ciascuna). Le province sulle loro rive non
   * sono costiere: niente approdi né cantieri navali (5/12/2026: il Caspio, inutile in una mappa dell'Europa).
   */
  lakes?: { name: string; at: LngLat }[];
  /** Nomi di province cambiati a mano, per id (5/12/2026: ROU_odessa è il Budjak, Odessa è la città sovietica). */
  renameProvinces?: Record<string, string>;
  cityProvinces: CityProvinceConfig;
  nations: NationConfig[];
  renames: Record<string, string>;
  resources: ResourceConfig;
  economy: EconomyStats;
}

/**
 * Province-città: la città viene ritagliata dalla sua provincia (forma irregolare intorno al centro) e diventa una
 * provincia piccola a sé; il resto diventa la campagna, con il nome della regione storica e il nodo sul centro
 * abitato più grande (`countryside`, per id della provincia urbana di partenza).
 */
interface CityProvinceConfig {
  /** Province urbane più piccole di così restano tutte città. */
  minAreaKm2: number;
  /** Raggio medio della città: `base` km per 300.000 abitanti, `perDoubling` km in più a ogni raddoppio, tra min e max. */
  radiusKm: { base: number; perDoubling: number; min: number; max: number };
  countryside: Record<string, { name: string; node: LngLat; town?: string }>;
}

interface ResourceConfig {
  cityOrder: MainResourceId[];
  ruralShare: number;
  ruralWeights: Record<MainResourceId, number>;
  overrides: Record<string, MainResourceId>;
}

interface EconomyStats {
  nations: Record<string, { population: number; urbanShare: number; gdpPerCapita: number; oilReserve?: number; oilConcessionPerDay?: number }>;
  populationOverrides: Record<string, number>;
  regionalDevelopment: Record<string, number>;
  oilFields: Record<string, number>;
}

type Shape = Polygon | MultiPolygon;

interface Piece {
  index: number;
  nation: string;
  geometry: Shape;
  areaKm2: number;
  name: string;
  region: string;
  /** Codice della suddivisione Natural Earth da cui viene il pezzo. */
  source: string;
}

// ---------------------------------------------------------------------------

async function main() {
  const config = JSON.parse(readFileSync(join(OUT, "config.json"), "utf8")) as MapConfig;
  // Nomi storici al posto di quelli moderni; il confronto ignora maiuscole e spazi doppi.
  const renames = new Map(Object.entries(config.renames).map(([k, v]) => [k.toLowerCase(), v]));
  const rename = (s: string) => {
    const clean = s.replace(/\s+/g, " ").trim();
    const out = renames.get(clean.toLowerCase()) ?? clean;
    return out.charAt(0).toUpperCase() + out.slice(1);
  };
  const nationConfig = (id: string) => config.nations.find((n) => n.id === id)!;
  await ensureSources();

  // 1. Confini degli stati alla data scelta.
  console.log("· Confini degli stati al", config.date);
  const cshapes = readJson<FeatureCollection<Shape, Record<string, any>>>(SOURCES.cshapes.file);
  const date = config.date.split("-").map(Number) as [number, number, number];
  const alive = cshapes.features.filter((f) => {
    const p = f.properties;
    return compareDate([p.gwsyear, p.gwsmonth, p.gwsday], date) <= 0 && compareDate(date, [p.gweyear, p.gwemonth, p.gweday]) <= 0;
  });
  const bboxPoly = turf.bboxPolygon(config.bbox);

  const nationShapes = new Map<string, Feature<Shape>>();
  const nationByGw = new Map(config.nations.map((n) => [n.gwcode, n]));
  const capitals = new Map<string, { name: string; at: LngLat }>();
  const foreignLand: Shape[] = [];
  for (const f of alive) {
    const clipped = clipToBbox(f, config.bbox);
    if (!clipped) continue;
    const n = nationByGw.get(f.properties.gwcode);
    if (!n) {
      foreignLand.push(clipped.geometry);
      continue;
    }
    nationShapes.set(n.id, simplify(clipped));
    capitals.set(n.id, { name: rename(f.properties.capname), at: [f.properties.caplong, f.properties.caplat] });
  }
  const missing = config.nations.filter((n) => !nationShapes.has(n.id));
  if (missing.length) throw new Error(`Nazioni non trovate in CShapes alla data: ${missing.map((n) => n.id).join(", ")}`);

  // 2. Suddivisioni amministrative ritagliate dentro i confini del 1933.
  console.log("· Ritaglio delle suddivisioni amministrative");
  const admin1 = readJson<FeatureCollection<Shape, Record<string, any>>>(SOURCES.admin1.file);
  const nationBboxes = [...nationShapes].map(([id, f]) => ({ id, f, bbox: turf.bbox(f) }));
  const pieces: Piece[] = [];
  const excludedLand: Shape[] = [];
  let failures = 0;
  for (const raw of admin1.features) {
    if (!raw.geometry || !bboxOverlap(turf.bbox(raw), config.bbox)) continue;
    const a = simplify(raw);
    const aBbox = turf.bbox(a);
    const aArea = turf.area(a) / 1e6;
    const name = rename(raw.properties.name_it || raw.properties.name || raw.properties.adm1_code);
    const region = String(raw.properties.region ?? "");
    const source = String(raw.properties.adm1_code);

    const parts: { nation: string; geometry: Shape; areaKm2: number }[] = [];
    for (const n of nationBboxes) {
      if (!bboxOverlap(aBbox, n.bbox)) continue;
      if (nationConfig(n.id).excludeModernCountries?.includes(raw.properties.adm0_a3)) {
        excludedLand.push(a.geometry);
        continue;
      }
      let inter: Feature<Shape> | null = null;
      try {
        inter = turf.intersect(turf.featureCollection([a, n.f]));
      } catch {
        failures++;
      }
      if (inter) parts.push({ nation: n.id, geometry: inter.geometry, areaKm2: turf.area(inter) / 1e6 });
    }
    if (!parts.length) continue;
    parts.sort((x, y) => y.areaKm2 - x.areaKm2);
    const top = parts[0]!;
    if (top.areaKm2 / aArea >= DOMINANT_SHARE) {
      // Quasi tutta dentro una nazione: teniamo la forma intera, con la costa di Natural Earth.
      const inBbox = clipToBbox(a, config.bbox);
      if (inBbox) pieces.push({ index: pieces.length, nation: top.nation, geometry: inBbox.geometry, areaKm2: turf.area(inBbox) / 1e6, name, region, source });
      continue;
    }
    // Una suddivisione tagliata da un confine può restare in più parti separate
    // (es. la Carelia moderna dentro la Finlandia del 1933): ogni parte diventa un pezzo a sé.
    for (const part of parts) {
      const polys = part.geometry.type === "Polygon" ? [part.geometry.coordinates] : part.geometry.coordinates;
      for (const coordinates of polys) {
        const geometry: Polygon = { type: "Polygon", coordinates };
        const areaKm2 = turf.area(geometry) / 1e6;
        if (areaKm2 < SLIVER_KM2 && areaKm2 / aArea < 0.05) continue;
        pieces.push({ index: pieces.length, nation: part.nation, geometry, areaKm2, name, region, source });
      }
    }
  }
  console.log(`  ${pieces.length} pezzi${failures ? ` (${failures} ritagli falliti, ignorati)` : ""}`);

  // Le suddivisioni troppo grandi (es. Russia settentrionale) vengono tagliate a metà finché serve.
  const maxArea = (nation: string) => nationConfig(nation).maxProvinceAreaKm2 ?? config.maxProvinceAreaKm2;
  const splitPieces: Piece[] = [];
  for (const p of pieces) {
    for (const part of splitOversized(p, maxArea(p.nation))) splitPieces.push({ ...part, index: splitPieces.length });
  }
  console.log(`  ${splitPieces.length - pieces.length} pezzi in più dopo il taglio di quelli troppo grandi`);
  pieces.length = 0;
  pieces.push(...splitPieces);

  // 3. Griglia: terra straniera, poi i pezzi (valore = indice + 1).
  console.log("· Calcolo dei confini sulla griglia");
  const raster = new Raster(config.bbox, config.rasterStepDeg);
  for (const g of [...foreignLand, ...excludedLand]) raster.fill(g, FOREIGN_LAND);
  for (const p of pieces) raster.fill(p.geometry, p.index + 1);
  raster.markSea(MIN_SEA_CELLS);
  markLakes(raster, config.lakes ?? []);
  const pieceContacts = new Map<number, Map<number, number>>(); // pezzo -> vicino -> contatti
  const seaContacts = new Map<number, number>();
  for (const [key, count] of raster.contacts()) {
    const [a, b] = key.split("|").map(Number) as [number, number];
    if (a <= 0 && b <= 0) continue;
    if (a === FOREIGN_LAND || b === FOREIGN_LAND || a === EMPTY || b === EMPTY) continue;
    if (a === SEA || b === SEA) {
      const other = a === SEA ? b : a;
      if (other > 0) seaContacts.set(other - 1, (seaContacts.get(other - 1) ?? 0) + count);
      continue;
    }
    link(pieceContacts, a - 1, b - 1, count);
    link(pieceContacts, b - 1, a - 1, count);
  }

  // 4. Accorpamento dei pezzi piccoli con i vicini della stessa nazione.
  console.log("· Accorpamento in province");
  // Le nazioni piccole ma non minuscole (es. Paesi Bassi) abbassano la soglia per avere
  // almeno `minProvincesPerNation` province; quelle minuscole (es. Lussemburgo) restano una provincia.
  const nationArea = new Map<string, number>();
  for (const p of pieces) nationArea.set(p.nation, (nationArea.get(p.nation) ?? 0) + p.areaKm2);
  const minArea = (nation: string) => {
    const base = nationConfig(nation).minProvinceAreaKm2 ?? config.minProvinceAreaKm2;
    const area = nationArea.get(nation) ?? 0;
    // Le province reali escono tra 1 e 2 volte la soglia: dividiamo con margine.
    return area >= 20000 ? Math.min(base, area / (config.minProvincesPerNation * 1.5)) : base;
  };
  const groups = mergePieces(pieces, pieceContacts, minArea, maxArea);
  // Le isole minuscole senza vicini non diventano province.
  const kept = groups.filter((g) => g.areaKm2 >= SLIVER_KM2 || g.neighbors.size > 0);
  console.log(`  ${kept.length} province (${groups.length - kept.length} isolotti scartati)`);

  // 5. Province, centri e città.
  const regionArea = new Map<string, number>();
  for (const p of pieces) if (p.region) regionArea.set(`${p.nation}|${p.region}`, (regionArea.get(`${p.nation}|${p.region}`) ?? 0) + p.areaKm2);
  const provinceOfPiece = new Map<number, Province>();
  const provinces: Province[] = [];
  const fullShapes = new Map<Province, Shape>();
  for (const g of kept) {
    const members = g.members.map((i) => pieces[i]!);
    const largest = members.reduce((a, b) => (b.areaKm2 > a.areaKm2 ? b : a));
    // Il nome della regione si usa solo se la provincia la copre quasi tutta (altrimenti nomi come "Central" si ripeterebbero).
    const sameRegion =
      members.length > 1 &&
      largest.region &&
      members.every((m) => m.region === largest.region) &&
      g.areaKm2 >= 0.8 * (regionArea.get(`${g.nation}|${largest.region}`) ?? Infinity);
    const name = rename(sameRegion ? largest.region : largest.name);
    const geometry = unionShapes(members.map((m) => m.geometry));
    const province: Province = {
      id: "", // assegnato alla fine, quando i nomi sono definitivi
      name,
      nation: g.nation,
      type: "rural",
      isCapital: false,
      terrain: null,
      resource: null,
      population: 0,
      gdpPerCapita: 0,
      center: visualCenter(geometry),
      areaKm2: Math.round(g.areaKm2),
      coastal: members.reduce((s, m) => s + (seaContacts.get(m.index) ?? 0), 0) >= MIN_COAST_CONTACTS,
      neighbors: [],
    };
    provinces.push(province);
    for (const m of members) provinceOfPiece.set(m.index, province);
    fullShapes.set(province, geometry);
  }

  // Molte città stanno sulla costa: se il punto cade in mare cerchiamo la cella di terra più vicina.
  const provinceAt = (at: LngLat) => {
    const step = config.rasterStepDeg;
    for (let r = 0; r <= 4; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const v = raster.valueAt(at[0] + dx * step, at[1] + dy * step);
          const p = v > 0 ? provinceOfPiece.get(v - 1) : undefined;
          if (p) return p;
        }
    return undefined;
  };

  // Città, ordinate per popolazione del 1950 (la più vicina all'epoca), altrimenti attuale.
  // POP1950 è espressa in migliaia.
  const population = (c: Feature<Point, Record<string, any>>) => (c.properties.POP1950 ? c.properties.POP1950 * 1000 : c.properties.POP_MAX || 0);
  const cities = readJson<FeatureCollection<Point, Record<string, any>>>(SOURCES.cities.file)
    .features.filter((c) => {
      const [lng, lat] = c.geometry.coordinates as LngLat;
      return bboxOverlap([lng, lat, lng, lat], config.bbox);
    })
    .sort((a, b) => population(b) - population(a));
  const cityName = (c: Feature<Point, Record<string, any>>) => rename(c.properties.NAME_IT || c.properties.NAME);
  /** Abitanti di ogni città scelta (per la grandezza della provincia-città). */
  const cityPop = new Map<Province, number>();

  // Capitali: posizione da CShapes, nome italiano dalla città di Natural Earth più vicina.
  const nations: (Omit<Nation, "capitalProvince"> & { capital?: Province })[] = config.nations.map((n) => {
    const cap = capitals.get(n.id)!;
    const near = cities
      .map((c) => ({ c, km: haversineKm(c.geometry.coordinates as LngLat, cap.at) }))
      .filter((x) => x.km < 30 && population(x.c) > 50000)
      .sort((a, b) => a.km - b.km)[0]?.c;
    const p = provinceAt(cap.at);
    if (p && p.nation === n.id) {
      makeUrban(p, near ? cityName(near) : cap.name, cap.at, true);
      cityPop.set(p, near ? population(near) : 0);
    }
    else console.warn(`  ! capitale di ${n.id} (${cap.name}) non trovata in una provincia della nazione`);
    const stats = config.economy.nations[n.id];
    return {
      id: n.id,
      name: n.name,
      color: n.color,
      ...(stats?.oilReserve ? { oilReserve: stats.oilReserve } : {}),
      ...(stats?.oilConcessionPerDay ? { oilConcessionPerDay: stats.oilConcessionPerDay } : {}),
      capital: p && p.nation === n.id ? p : undefined,
    };
  });

  // Città principali.
  for (const n of config.nations) {
    const area = provinces.filter((p) => p.nation === n.id).reduce((s, p) => s + p.areaKm2, 0);
    const target = Math.min(config.urban.maxPerNation, Math.max(1, Math.ceil(area / config.urban.areaPerCityKm2)));
    let count = provinces.filter((p) => p.nation === n.id && p.type === "urban").length;
    const swaps = config.urban.replace?.[n.id] ?? {};
    for (const found of cities) {
      if (count >= target) break;
      let c = found;
      const swap = swaps[found.properties.NAME] ?? swaps[found.properties.NAME_IT];
      if (swap) {
        const other = cities.find((x) => (x.properties.NAME === swap || x.properties.NAME_IT === swap) && provinceAt(x.geometry.coordinates as LngLat)?.nation === n.id);
        if (!other) {
          console.warn(`  ! città al posto di ${found.properties.NAME} non trovata: ${swap} (${n.id})`);
          continue;
        }
        c = other;
      } else if (Object.values(swaps).includes(found.properties.NAME) || Object.values(swaps).includes(found.properties.NAME_IT)) continue;
      const at = c.geometry.coordinates as LngLat;
      const p = provinceAt(at);
      if (!p || p.nation !== n.id || p.type === "urban") continue;
      makeUrban(p, cityName(c), at, false);
      cityPop.set(p, population(c));
      count++;
    }
  }

  // Città in più scelte a mano: diventano province-città ritagliate dalla provincia dove cadono.
  const extraCities: CityToCarve[] = [];
  for (const [nation, names] of Object.entries(config.urban.extra ?? {}))
    for (const name of names) {
      const c = cities.find((c) => (c.properties.NAME === name || c.properties.NAME_IT === name) && provinceAt(c.geometry.coordinates as LngLat)?.nation === nation);
      if (!c) {
        console.warn(`  ! città in più non trovata: ${name} (${nation})`);
        continue;
      }
      const at = c.geometry.coordinates as LngLat;
      extraCities.push({ province: provinceAt(at)!, name: cityName(c), at, population: population(c) });
    }

  // 5b. Province-città: ogni città si ritaglia dalla sua provincia, il resto diventa la campagna.
  console.log("· Province-città");
  const towns = cities.map((c) => ({ name: cityName(c), at: c.geometry.coordinates as LngLat, population: population(c) }));
  const pairs = carveCities(provinces, fullShapes, cityPop, extraCities, config.cityProvinces, towns);

  // ID leggibili e stabili, ricavati dai nomi definitivi.
  dedupeNames(provinces);
  const ids = new Set<string>();
  for (const p of provinces) p.id = uniqueId(`${p.nation}_${slug(p.name)}`, ids);
  // Nomi cambiati dopo gli id (l'id resta quello di prima, così i salvataggi non perdono la provincia).
  for (const p of provinces) if (config.renameProvinces?.[p.id]) p.name = config.renameProvinces[p.id]!;

  // Città → campagna, per id (dati economici scritti per la provincia di prima valgono per tutte e due).
  const pairIds = new Map([...pairs].map(([city, rural]) => [city.id, rural.id]));
  for (const [city, rural] of pairIds) console.log(`  ${city} → ${rural}`);

  // Confini e coste sulla griglia, con le province definitive.
  const finalRaster = new Raster(config.bbox, config.rasterStepDeg);
  for (const g of [...foreignLand, ...excludedLand]) finalRaster.fill(g, FOREIGN_LAND);
  provinces.forEach((p, i) => finalRaster.fill(fullShapes.get(p)!, i + 1));
  finalRaster.markSea(MIN_SEA_CELLS);
  markLakes(finalRaster, config.lakes ?? []);
  const finalAt = (at: LngLat) => {
    const step = config.rasterStepDeg;
    for (let r = 0; r <= 4; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const v = finalRaster.valueAt(at[0] + dx * step, at[1] + dy * step);
          if (v > 0) return provinces[v - 1];
        }
    return undefined;
  };

  assignResources(provinces, config.resources, config.economy.oilFields);
  estimatePopulation(provinces, cities, population, finalAt, config.economy, pairIds);

  // Coste (i confini tra province si leggono dopo, dalle forme con i lati in comune).
  const coast = new Map<Province, number>();
  for (const [key, count] of finalRaster.contacts()) {
    const [a, b] = key.split("|").map(Number) as [number, number];
    if (a === SEA || b === SEA) {
      const other = a === SEA ? b : a;
      if (other > 0) coast.set(provinces[other - 1]!, (coast.get(provinces[other - 1]!) ?? 0) + count);
      continue;
    }
  }
  // Costiera se tocca il mare la terra dove sta il suo centro: Arcangelo sud-ovest è dell'interno, anche se ha un pezzo di
  // Novaja Zemlja, e il suo approdo finiva laggiù, a 370 km (13/12/2026).
  provinces.forEach((p, i) => (p.coastal = (coast.get(p) ?? 0) >= MIN_COAST_CONTACTS && finalRaster.touchesSea(p.center, i + 1)));
  provinces.sort((a, b) => a.id.localeCompare(b.id));

  // 6. Output.
  // Forme con i lati in comune tra province vicine (niente fessure), dalla griglia fine; i tratti di confine vanno in
  // borders.json per il disegno dei confini tra province e tra stati.
  console.log("· Forme con i lati in comune");
  const shapeRaster = new Raster(config.bbox, SHAPE_STEP);
  for (const g of [...foreignLand, ...excludedLand]) shapeRaster.fill(g, FOREIGN_LAND);
  provinces.forEach((p, i) => shapeRaster.fill(fullShapes.get(p)!, i + 1));
  shapeRaster.markSea(MIN_SEA_CELLS * (config.rasterStepDeg / SHAPE_STEP) ** 2);
  // Ogni provincia in un pezzo solo (le isole a parte): i pezzi staccati vanno alla confinante principale (19/11/2026).
  const cityValues = new Set(provinces.flatMap((p, i) => (p.type === "urban" ? [i + 1] : [])));
  const topo = provinceTopology(shapeRaster, {
    fillPasses: GAP_FILL_PASSES,
    minPartCells: MIN_PART_CELLS,
    tolerance: OUTPUT_SIMPLIFY,
    singlePiece: { avoid: cityValues },
  });
  const shapes = provinces.map((p, i) => {
    const geometry = topo.shapes.get(i + 1);
    if (!geometry) throw new Error(`La provincia ${p.id} non ha forma sulla griglia fine`);
    // La superficie della forma finale (i pezzi staccati possono essere passati a un'altra provincia).
    p.areaKm2 = Math.round(turf.area(geometry) / 1e6);
    return turf.feature(geometry, { id: p.id });
  });
  // Confinanti: province con un tratto di confine in comune lungo almeno MIN_SHARED_BORDER_KM (non solo un angolo).
  const shared = new Map<string, number>();
  for (const c of topo.chains) {
    if (c.left <= 0 || c.right <= 0) continue;
    const key = c.left < c.right ? `${c.left}|${c.right}` : `${c.right}|${c.left}`;
    let km = 0;
    for (let k = 1; k < c.points.length; k++) km += haversineKm(c.points[k - 1] as LngLat, c.points[k] as LngLat);
    shared.set(key, (shared.get(key) ?? 0) + km);
  }
  for (const p of provinces) p.neighbors = [];
  for (const [key, km] of shared) {
    if (km < MIN_SHARED_BORDER_KM) continue;
    const [a, b] = key.split("|").map(Number) as [number, number];
    const pa = provinces[a - 1]!;
    const pb = provinces[b - 1]!;
    const distanceKm = Math.round(haversineKm(pa.center, pb.center));
    pa.neighbors.push({ id: pb.id, distanceKm });
    pb.neighbors.push({ id: pa.id, distanceKm });
  }
  for (const p of provinces) p.neighbors.sort((a, b) => a.id.localeCompare(b.id));
  const side = (v: number) => (v > 0 ? provinces[v - 1]!.id : v === OUTSIDE_FOREIGN ? "*" : "");
  // `a` è sempre una provincia (il mare e la terra straniera stanno in `b`).
  const borders = topo.chains.map((c) =>
    c.left > 0 ? { a: side(c.left), b: side(c.right), points: c.points } : { a: side(c.right), b: side(c.left), points: [...c.points].reverse() },
  );
  writeFileSync(join(OUT, "borders.json"), JSON.stringify({ borders }) + "\n");
  console.log(`  ${borders.length} tratti di confine, ${borders.reduce((n, b) => n + b.points.length, 0)} punti`);
  const map: MapData = {
    id: config.id,
    name: config.name,
    date: config.date,
    nations: nations.map(({ capital, ...n }) => ({ ...n, capitalProvince: capital?.id ?? null })),
    provinces,
  };
  writeFileSync(join(OUT, "map.json"), JSON.stringify(map, null, 2) + "\n");
  writeFileSync(join(OUT, "provinces.geojson"), JSON.stringify(turf.featureCollection(shapes)) + "\n");
  writeFileSync(join(OUT, "preview.html"), renderPreview(map, shapes, config.bbox));
  report(map);
}

// ---------------------------------------------------------------------------

interface Group {
  nation: string;
  members: number[];
  areaKm2: number;
  /** gruppo vicino -> contatti sulla griglia */
  neighbors: Map<Group, number>;
  region: string;
  bbox: number[];
}

/**
 * Accorpa ripetutamente il gruppo più piccolo sotto soglia con il vicino della stessa
 * nazione che condivide più confine, preferendo la stessa regione, i vicini anch'essi
 * sotto soglia e unioni che non superano l'area massima.
 */
function mergePieces(
  pieces: Piece[],
  contacts: Map<number, Map<number, number>>,
  minArea: (nation: string) => number,
  maxArea: (nation: string) => number,
): Group[] {
  const groupOf = new Map<number, Group>();
  const groups = new Set<Group>();
  for (const p of pieces) {
    const g: Group = { nation: p.nation, members: [p.index], areaKm2: p.areaKm2, neighbors: new Map(), region: p.region, bbox: turf.bbox(p.geometry) };
    groupOf.set(p.index, g);
    groups.add(g);
  }
  for (const [a, m] of contacts)
    for (const [b, count] of m) {
      const ga = groupOf.get(a)!;
      const gb = groupOf.get(b)!;
      ga.neighbors.set(gb, (ga.neighbors.get(gb) ?? 0) + count);
    }

  for (;;) {
    let smallest: Group | null = null;
    let partner: Group | null = null;
    for (const g of groups) {
      if (g.areaKm2 >= minArea(g.nation)) continue;
      if (smallest && g.areaKm2 >= smallest.areaKm2) continue;
      let best: Group | null = null;
      let bestScore = 0;
      for (const [n, count] of g.neighbors) {
        if (n.nation !== g.nation) continue;
        let score = count / Math.sqrt(n.areaKm2);
        if (n.region && n.region === g.region) score *= 2;
        if (n.areaKm2 < minArea(n.nation)) score *= 3;
        if (n.areaKm2 + g.areaKm2 > maxArea(g.nation)) score *= 0.05;
        // Evita province lunghe e strette (es. strisce lungo un confine cambiato).
        if (spanKm(mergeBbox(g.bbox, n.bbox)) > MAX_SPAN_FACTOR * Math.sqrt(maxArea(g.nation))) score *= 0.01;
        if (score > bestScore) [best, bestScore] = [n, score];
      }
      if (best) [smallest, partner] = [g, best];
    }
    if (!smallest || !partner) break;

    // Unisce `smallest` dentro `partner`.
    partner.members.push(...smallest.members);
    partner.areaKm2 += smallest.areaKm2;
    partner.bbox = mergeBbox(partner.bbox, smallest.bbox);
    if (partner.region !== smallest.region) partner.region = smallest.areaKm2 > partner.areaKm2 / 2 ? "" : partner.region;
    for (const [n, count] of smallest.neighbors) {
      n.neighbors.delete(smallest);
      if (n === partner) continue;
      partner.neighbors.set(n, (partner.neighbors.get(n) ?? 0) + count);
      n.neighbors.set(partner, (n.neighbors.get(partner) ?? 0) + count);
    }
    partner.neighbors.delete(smallest);
    groups.delete(smallest);
  }

  // Le isole senza vicini tornano con la provincia della loro suddivisione d'origine
  // (es. le Baleari restano una sola provincia).
  const sourceOf = (g: Group) => new Set(g.members.map((i) => pieces[i]!.source));
  for (const g of [...groups]) {
    if (g.neighbors.size > 0) continue;
    const sources = sourceOf(g);
    const home = [...groups]
      .filter((h) => h !== g && h.nation === g.nation && [...sourceOf(h)].some((s) => sources.has(s)))
      .sort((a, b) => b.areaKm2 - a.areaKm2)[0];
    if (!home) continue;
    home.members.push(...g.members);
    home.areaKm2 += g.areaKm2;
    groups.delete(g);
  }
  return [...groups];
}

/**
 * Taglia a metà (lungo il lato più lungo) i pezzi più grandi di `maxArea`, ricorsivamente.
 * Ai nomi si aggiunge la posizione, es. "Komi (nord-est)".
 */
function splitOversized(piece: Piece, maxArea: number): Omit<Piece, "index">[] {
  const parts: { geometry: Shape; areaKm2: number; dirs: string[] }[] = [{ geometry: piece.geometry, areaKm2: piece.areaKm2, dirs: [] }];
  const done: typeof parts = [];
  while (parts.length) {
    const part = parts.pop()!;
    if (part.areaKm2 <= maxArea || part.dirs.length >= 4) {
      done.push(part);
      continue;
    }
    const [minX, minY, maxX, maxY] = turf.bbox(part.geometry);
    const midLat = (minY + maxY) / 2;
    const wideKm = (maxX - minX) * Math.cos((midLat * Math.PI) / 180);
    const tallKm = maxY - minY;
    const halves: [[number, number, number, number], string][] =
      wideKm > tallKm
        ? [
            [[minX, minY, (minX + maxX) / 2, maxY], "ovest"],
            [[(minX + maxX) / 2, minY, maxX, maxY], "est"],
          ]
        : [
            [[minX, midLat, maxX, maxY], "nord"],
            [[minX, minY, maxX, midLat], "sud"],
          ];
    for (const [bbox, dir] of halves) {
      const half = clipToBbox(turf.feature(part.geometry), bbox);
      if (!half) continue;
      const areaKm2 = turf.area(half) / 1e6;
      if (areaKm2 > 0) parts.push({ geometry: half.geometry, areaKm2, dirs: [...part.dirs, dir] });
    }
  }
  if (done.length === 1) return [{ ...piece }];
  return done.map((d) => ({ ...piece, geometry: d.geometry, areaKm2: d.areaKm2, name: `${piece.name} (${directionLabel(d.dirs)})`, region: "" }));
}

/** Riduce una sequenza di tagli a un'etichetta leggibile: ["nord","est","nord"] → "nord-est". */
function directionLabel(dirs: string[]): string {
  const ns = dirs.find((d) => d === "nord" || d === "sud");
  const ew = dirs.find((d) => d === "est" || d === "ovest");
  return [ns, ew].filter(Boolean).join("-");
}

/**
 * Risorse principali, in modo deterministico (stesso risultato a ogni generazione):
 *  - prima le scelte storiche di `overrides`;
 *  - le città di una nazione prendono risorse diverse tra loro, nell'ordine di `cityOrder`
 *    (la capitale per prima);
 *  - una parte delle province rurali (`ruralShare`) riceve una risorsa scelta con `ruralWeights`.
 */
function assignResources(provinces: Province[], config: ResourceConfig, oilFields: Record<string, number>) {
  const byId = new Map(provinces.map((p) => [p.id, p]));
  for (const [id, resource] of Object.entries(config.overrides)) {
    const p = byId.get(id);
    if (p) p.resource = resource;
    else console.warn(`  ! risorsa per provincia inesistente: ${id}`);
  }
  // Il petrolio c'è solo nei giacimenti veri.
  for (const [id, mt] of Object.entries(oilFields)) {
    const p = byId.get(id);
    if (!p) console.warn(`  ! giacimento in provincia inesistente: ${id}`);
    else if (config.overrides[id]) console.warn(`  ! ${id} ha già una risorsa in overrides`);
    else {
      p.resource = "oil";
      p.oilMtPerYear = mt;
    }
  }

  const nations = new Set(provinces.map((p) => p.nation));
  for (const nation of nations) {
    const cities = provinces
      .filter((p) => p.nation === nation && p.type === "urban")
      .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || a.id.localeCompare(b.id));
    const used = new Set(cities.map((c) => c.resource).filter((r) => r !== null));
    for (const city of cities) {
      if (city.resource) continue;
      city.resource = config.cityOrder.find((r) => !used.has(r)) ?? config.cityOrder[0]!;
      used.add(city.resource);
    }
  }

  const weighted = Object.entries(config.ruralWeights) as [MainResourceId, number][];
  const totalWeight = weighted.reduce((s, [, w]) => s + w, 0);
  for (const p of provinces) {
    if (p.type !== "rural" || p.resource || p.id in config.overrides || p.id in oilFields) continue;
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
}

/**
 * Popolazione del 1933 e sviluppo di ogni provincia. Per ogni nazione:
 *  - la parte urbana della popolazione si divide secondo le città di Natural Earth che cadono nella provincia;
 *  - la parte rurale secondo la superficie, con meno abitanti a nord (clima) e a est (steppe e Urali);
 *  - `populationOverrides` fissa alcune province, le altre si riscalano per tenere il totale nazionale;
 *  - lo sviluppo (PIL pro capite) è quello nazionale, spostato da `regionalDevelopment` mantenendo la media.
 */
function estimatePopulation(
  provinces: Province[],
  cities: Feature<Point, Record<string, any>>[],
  cityPopulation: (c: Feature<Point, Record<string, any>>) => number,
  provinceAt: (at: LngLat) => Province | undefined,
  stats: EconomyStats,
  pairs: Map<string, string>,
) {
  // Una provincia divisa in città e campagna: i dati scritti per la provincia di prima valgono per tutte e due
  // (lo sviluppo per ciascuna, la popolazione fissata per la somma).
  const development = { ...stats.regionalDevelopment };
  for (const [city, rural] of pairs) if (city in development && !(rural in development)) development[rural] = development[city]!;
  const townPop = new Map<Province, number>();
  for (const c of cities) {
    const p = provinceAt(c.geometry.coordinates as LngLat);
    if (p) townPop.set(p, (townPop.get(p) ?? 0) + cityPopulation(c));
  }
  const ruralWeight = (p: Province) => p.areaKm2 * northFactor(p.center[1]) * eastFactor(p.center[0]);

  for (const [nation, n] of Object.entries(stats.nations)) {
    const list = provinces.filter((p) => p.nation === nation);
    if (list.length === 0) {
      console.warn(`  ! dati economici per nazione inesistente: ${nation}`);
      continue;
    }
    const towns = list.reduce((s, p) => s + (townPop.get(p) ?? 0), 0);
    const rural = list.reduce((s, p) => s + ruralWeight(p), 0);
    const total = n.population * 1000;
    const urban = towns > 0 ? total * n.urbanShare : 0;
    for (const p of list) p.population = (urban * (townPop.get(p) ?? 0)) / (towns || 1) + ((total - urban) * ruralWeight(p)) / rural;

    const byId = new Map(list.map((p) => [p.id, p]));
    const fixed: Province[] = [];
    for (const p of list) {
      const wanted = stats.populationOverrides[p.id];
      if (wanted === undefined) continue;
      const country = byId.get(pairs.get(p.id) ?? "");
      if (!country) {
        p.population = wanted;
        fixed.push(p);
        continue;
      }
      const scale = wanted / (p.population + country.population);
      p.population *= scale;
      country.population *= scale;
      fixed.push(p, country);
    }
    const free = list.filter((p) => !fixed.includes(p));
    const freeTotal = free.reduce((s, p) => s + p.population, 0);
    const target = total - fixed.reduce((s, p) => s + p.population, 0);
    for (const p of free) p.population = Math.max(1, Math.round((p.population * target) / freeTotal));
    for (const p of fixed) p.population = Math.round(p.population);

    const weighted = list.reduce((s, p) => s + p.population * (development[p.id] ?? 1), 0);
    const scale = total / weighted;
    for (const p of list) p.gdpPerCapita = Math.round(n.gdpPerCapita * (development[p.id] ?? 1) * scale);
  }
  for (const id of [...Object.keys(stats.populationOverrides), ...Object.keys(stats.regionalDevelopment)])
    if (!provinces.some((p) => p.id === id)) console.warn(`  ! provincia inesistente nei dati economici: ${id}`);
  for (const p of provinces) if (!p.gdpPerCapita) console.warn(`  ! mancano i dati economici di ${p.nation}`);
}

/** Densità rurale relativa al clima: piena fino a 57° di latitudine, quasi nulla oltre il 66°. */
function northFactor(lat: number): number {
  return lat <= 57 ? 1 : Math.max(0.05, 1 - ((lat - 57) / 9) * 0.95);
}

/** Densità rurale relativa alla distanza dal mare: piena fino a 35° di longitudine, 40% a 55°. */
function eastFactor(lng: number): number {
  return lng <= 35 ? 1 : Math.max(0.4, 1 - ((lng - 35) / 20) * 0.6);
}

/** Numero pseudo-casuale in [0, 1) ricavato da una stringa (FNV-1a): stabile tra una generazione e l'altra. */
function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 2 ** 32;
}

/** Nomi ripetuti nella stessa nazione diventano "Nome I", "Nome II", … */
function dedupeNames(provinces: Province[]) {
  const byKey = new Map<string, Province[]>();
  for (const p of provinces) byKey.set(`${p.nation}|${p.name}`, [...(byKey.get(`${p.nation}|${p.name}`) ?? []), p]);
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => b.center[1] - a.center[1] || a.center[0] - b.center[0]); // da nord a sud
    list.forEach((p, i) => (p.name = `${p.name} ${roman[i] ?? i + 1}`));
  }
}

function mergeBbox(a: number[], b: number[]): number[] {
  return [Math.min(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.max(a[2]!, b[2]!), Math.max(a[3]!, b[3]!)];
}

/** Lato più lungo del rettangolo, in km. */
function spanKm(b: number[]): number {
  const midLat = ((b[1]! + b[3]!) / 2) * (Math.PI / 180);
  return Math.max((b[2]! - b[0]!) * 111 * Math.cos(midLat), (b[3]! - b[1]!) * 111);
}

interface CityToCarve {
  province: Province;
  name: string;
  at: LngLat;
  population: number;
}

/**
 * Ritaglia le città dalle loro province. Una provincia urbana abbastanza grande diventa la provincia-città (stesso
 * oggetto, stesso nome) più una campagna nuova; le città in più (`extra`) si ritagliano dalla provincia dove cadono,
 * che resta la campagna con il suo nome. Aggiunge le province nuove a `provinces` e aggiorna `shapes`.
 * Restituisce le coppie città → campagna nate da una provincia urbana.
 */
function carveCities(
  provinces: Province[],
  shapes: Map<Province, Shape>,
  cityPop: Map<Province, number>,
  extra: CityToCarve[],
  config: CityProvinceConfig,
  towns: { name: string; at: LngLat; population: number }[],
): Map<Province, Province> {
  const pairs = new Map<Province, Province>();
  const radius = (population: number) => {
    const r = config.radiusKm.base + config.radiusKm.perDoubling * Math.log2(Math.max(1, population) / 300_000);
    return Math.max(config.radiusKm.min, Math.min(config.radiusKm.max, r));
  };
  const used = new Set<string>();
  for (const p of [...provinces]) {
    const extras = extra.filter((e) => e.province === p);
    const carveMain = p.type === "urban" && p.areaKm2 >= config.minAreaKm2;
    if (!carveMain && !extras.length) continue;
    let rest = shapes.get(p)!;
    const cut = (at: LngLat, population: number, seed: string): Shape | null => {
      const blob = cityBlob(at, radius(population), seed);
      const inter = safe(() => turf.intersect(turf.featureCollection([turf.feature(blob), turf.feature(rest)])));
      if (!inter) return null;
      // Solo il pezzo attaccato alla città (o il più grande): gli altri restano alla campagna.
      const polys = inter.geometry.type === "Polygon" ? [inter.geometry.coordinates] : inter.geometry.coordinates;
      const inside = polys.find((c) => turf.booleanPointInPolygon(at, turf.polygon(c)));
      const shape: Polygon = { type: "Polygon", coordinates: inside ?? polys.reduce((a, b) => (turf.area(turf.polygon(b)) > turf.area(turf.polygon(a)) ? b : a)) };
      const left = safe(() => turf.difference(turf.featureCollection([turf.feature(rest), turf.feature(shape)])));
      if (!left) return null;
      rest = left.geometry;
      return shape;
    };

    if (carveMain) {
      const key = `${p.nation}_${slug(p.name)}`;
      used.add(key);
      const shape = cut(p.center, cityPop.get(p) ?? 0, key);
      if (!shape) {
        console.warn(`  ! ritaglio fallito per ${key}`);
        continue;
      }
      const spec = config.countryside[key];
      if (!spec) console.warn(`  ! manca la campagna di ${key} in cityProvinces.countryside`);
      const rural: Province = { ...p, id: "", type: "rural", isCapital: false, resource: null, neighbors: [], name: spec?.name ?? `Campagna di ${p.name}` };
      delete rural.city;
      rural.center = nodeIn(rest, spec?.node, key, towns);
      rural.areaKm2 = Math.round(turf.area(rest) / 1e6);
      p.areaKm2 = Math.round(turf.area(shape) / 1e6);
      shapes.set(p, shape);
      shapes.set(rural, rest);
      provinces.push(rural);
      pairs.set(p, rural);
      for (const e of extras) carveExtra(e, rural);
      continue;
    }
    for (const e of extras) carveExtra(e, p);

    function carveExtra(e: CityToCarve, home: Province) {
      rest = shapes.get(home)!;
      const shape = cut(e.at, e.population, `${home.nation}_${slug(e.name)}`);
      if (!shape) {
        console.warn(`  ! ritaglio fallito per ${e.name}`);
        return;
      }
      const city: Province = { ...home, id: "", resource: null, neighbors: [], areaKm2: Math.round(turf.area(shape) / 1e6) };
      makeUrban(city, e.name, e.at, false);
      home.areaKm2 = Math.round(turf.area(rest) / 1e6);
      if (!turf.booleanPointInPolygon(home.center, turf.feature(rest))) home.center = visualCenter(rest);
      shapes.set(home, rest);
      shapes.set(city, shape);
      provinces.push(city);
    }
  }
  for (const key of Object.keys(config.countryside)) if (!used.has(key)) console.warn(`  ! campagna per città inesistente o non ritagliata: ${key}`);
  return pairs;
}

/**
 * Il nodo scelto se cade nella campagna; altrimenti il centro abitato più grande della campagna (Natural Earth), o in
 * mancanza il suo punto più interno.
 */
function nodeIn(shape: Shape, node: LngLat | undefined, key: string, towns: { name: string; at: LngLat; population: number }[]): LngLat {
  const feature = turf.feature(shape);
  if (node && turf.booleanPointInPolygon(node, feature)) return node;
  const [minX, minY, maxX, maxY] = turf.bbox(feature);
  const town = towns
    .filter((t) => t.at[0] >= minX && t.at[0] <= maxX && t.at[1] >= minY && t.at[1] <= maxY && turf.booleanPointInPolygon(t.at, feature))
    .sort((a, b) => b.population - a.population)[0];
  console.warn(`  ! il nodo della campagna di ${key} (${node?.join(", ")}) è fuori dalla campagna: uso ${town ? town.name : "il punto più interno"}`);
  return town ? town.at : visualCenter(shape);
}

/** Forma irregolare ma stabile intorno a una città: un cerchio deformato da tre onde con fasi ricavate dal nome. */
function cityBlob(at: LngLat, radiusKm: number, seed: string): Polygon {
  const phases = [1, 2, 3].map((k) => hash01(`${seed}#blob${k}`) * 2 * Math.PI);
  const kmPerLng = 111.32 * Math.cos((at[1] * Math.PI) / 180);
  const ring: Position[] = [];
  const steps = 48;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const f = 1 + 0.16 * Math.sin(2 * t + phases[0]!) + 0.1 * Math.sin(3 * t + phases[1]!) + 0.06 * Math.sin(5 * t + phases[2]!);
    ring.push([at[0] + (radiusKm * f * Math.cos(t)) / kmPerLng, at[1] + (radiusKm * f * Math.sin(t)) / 110.57]);
  }
  ring.push(ring[0]!);
  return { type: "Polygon", coordinates: [ring] };
}

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

function makeUrban(p: Province, city: string, at: LngLat, isCapital: boolean) {
  p.type = "urban";
  p.city = city;
  p.name = city;
  p.center = at;
  p.isCapital = isCapital;
}

function unionShapes(shapes: Shape[]): Shape {
  if (shapes.length === 1) return shapes[0]!;
  try {
    const u = turf.union(turf.featureCollection(shapes.map((s) => turf.feature(s))));
    if (u) return u.geometry;
  } catch {
    // Geometria non valida: ripieghiamo su un MultiPolygon che accosta i pezzi.
  }
  return { type: "MultiPolygon", coordinates: shapes.flatMap((s) => (s.type === "Polygon" ? [s.coordinates] : s.coordinates)) };
}

/** Punto interno più lontano dai bordi del poligono più grande (meglio del baricentro per forme concave). */
function visualCenter(shape: Shape): LngLat {
  const polys = shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates;
  const largest = polys.reduce((a, b) => (turf.area(turf.polygon(b)) > turf.area(turf.polygon(a)) ? b : a));
  const [lng, lat] = polylabel(largest as number[][][], 0.01);
  return [round(lng!), round(lat!)];
}

function clipToBbox(f: Feature<Shape>, bbox: [number, number, number, number]): Feature<Shape> | null {
  const b = turf.bbox(f);
  if (!bboxOverlap(b, bbox)) return null;
  if (b[0] >= bbox[0] && b[1] >= bbox[1] && b[2] <= bbox[2] && b[3] <= bbox[3]) return f;
  // bboxClip può lasciare anelli degeneri (meno di 4 punti) che fanno fallire i ritagli successivi.
  const clipped = turf.bboxClip(f, bbox) as Feature<Shape>;
  const polys = (clipped.geometry.type === "Polygon" ? [clipped.geometry.coordinates] : clipped.geometry.coordinates)
    .map((rings) => rings.filter((ring) => ring.length >= 4))
    .filter((rings) => rings.length > 0);
  if (!polys.length) return null;
  return turf.feature({ type: "MultiPolygon", coordinates: polys }, f.properties);
}

function simplify<T extends Feature<Shape>>(f: T): T {
  return turf.simplify(f, { tolerance: INPUT_SIMPLIFY, highQuality: false, mutate: false }) as T;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function bboxOverlap(a: number[], b: number[]): boolean {
  return a[0]! <= b[2]! && a[2]! >= b[0]! && a[1]! <= b[3]! && a[3]! >= b[1]!;
}

function compareDate(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

function link(m: Map<number, Map<number, number>>, a: number, b: number, count: number) {
  const inner = m.get(a) ?? new Map<number, number>();
  inner.set(b, (inner.get(b) ?? 0) + count);
  m.set(a, inner);
}

function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
  used.add(id);
  return id;
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(RAW, file), "utf8")) as T;
}

async function ensureSources() {
  mkdirSync(RAW, { recursive: true });
  for (const { file, url } of Object.values(SOURCES)) {
    const path = join(RAW, file);
    if (existsSync(path)) continue;
    console.log(`· Scarico ${file}…`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download fallito (${res.status}): ${url}`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  }
}

function report(map: MapData) {
  const byNation = new Map<string, Province[]>();
  for (const p of map.provinces) byNation.set(p.nation, [...(byNation.get(p.nation) ?? []), p]);
  console.log("\nProvince per nazione:");
  for (const n of map.nations) {
    const list = byNation.get(n.id) ?? [];
    const urban = list.filter((p) => p.type === "urban").map((p) => p.name);
    console.log(`  ${n.id.padEnd(4)} ${String(list.length).padStart(3)}  città: ${urban.join(", ")}`);
  }
  const sorted = [...map.provinces].sort((a, b) => a.areaKm2 - b.areaKm2);
  const fmt = (p: Province) => `${p.id} (${p.areaKm2.toLocaleString("it-IT")} km²)`;
  console.log("\nPiù piccole:", sorted.slice(0, 6).map(fmt).join(", "));
  console.log("Più grandi: ", sorted.slice(-6).reverse().map(fmt).join(", "));
  const isolated = map.provinces.filter((p) => p.neighbors.length === 0);
  console.log(`Isolate (servono collegamenti via mare): ${isolated.map((p) => p.id).join(", ") || "nessuna"}`);
  const counts = new Map<string, number>();
  for (const p of map.provinces) counts.set(p.resource ?? "nessuna", (counts.get(p.resource ?? "nessuna") ?? 0) + 1);
  console.log(`Risorse principali: ${[...counts].map(([r, n]) => `${r} ${n}`).join(", ")}`);
  const byPop = [...map.provinces].sort((a, b) => b.population - a.population);
  const fmtPop = (p: Province) => `${p.id} (${(p.population / 1000).toLocaleString("it-IT", { maximumFractionDigits: 1 })} mln)`;
  console.log(`Più popolose: ${byPop.slice(0, 8).map(fmtPop).join(", ")}`);
  console.log(`\nTotale: ${map.provinces.length} province. Anteprima: data/maps/europe-1933/preview.html`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/** Le acque dei laghi (`config.lakes`) smettono di essere mare: le celle di mare collegate al punto tornano vuote. */
function markLakes(raster: Raster, lakes: readonly { name: string; at: LngLat }[]) {
  for (const lake of lakes) {
    const start = raster.indexOf(lake.at[0], lake.at[1]);
    if (start < 0 || raster.cells[start] !== SEA) {
      console.warn(`  ! lago ${lake.name}: il punto non è in mare`);
      continue;
    }
    const queue = [start];
    raster.cells[start] = EMPTY;
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k]!;
      const x = i % raster.width;
      const y = Math.floor(i / raster.width);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= raster.width || ny >= raster.height) continue;
        const j = ny * raster.width + nx;
        if (raster.cells[j] !== SEA) continue;
        raster.cells[j] = EMPTY;
        queue.push(j);
      }
    }
  }
}
