// Rete fissa tra le province (docs/proposta-rete-strade.md): un collegamento per coppia di province confinanti, lungo la
// strada vera tra i loro centri (la costruzione sta in shared/src/nav/links.ts). Le armate la usano per passare da una
// provincia all'altra (shared/src/nav/network.ts).
//
// Uso: npx tsx scripts/build-links.ts   →   data/maps/europe-1933/links.json

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProvinceLinks, cellTerrain, decodeNav, terrainSpeeds, type MapData, type NavFile } from "@waw/shared";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../maps/europe-1933");

const map = JSON.parse(readFileSync(join(OUT, "map.json"), "utf8")) as MapData;
const nav = decodeNav(JSON.parse(readFileSync(join(OUT, "nav.json"), "utf8")) as NavFile);
const infantry = terrainSpeeds(["infantry"]);
const { links, skipped } = buildProvinceLinks(
  nav,
  new Map(map.provinces.map((p) => [p.id, p.center])),
  (cell) => infantry[cellTerrain(nav, cell) ?? "plains"],
);
writeFileSync(join(OUT, "links.json"), JSON.stringify({ mapId: nav.mapId, links }) + "\n");

const degree = new Map<string, number>();
for (const l of links) for (const id of [l.a, l.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
const lonely = nav.provinceIds.filter((id) => !degree.has(id));
console.log(
  `${links.length} collegamenti tra ${degree.size} province (media ${((2 * links.length) / Math.max(degree.size, 1)).toFixed(1)} vicini), ` +
    `${links.filter((l) => l.detour).length} con deviazione, ${links.filter((l) => l.road < 0.5).length} per lo più fuori strada, ` +
    `${links.filter((l) => l.rail).length} con la ferrovia, ${links.filter((l) => (l.bridges ?? []).length > 0).length} con ponti, ${skipped} confini senza passaggio.`,
);
console.log(`Province senza collegamenti (isole o solo via mare): ${lonely.length}${lonely.length ? ` — ${lonely.join(", ")}` : ""}`);
