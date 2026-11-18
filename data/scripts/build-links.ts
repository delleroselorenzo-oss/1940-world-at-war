// Rete fissa tra le province (docs/proposta-rete-strade.md): un collegamento per coppia di province confinanti, lungo la
// strada vera tra i loro centri (la costruzione sta in shared/src/nav/links.ts). Le armate la usano per passare da una
// provincia all'altra (shared/src/nav/network.ts).
//
// Uso: npx tsx scripts/build-links.ts   →   data/maps/europe-1933/links.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProvinceLinks, cellTerrain, decodeNav, flatKm, terrainSpeeds, type FerrySpec, type MapData, type NavFile } from "@waw/shared";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../maps/europe-1933");

const map = JSON.parse(readFileSync(join(OUT, "map.json"), "utf8")) as MapData;
const nav = decodeNav(JSON.parse(readFileSync(join(OUT, "nav.json"), "utf8")) as NavFile);
const infantry = terrainSpeeds(["infantry"]);
const config = JSON.parse(readFileSync(join(OUT, "links.config.json"), "utf8")) as { ferries: FerrySpec[] };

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
const { links, skipped } = buildProvinceLinks(nav, centers, terrain, ferries);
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
