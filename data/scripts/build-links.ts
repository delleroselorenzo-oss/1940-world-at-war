// Rete fissa tra le province (docs/proposta-rete-strade.md): un collegamento per coppia di province confinanti, lungo la
// strada vera tra i loro centri (la costruzione sta in shared/src/nav/links.ts). Le armate la usano per passare da una
// provincia all'altra (shared/src/nav/network.ts).
//
// Uso: npx tsx scripts/build-links.ts   →   data/maps/europe-1933/links.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { landOnCoast } from "./lib/landings.js";
import { Raster } from "./lib/raster.js";
import { buildProvinceLinks, railBetweenCenters, cellTerrain, decodeNav, findRoute, flatKm, linksCross, projectionFor, terrainSpeeds, type Bridge, type FerrySpec, type LngLat, type MapData, type NavFile } from "@waw/shared";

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
const config = JSON.parse(readFileSync(join(OUT, "links.config.json"), "utf8")) as {
  ferries: FerrySpec[];
  remove?: LinkFix[];
  bends?: LinkFix[];
  add?: LinkFix[];
};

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
// Le città fanno da nodo di passaggio per le strade della campagna intorno (deciso il 19/11/2026).
const cities = map.provinces.filter((p) => p.type === "urban").map((p) => p.id);
const built = buildProvinceLinks(nav, centers, terrain, ferries, { neighbors, shapes, cities });
const { skipped } = built;
console.log(`${built.crossings.length} incroci rimasti dopo i gomiti automatici, da sistemare a mano.`);
console.log(`${built.offBorder.length} strade con il gomito sul confine che escono un po' dalle loro province (punto scelto per non incrociare).`);
const linkedPairs = new Set(built.links.map((l) => [l.a, l.b].sort().join("|")));
// Confinanti collegate attraverso una città o un nodo vicino (la strada passa da lì: città di passaggio, strade che
// eviterebbero il mare) contano come collegate.
const allIds = map.provinces.map((p) => p.id);
const viaCity = (a: string, b: string) => allIds.some((x) => linkedPairs.has([a, x].sort().join("|")) && linkedPairs.has([x, b].sort().join("|")));
const unlinked = neighbors.filter(([a, b]) => !linkedPairs.has([a, b].sort().join("|")) && !viaCity(a, b));
if (unlinked.length) console.warn(`  ! confinanti senza strada: ${unlinked.map(([a, b]) => `${a} – ${b}`).join(", ")}`);

// Correzioni a mano (links.config.json): strade tolte e gomiti.
const find = (f: LinkFix) => built.links.find((l) => (l.a === f.a && l.b === f.b) || (l.a === f.b && l.b === f.a));
const links = built.links.filter((l) => !(config.remove ?? []).some((f) => find(f) === l));
for (const f of config.remove ?? []) if (!find(f)) console.warn(`  ! strada da togliere non trovata: ${f.a} – ${f.b}`);
// Strade aggiunte a mano (di solito al posto di una tolta): linea data da `via`, tempi della strada vera via terra.
for (const f of config.add ?? []) {
  if (find(f)) {
    console.warn(`  ! strada da aggiungere già presente: ${f.a} – ${f.b}`);
    continue;
  }
  // Gli estremi sono i nodi della rete (lo stesso punto delle altre strade della provincia).
  const nodeOf = (id: string) => {
    const l = links.find((x) => !x.harbor && (x.a === id || x.b === id));
    return l ? (l.a === id ? l.points[0]! : l.points[l.points.length - 1]!) : centers.get(id);
  };
  const from = nodeOf(f.a);
  const to = nodeOf(f.b);
  if (!from || !to) {
    console.warn(`  ! strada da aggiungere con province sconosciute: ${f.a} – ${f.b}`);
    continue;
  }
  const route = findRoute(nav, from, to, { canEnter: (c) => nav.grid.province[c] !== 0, terrainFactor: terrain });
  const points: LngLat[] = [from, ...(f.via ?? []), to];
  const lineKm = points.slice(1).reduce((km, p, i) => km + flatKm(points[i]!, p), 0);
  const km = route?.km ?? lineKm;
  let roadKm = 0;
  if (route) for (let k = 1; k < route.points.length; k++) if (route.onRoad[k - 1]) roadKm += flatKm(route.points[k - 1]!, route.points[k]!);
  const road = Math.round((roadKm / Math.max(km, 1e-6)) * 100) / 100;
  links.push({
    a: f.a,
    b: f.b,
    km: Math.round(km * 10) / 10,
    road,
    detour: true,
    points,
    onRoad: points.slice(1).map(() => road >= 0.5),
    bridges: (route?.bridges ?? []).map((n) => nav.bridges[n]!.id),
    rail: false,
    stretch: Math.round(Math.max(1, km / Math.max(lineKm, 1e-6)) * 1000) / 1000,
  });
  // Anche le strade aggiunte a mano hanno il treno, se la ferrovia vera c'è (Drammen–Oslo).
  railBetweenCenters(nav, [links[links.length - 1]!], new Map([[f.a, from], [f.b, to]]), terrain);
}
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
// Approdi: il puntino sulla costa disegnata, uguale al punto dove le armate si imbarcano e sbarcano.
const landings = landOnCoast(links, nav, geo.features.map((f) => ({ id: f.properties.id, geometry: f.geometry })), borders, projectionFor(map.projection));
console.log(`Approdi portati sulla costa: ${landings.rerouted.length} con una strada nuova (${landings.rerouted.join(", ")}).`);
for (const id of landings.missing) console.warn(`  ! approdo senza costa: ${id}`);
const roadsLeft = links.filter((l) => !l.harbor && !l.ferry);
const left: string[] = [];
for (let i = 0; i < roadsLeft.length; i++)
  for (let j = i + 1; j < roadsLeft.length; j++)
    if (linksCross(roadsLeft[i]!, roadsLeft[j]!)) left.push(`${roadsLeft[i]!.a} – ${roadsLeft[i]!.b}  ×  ${roadsLeft[j]!.a} – ${roadsLeft[j]!.b}`);
console.log(`Incroci rimasti dopo le correzioni a mano: ${left.length}`);
for (const s of left) console.log(`  ${s}`);
// Ponti della rete: dove una linea attraversa un fiume (deciso il 19/11/2026). Sono i soli che si vedono e che il genio
// può distruggere; un collegamento con il ponte distrutto è interrotto finché non c'è un ponte di barche.
const bridges: Bridge[] = [];
/** Un attraversamento ha un ponte storico se c'è un ponte vero entro questa distanza (km). */
const HISTORIC_KM = 6;
const realBridges = nav.bridges.filter((b) => !b.network);
const realById = new Map(realBridges.map((b) => [b.id, b]));
let skippedCrossings = 0;
const riverSegs = nav.rivers.flatMap((r) =>
  r.lines.flatMap((line) =>
    line.slice(1).map((q, k) => {
      const p = line[k]!;
      return { river: r.name, p, q, box: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])] as const };
    }),
  ),
);
const cross = (p: LngLat, q: LngLat, r: LngLat, s: LngLat): LngLat | null => {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (d === 0) return null;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d;
  const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [Math.round((p[0] + t * (q[0] - p[0])) * 1000) / 1000, Math.round((p[1] + t * (q[1] - p[1])) * 1000) / 1000];
};
for (let i = 0; i < links.length; i++) {
  const l = links[i]!;
  const found: { at: LngLat; river: string }[] = [];
  for (let k = 1; k < l.points.length; k++) {
    if (l.sea?.[k - 1]) continue;
    const p = l.points[k - 1]!;
    const q = l.points[k]!;
    const [x0, y0, x1, y1] = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    for (const r of riverSegs) {
      if (r.box[2] < x0 || r.box[0] > x1 || r.box[3] < y0 || r.box[1] > y1) continue;
      const at = cross(p, q, r.p, r.q);
      // Lo stesso fiume attraversato più volte a pochi km (anse): un ponte solo.
      if (at && !found.some((f) => f.river === r.river && flatKm(f.at, at) < 3)) found.push({ at, river: r.river });
    }
  }
  // Ponti veri attraversati dalla strada vera del collegamento (ids di nav.bridges, calcolati da buildProvinceLinks).
  const onRoute = (l.bridges ?? []).map((id) => realById.get(id)).filter((b): b is Bridge => !!b);
  // Conta solo se la strada vera tra le due province passava quel fiume (su un ponte: strada o ferrovia del 1933, da
  // nav.json) o se c'è un ponte vero vicino; altrimenti la linea dritta taglia solo un'ansa mentre la strada vera resta
  // su una riva, e lì non c'è niente da attraversare.
  const real = found.filter((f) => onRoute.some((b) => b.river === f.river) || realBridges.some((b) => flatKm(b.at, f.at) <= HISTORIC_KM));
  skippedCrossings += found.length - real.length;
  const ids = real.map((f) => {
    const id = `ponte-${bridges.length + 1}`;
    bridges.push({ id, at: f.at, river: f.river, network: true, historic: true });
    return id;
  });
  links[i] = { ...l, bridges: ids };
}
console.log(`${bridges.length} ponti dove le linee attraversano i fiumi (${skippedCrossings} incroci con un fiume tolti: la strada vera restava su una riva).`);
writeFileSync(join(OUT, "links.json"), JSON.stringify({ mapId: nav.mapId, links, bridges }) + "\n");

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
