// Rete fissa tra le province (docs/proposta-rete-strade.md): un collegamento per coppia di province confinanti, lungo la
// strada vera tra i loro centri (la costruzione sta in shared/src/nav/links.ts). Le armate la usano per passare da una
// provincia all'altra (shared/src/nav/network.ts).
//
// Uso: npx tsx scripts/build-links.ts   →   data/maps/europe-1933/links.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { Raster } from "./lib/raster.js";
import { buildProvinceLinks, cellTerrain, decodeNav, flatKm, linksCross, terrainSpeeds, type FerrySpec, type LngLat, type MapData, type NavFile } from "@waw/shared";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../maps/europe-1933");

const map = JSON.parse(readFileSync(join(OUT, "map.json"), "utf8")) as MapData;
const nav = decodeNav(JSON.parse(readFileSync(join(OUT, "nav.json"), "utf8")) as NavFile);
const infantry = terrainSpeeds(["infantry"]);
interface LinkFix {
  a: string;
  b: string;
  /** Punti intermedi della linea, da `a` verso `b`. */
  via?: LngLat[];
}
const config = JSON.parse(readFileSync(join(OUT, "links.config.json"), "utf8")) as { ferries: FerrySpec[]; remove?: LinkFix[]; bends?: LinkFix[] };

// Traghetti: negli stretti tra ogni coppia di rive di province diverse (se non sono già vicine via terra, lo si vede
// dopo), più quelli scritti a mano in links.config.json.
const straitFerries: FerrySpec[] = [];
for (const s of nav.sea?.straits ?? [])
  for (let i = 0; i < s.provinces.length; i++)
    for (let j = i + 1; j < s.provinces.length; j++) straitFerries.push({ a: s.provinces[i]!, b: s.provinces[j]!, name: s.name, strait: s.id });

const centers = new Map(map.provinces.map((p) => [p.id, p.center]));
const terrain = (cell: number) => infantry[cellTerrain(nav, cell) ?? "plains"];
const land = buildProvinceLinks(nav, centers, terrain);
const linked = new Set(land.links.map((l) => [l.a, l.b].sort().join("|")));
const ferries = [...straitFerries.filter((f) => !linked.has([f.a, f.b].sort().join("|"))), ...config.ferries];
// Strade che si incrociano: si piegano intorno alle altre, nessuna si toglie.
// Ogni provincia è collegata a tutte le confinanti di map.json (deciso il 19/11/2026).
const neighbors = map.provinces.flatMap((p) => p.neighbors.filter((n) => p.id < n.id).map((n) => [p.id, n.id] as const));
// Forme vere delle province (griglia di 0,02°) e punti dei confini in comune (borders.json, ogni 3 km): le strade
// passano dal confine tra le due province e ogni metà resta nella sua, così la rete non ha incroci.
const geo = JSON.parse(readFileSync(join(OUT, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon, { id: string }>;
const bbox = JSON.parse(readFileSync(join(OUT, "config.json"), "utf8")).bbox as [number, number, number, number];
const shapeGrid = new Raster(bbox, 0.02);
geo.features.forEach((f, i) => shapeGrid.fill(f.geometry, i + 1));
const provinceAt = (p: LngLat) => {
  const v = shapeGrid.valueAt(p[0], p[1]);
  return v > 0 ? geo.features[v - 1]!.properties.id : null;
};
const { borders } = JSON.parse(readFileSync(join(OUT, "borders.json"), "utf8")) as { borders: { a: string; b: string; points: LngLat[] }[] };
const borderPoints = new Map<string, LngLat[]>();
for (const br of borders) {
  if (!br.b || br.b === "*") continue;
  const key = [br.a, br.b].sort().join("|");
  const list = borderPoints.get(key) ?? [];
  for (let k = 0; k < br.points.length; k++) {
    const p = br.points[k]!;
    list.push(p);
    const q = br.points[k + 1];
    if (!q) continue;
    const steps = Math.floor(flatKm(p, q) / 3);
    for (let t = 1; t <= steps; t++) list.push([p[0] + ((q[0] - p[0]) * t) / (steps + 1), p[1] + ((q[1] - p[1]) * t) / (steps + 1)]);
  }
  borderPoints.set(key, list);
}
const shapes = { provinceAt, borderPoints: (a: string, b: string) => borderPoints.get([a, b].sort().join("|")) ?? [] };
const built = buildProvinceLinks(nav, centers, terrain, ferries, { neighbors, shapes });
const { skipped } = built;
console.log(`${built.crossings.length} incroci rimasti dopo i gomiti automatici, da sistemare a mano.`);
console.log(`${built.offBorder.length} strade con il gomito sul confine che escono un po' dalle loro province (punto scelto per non incrociare).`);
const linkedPairs = new Set(built.links.map((l) => [l.a, l.b].sort().join("|")));
const unlinked = neighbors.filter(([a, b]) => !linkedPairs.has([a, b].sort().join("|")));
if (unlinked.length) console.warn(`  ! confinanti senza strada: ${unlinked.map(([a, b]) => `${a} – ${b}`).join(", ")}`);

// Correzioni a mano (links.config.json): strade tolte e gomiti.
const find = (f: LinkFix) => built.links.find((l) => (l.a === f.a && l.b === f.b) || (l.a === f.b && l.b === f.a));
const links = built.links.filter((l) => !(config.remove ?? []).some((f) => find(f) === l));
for (const f of config.remove ?? []) if (!find(f)) console.warn(`  ! strada da togliere non trovata: ${f.a} – ${f.b}`);
for (const f of config.bends ?? []) {
  const l = find(f);
  if (!l || !f.via) {
    console.warn(`  ! strada da piegare non trovata: ${f.a} – ${f.b}`);
    continue;
  }
  const lineKm = (pts: LngLat[]) => pts.slice(1).reduce((km, p, i) => km + flatKm(pts[i]!, p), 0);
  const trueKm = (l.stretch ?? 1) * lineKm(l.points);
  const via = l.a === f.a ? f.via : [...f.via].reverse();
  const points: LngLat[] = [l.points[0]!, ...via, l.points[l.points.length - 1]!];
  const i = links.indexOf(l);
  links[i] = { ...l, points, onRoad: points.slice(1).map(() => l.road >= 0.5), stretch: Math.round(Math.max(1, trueKm / lineKm(points)) * 1000) / 1000 };
}
const roadsLeft = links.filter((l) => !l.harbor && !l.ferry);
const left: string[] = [];
for (let i = 0; i < roadsLeft.length; i++)
  for (let j = i + 1; j < roadsLeft.length; j++)
    if (linksCross(roadsLeft[i]!, roadsLeft[j]!)) left.push(`${roadsLeft[i]!.a} – ${roadsLeft[i]!.b}  ×  ${roadsLeft[j]!.a} – ${roadsLeft[j]!.b}`);
console.log(`Incroci rimasti dopo le correzioni a mano: ${left.length}`);
for (const s of left) console.log(`  ${s}`);
writeFileSync(join(OUT, "links.json"), JSON.stringify({ mapId: nav.mapId, links }) + "\n");

const roads = links.filter((l) => !l.harbor);
const degree = new Map<string, number>();
for (const l of roads) for (const id of [l.a, l.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
const lonely = nav.provinceIds.filter((id) => !degree.has(id));
console.log(
  `${roads.length} collegamenti tra ${degree.size} province (media ${((2 * roads.length) / Math.max(degree.size, 1)).toFixed(1)} vicini), ` +
    `${roads.filter((l) => l.detour).length} con deviazione, ${roads.filter((l) => l.road < 0.5).length} per lo più fuori strada, ` +
    `${roads.filter((l) => l.rail).length} con la ferrovia, ${roads.filter((l) => (l.bridges ?? []).length > 0).length} con ponti, ${skipped} confini senza passaggio; ${links.length - roads.length} approdi sulla costa; ` +
    `linee dritte ${roads.filter((l) => l.points.length === 2).length}, media dei punti ${(roads.reduce((n, l) => n + l.points.length, 0) / roads.length).toFixed(1)}.`,
);
for (const l of links.filter((l) => l.ferry)) {
  const crossing = l.points.slice(1).reduce((km, p, i) => km + (l.sea![i] ? flatKm(l.points[i]!, p) : 0), 0);
  console.log(`  traghetto ${l.ferry}: ${l.a} – ${l.b}, ${Math.round(crossing)} km di mare su ${l.km} km`);
}
console.log(`Province senza collegamenti (isole o solo via mare): ${lonely.length}${lonely.length ? ` — ${lonely.join(", ")}` : ""}`);
