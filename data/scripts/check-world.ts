// Controllo della rete del mondo (da rilanciare dopo `build:world`): lo scenario si carica, ogni provincia si raggiunge dalla
// capitale via terra restando in casa, gli approdi sono tutti buoni per imbarcarsi e arrivano all'oceano, le guarnigioni
// stanno dove le mette lo scenario anche dopo il primo avanzamento.
//   npm run check:world -w data
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "@waw/shared";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "maps", "world-1939");
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const map = { ...read("map.json"), scenario: read("scenario.json") } as S.MapData;
const file = read("links.json") as { links: S.ProvinceLink[] };
const { links } = file;
const nav = S.attachLinks(S.decodeNav(read("nav.json")), file);
const problems: string[] = [];
const state = S.createGame(map, { playerNation: "GBR", realNowMs: 0, seed: 0, nav });
const later = S.advance(state, { map, nav }, 5);
for (const a of Object.values(state.armies)) {
  const b = later.armies[a.id];
  const [from, to] = [S.provinceIdAt(nav, a.position), b && S.provinceIdAt(nav, b.position)];
  if (b && !b.move && from !== to) problems.push(`guarnigione spostata: ${a.owner} da ${from} a ${to}`);
}
const nodeOf = (id: string) => S.networkNode(nav, nav.provinceIds.indexOf(id) + 1);
const mover: S.Mover = { speedKmh: S.travelKmh(20), boardMinutes: 5, useRail: true, terrain: S.terrainSpeeds(["infantry"]) };
const next = new Map<string, string[]>();
for (const l of links) if (l.b) for (const [a, b] of [[l.a, l.b], [l.b, l.a]] as const) next.set(a, [...(next.get(a) ?? []), b]);
let byLand = 0;
for (const n of map.nations) {
  const cap = n.capitalProvince;
  const from = cap && state.provinces[cap]!.owner === n.id ? nodeOf(cap) : null;
  if (!cap || !from) continue;
  const home = new Set([cap]);
  for (const x of home) for (const y of next.get(x) ?? []) if (state.provinces[y]!.owner === n.id) home.add(y);
  for (const id of home) {
    if (id === cap) continue;
    if (S.planRoute(state, nav, n.id, from, nodeOf(id)!, mover)) byLand++;
    else problems.push(`via terra: ${n.id} non raggiunge ${id}`);
  }
}
const london = S.harborOf(nav, "GBR_londra")!;
let harbors = 0;
const closed: string[] = [];
for (const p of map.provinces) {
  const at = S.harborOf(nav, p.id);
  if (!at) {
    if (p.coastal) problems.push(`costiera senza approdo: ${p.name}`);
    continue;
  }
  harbors++;
  const shore = S.shoreOf(nav, nav.sea!.harbor[nav.provinceIds.indexOf(p.id)]!, p.id);
  if (!shore || !S.planRoute(state, nav, state.provinces[p.id]!.owner, nodeOf(p.id)!, shore, mover)) problems.push(`imbarco: ${p.name}`);
  if (!S.findSeaRoute(nav, london, at)) closed.push(p.name);
}
console.log(`percorsi via terra riusciti: ${byLand} · approdi: ${harbors} · su mari chiusi: ${closed.length} (${closed.join(", ")})`);
console.log(problems.length ? `${problems.length} problemi:\n  ${problems.join("\n  ")}` : "nessun problema");
