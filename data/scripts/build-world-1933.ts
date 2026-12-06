// Mappa del mondo 1933, prima versione grezza (6/12/2026, docs/mappa-mondo.md, fase 0): serve da banco di prova per
// la mappa che si srotola. Ogni stato o colonia del 1933 di CShapes 2.0 è una provincia (le regioni vere arrivano con
// la fase 1); la terra è l'unione delle province, con i confini semplificati una volta sola e in comune tra vicine
// (`lib/topology.ts`); le isole piccole diventano mare. Il mare è una zona sola, senza stretti; niente strade vere:
// ogni provincia è collegata alle confinanti con una linea dritta tra i centri.
//
// Uscita in data/maps/world-1933/: map.json, provinces.geojson, borders.json, nav.json, links.json, relief.jpg/.json.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as turf from "@turf/turf";
import polylabel from "polylabel";
import sharp from "sharp";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import {
  encodeNav,
  flatKm,
  haversineKm,
  millerProjection,
  type LngLat,
  type MapData,
  type Nation,
  type NavData,
  type Province,
  type ProvinceLink,
} from "@waw/shared";
import { EMPTY, Raster, SEA } from "./lib/raster.js";
import { provinceTopology } from "./lib/topology.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, "maps", "world-1933");
const DATE = "1933-06-01";
/** Il mondo senza Antartide e senza il Polo. */
const BBOX: [number, number, number, number] = [-180, -56, 180, 84];
/** Griglia delle forme (gradi): abbastanza fine per i confini, le coste vengono comunque semplificate. */
const SHAPE_STEP = 0.1;
/** Semplificazione di coste e confini (gradi, circa 10 km). */
const TOLERANCE = 0.09;
/** Le terre più piccole di così diventano mare (km²). */
const MIN_ISLAND_KM2 = 1500;
/** Griglia della rete di movimento (gradi). */
const NAV_STEP = 0.25;

type Shape = Polygon | MultiPolygon;
type Props = { cntry_name: string; capname: string; caplong: number; caplat: number; gwcode: number; gwsdate: string; gwedate: string };

function main() {
  mkdirSync(OUT, { recursive: true });
  const cshapes = JSON.parse(readFileSync(join(ROOT, "raw", "cshapes-2.0.geojson"), "utf8")) as FeatureCollection<Shape, Props>;
  const at = Date.parse(DATE);
  const active = cshapes.features.filter((f) => parseDate(f.properties.gwsdate) <= at && parseDate(f.properties.gwedate) > at);
  console.log(`· ${active.length} stati e colonie al ${DATE}`);

  // 1. Province sulla griglia, isole piccole tolte, confini in comune.
  const raster = new Raster(BBOX, SHAPE_STEP);
  active.forEach((f, i) => raster.fill(f.geometry, i + 1));
  const dropped = dropSmallIslands(raster, MIN_ISLAND_KM2);
  console.log(`· ${dropped} celle di isole piccole diventano mare`);
  raster.markSea(50);
  const topo = provinceTopology(raster, { fillPasses: 3, minPartCells: 8, tolerance: TOLERANCE });

  const used = new Set<string>();
  const provinces: Province[] = [];
  const nations: Nation[] = [];
  const shapes: { id: string; geometry: Shape }[] = [];
  const idOf = new Map<number, string>();
  active.forEach((f, i) => {
    const geometry = topo.shapes.get(i + 1);
    if (!geometry) return;
    const p = f.properties;
    const id = uniqueId(`W_${slug(p.cntry_name)}`, used);
    idOf.set(i + 1, id);
    const capital: LngLat = [round(p.caplong), round(p.caplat)];
    const center = turf.booleanPointInPolygon(capital, turf.feature(geometry)) ? capital : visualCenter(geometry);
    const areaKm2 = Math.round(turf.area(geometry) / 1e6);
    nations.push({ id, name: p.cntry_name, color: colorOf(id), capitalProvince: id });
    provinces.push({
      id,
      name: p.cntry_name,
      nation: id,
      type: "urban",
      city: p.capname,
      isCapital: true,
      terrain: null,
      resource: null,
      population: Math.round(areaKm2 / 20),
      gdpPerCapita: 2000,
      center,
      areaKm2,
      coastal: false,
      neighbors: [],
    });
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
  const side = (v: number) => idOf.get(v) ?? "";
  const borders = topo.chains
    .filter((c) => idOf.has(c.left) || idOf.has(c.right))
    .map((c) => (idOf.has(c.left) ? { a: side(c.left), b: side(c.right), points: c.points } : { a: side(c.right), b: side(c.left), points: [...c.points].reverse() }));

  // 2. Rete di movimento: griglia che si srotola, mare in una zona sola, approdo di ogni provincia costiera.
  const nav = buildNav(raster, provinces, idOf);

  // 3. Collegamenti: una linea dritta tra i centri delle confinanti.
  const links: ProvinceLink[] = [];
  for (const p of provinces)
    for (const n of p.neighbors) {
      if (n.id < p.id) continue;
      const q = byId.get(n.id)!;
      const km = Math.round(flatKm(p.center, q.center) * 1.2);
      links.push({ a: p.id, b: q.id, km, road: km, detour: false, points: [p.center, q.center] });
    }

  // 4. Rilievo provvisorio: un'immagine piatta del colore del mare sotto tutto il mondo.
  const proj = millerProjection();
  const [x0, y0] = proj.project([BBOX[0], BBOX[3]]);
  const [x1, y1] = proj.project([BBOX[2], BBOX[1]]);

  provinces.sort((a, b) => a.id.localeCompare(b.id));
  const map: MapData = { id: "world-1933", name: "Mondo 1933", date: DATE, projection: { kind: "miller" }, nations, provinces };
  writeFileSync(join(OUT, "map.json"), JSON.stringify(map, null, 2) + "\n");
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
  console.log(`· ${provinces.length} province, ${borders.length} tratti di confine, ${links.length} collegamenti`);
}

/** Toglie (mette vuote) le terre staccate più piccole di `minKm2`: celle di provincia collegate in 8 direzioni. */
function dropSmallIslands(raster: Raster, minKm2: number): number {
  const { width, height, cells } = raster;
  const [, , , north] = BBOX;
  const seen = new Uint8Array(cells.length);
  const stack: number[] = [];
  const part: number[] = [];
  let dropped = 0;
  for (let start = 0; start < cells.length; start++) {
    if (seen[start] || cells[start]! <= 0) continue;
    part.length = 0;
    stack.push(start);
    seen[start] = 1;
    let km2 = 0;
    while (stack.length) {
      const i = stack.pop()!;
      part.push(i);
      const r = Math.floor(i / width);
      const c = i % width;
      km2 += SHAPE_STEP * 111.32 * Math.cos(((north - (r + 0.5) * SHAPE_STEP) * Math.PI) / 180) * SHAPE_STEP * 110.57;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = (c + dc + width) % width;
          if (rr < 0 || rr >= height) continue;
          const j = rr * width + cc;
          if (seen[j] || cells[j]! <= 0) continue;
          seen[j] = 1;
          stack.push(j);
        }
    }
    if (km2 >= minKm2) continue;
    for (const i of part) cells[i] = EMPTY;
    dropped += part.length;
  }
  return dropped;
}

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
  // Approdo: la cella di mare più vicina al centro, entro 3° (le province senza mare vicino non ne hanno).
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
    mapId: "world-1933",
    provinceIds: provinces.map((p) => p.id),
    grid: { bbox: [BBOX[0], BBOX[1], BBOX[0] + width * NAV_STEP, BBOX[3]], step: NAV_STEP, width, height, province, blocked: new Uint8Array(width * height), wrap: true },
    roads: { nodes: new Float64Array(), nodeCell: new Int32Array(), edgeA: new Int32Array(), edgeB: new Int32Array(), edgeKind: new Uint8Array(), edgeBridge: new Int32Array() },
    bridges: [],
    rivers: [],
    sea: { zone, strait: new Uint8Array(width * height), zones: [{ id: "ocean", name: "Oceano", label: [-150, 0] }], straits: [], harbor, borders: [] },
  } as NavData;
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
  return [round(lng!), round(lat!)];
}

function colorOf(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  // Colore tenue (HSL con saturazione 35% e luce 62%) scritto in esadecimale come quelli dell'Europa.
  const hue = h % 360;
  const s = 0.35;
  const l = 0.62;
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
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

function round(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

main();
