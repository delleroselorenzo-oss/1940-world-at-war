// Rete fissa tra le province (proposta, passo 1: solo disegno; vedi docs/proposta-rete-strade.md).
//
// Per ogni coppia di province di terra confinanti calcola il collegamento tra i loro centri lungo le strade vere, con il
// percorso di oggi (`findRoute`, fanteria, senza treno), restando dentro le due province. Se lì dentro non c'è passaggio
// (un fiume senza ponte, una lingua di terra) riprova passando anche dalle province vicine e lo segna come "deviazione".
// Province confinanti solo per mare (stretti) non hanno collegamento: vanno decise a mano.
//
// Uso: npx tsx scripts/build-links.ts   →   data/maps/europe-1933/links.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cellAt, cellCenter, cellTerrain, decodeNav, findRoute, flatKm, terrainSpeeds, type LngLat, type MapData, type NavFile, type ProvinceLink } from "@waw/shared";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../maps/europe-1933");
/** Confini più corti di così (in lati di cella da ~10 km) non bastano per un collegamento: solo un angolo che si tocca. */
const MIN_BORDER_CELLS = 2;
/** Tolleranza della semplificazione della linea, in gradi (~1 km). */
const SIMPLIFY_DEG = 0.01;

const map = JSON.parse(readFileSync(join(OUT, "map.json"), "utf8")) as MapData;
const nav = decodeNav(JSON.parse(readFileSync(join(OUT, "nav.json"), "utf8")) as NavFile);
const { width, height, province } = nav.grid;
const ids = nav.provinceIds;
const center = new Map(map.provinces.map((p) => [p.id, landPoint(p.id, p.center)]));

// Province confinanti via terra e quanti lati di cella hanno in comune.
const border = new Map<string, number>();
const key = (i: number, j: number) => (i < j ? `${i}|${j}` : `${j}|${i}`);
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++) {
    const here = province[y * width + x]!;
    if (here === 0) continue;
    for (const [nx, ny] of [
      [x + 1, y],
      [x, y + 1],
    ] as const) {
      if (nx >= width || ny >= height) continue;
      const there = province[ny * width + nx]!;
      if (there === 0 || there === here) continue;
      const k = key(here, there);
      border.set(k, (border.get(k) ?? 0) + 1);
    }
  }

const infantry = terrainSpeeds(["infantry"]);
const terrainFactor = (cell: number) => infantry[cellTerrain(nav, cell) ?? "plains"];

const links: ProvinceLink[] = [];
let skipped = 0;
for (const [k, cells] of border) {
  if (cells < MIN_BORDER_CELLS) continue;
  const [i, j] = k.split("|").map(Number) as [number, number];
  const a = ids[i - 1]!;
  const b = ids[j - 1]!;
  const from = center.get(a);
  const to = center.get(b);
  if (!from || !to) continue;
  let detour = false;
  let route = findRoute(nav, from, to, { canEnter: (c) => province[c] === i || province[c] === j, terrainFactor });
  if (!route) {
    detour = true;
    route = findRoute(nav, from, to, { canEnter: (c) => province[c] !== 0, terrainFactor });
  }
  if (!route) {
    skipped++;
    continue;
  }
  let roadKm = 0;
  for (let s = 1; s < route.points.length; s++) if (route.onRoad[s - 1]) roadKm += flatKm(route.points[s - 1]!, route.points[s]!);
  // Una deviazione lunga più del triplo della distanza in linea d'aria non è un vero collegamento tra le due.
  if (detour && route.km > 3 * flatKm(from, to)) {
    skipped++;
    continue;
  }
  links.push({
    a,
    b,
    km: Math.round(route.km * 10) / 10,
    road: Math.round((roadKm / Math.max(route.km, 1e-6)) * 100) / 100,
    detour,
    points: simplify(route.points, SIMPLIFY_DEG).map(([x, y]) => [round(x), round(y)]),
  });
}

links.sort((p, q) => p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
writeFileSync(join(OUT, "links.json"), JSON.stringify({ mapId: nav.mapId, links }) + "\n");

const degree = new Map<string, number>();
for (const l of links) for (const id of [l.a, l.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
const lonely = ids.filter((id) => !degree.has(id));
const dirt = links.filter((l) => l.road < 0.5).length;
console.log(
  `${links.length} collegamenti tra ${degree.size} province (media ${((2 * links.length) / Math.max(degree.size, 1)).toFixed(1)} vicini), ` +
    `${links.filter((l) => l.detour).length} con deviazione, ${dirt} per lo più fuori strada, ${skipped} confini senza passaggio.`,
);
console.log(`Province senza collegamenti (isole o solo via mare): ${lonely.length}${lonely.length ? ` — ${lonely.slice(0, 30).join(", ")}${lonely.length > 30 ? "…" : ""}` : ""}`);

/** Il centro della provincia, o la cella della provincia più vicina se il centro cade in mare (città sulla costa). */
function landPoint(id: string, at: LngLat): LngLat {
  const index = ids.indexOf(id) + 1;
  const c = cellAt(nav, at);
  if (c >= 0 && province[c] === index) return at;
  const cx = c % width;
  const cy = Math.floor(c / width);
  for (let r = 1; r < 20; r++) {
    let best = -1;
    let bestKm = Infinity;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || province[y * width + x] !== index) continue;
        const km = flatKm(at, cellCenter(nav, y * width + x));
        if (km < bestKm) [best, bestKm] = [y * width + x, km];
      }
    if (best >= 0) return cellCenter(nav, best);
  }
  return at;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Semplificazione di Douglas–Peucker (in gradi: va bene per togliere i punti superflui). */
function simplify(points: LngLat[], tolerance: number): LngLat[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let best = -1;
    let dmax = tolerance;
    for (let i = s + 1; i < e; i++) {
      const d = segmentDistance(points[i]!, points[s]!, points[e]!);
      if (d > dmax) [dmax, best] = [d, i];
    }
    if (best < 0) continue;
    keep[best] = 1;
    stack.push([s, best], [best, e]);
  }
  return points.filter((_, i) => keep[i]);
}

function segmentDistance(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
