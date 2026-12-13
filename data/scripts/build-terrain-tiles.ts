// Terreno dipinto di tutta la mappa (texture splatting), a tessere e a più livelli di dettaglio, come le mappe online:
// il client scarica solo le tessere inquadrate, del livello adatto allo zoom (client/src/map/ReliefTiles.ts).
// Solo grafica: il terreno di gioco delle province non cambia (docs/game-design.md §9).
//
// Per ogni pixel delle province (livello 0, 100 m per pixel):
//  1. pesi dei tipi di terreno dalla copertura del suolo MODIS, corretti con altitudine, pendenza e latitudine
//     (lib/terrainPaint.ts), sporcati con un rumore perché i confini siano frastagliati;
//  2. colore = media pesata delle texture ripetute di data/textures/terrain (build-terrain-textures.ts);
//  3. per l'ombreggiatura dall'altitudine vera (tessere "terrarium" dello zoom 10, circa 110 m; scaricate la prima volta).
// La terra fuori dalle province (Africa, Medio Oriente) è grigio sabbia ombreggiato e sfuma nel mare verso i bordi, come in
// build-relief.ts; isolette e frange di costa fuori dalle province diventano mare (lib/strayLand.ts).
// I livelli 1–4 (200, 400, 800, 1600 m per pixel) si fanno rimpicciolendo il livello 0. Le tessere di solo mare non ci sono:
// sotto c'è il colore di sfondo della mappa, che è lo stesso.
//
// Lavora in parallelo (un worker per core). Opzioni:
//   --area lngW,latS,lngE,latN  solo i pezzi che toccano questo riquadro (prove veloci; i livelli più bassi restano parziali)
//   --resume                   salta i pezzi già fatti (data/raw/terrain-tiles.progress.json)
//   --coasts                   (mondo) ridipinge solo i pezzi con la costa o una città
//   --cities                   (mondo) ridipinge solo i pezzi con le città
//   --repaint                  con --area: ridipinge solo quel riquadro, tiene il resto, rifà i livelli ridotti che lo toccano
//
// Formato delle tessere: AVIF (circa metà del JPG a parità di aspetto). Per le prove: TERRAIN_FORMAT=png|jpg|avif,
// TERRAIN_QUALITY (qualità AVIF), TERRAIN_OUT (cartella al posto di client/public/terrain).
//
// Scrive client/public/terrain/<livello>/<i>_<j>.avif e client/public/terrain/manifest.json.
//
// --map world-1939 (12/12/2026): la mappa del mondo, stesso programma con altre misure (`WORLD`): 400 m per pixel, altitudine
// leggera (fetch-world-terrain.ts) con le creste ripetute di lib/mountains.ts, terreni per latitudine (lib/worldPaint.ts),
// texture quattro volte più grandi, la terra è solo quella delle province. Scrive in client/public/terrain-world-1939/.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import sharp from "sharp";
import { mapProject, mapUnproject, millerProjection, type LngLat, type MapData } from "@waw/shared";
import { addMountainDetail, loadMountainDetail, type MountainDetail } from "./lib/mountains.js";
import { cityPainter, placeCities, planLibrary, type WorldCity } from "./lib/worldCities.js";
import { worldShares, worldWeights } from "./lib/worldPaint.js";
import { fbm } from "./lib/noise.js";
import { decodePng } from "./lib/png.js";
import { Dem } from "./lib/dem.js";
import { Raster } from "./lib/raster.js";
import { dropStrayLand, STRAY_LAND_KM } from "./lib/strayLand.js";
import {
  addTexture,
  blurred,
  CLASSES,
  COVER_SHARES,
  K,
  LANDCOVER_CODE,
  loadTexture,
  mix,
  smoothstep,
  terrainWeights,
  variantWeights,
  type RGB,
  type Texture,
} from "./lib/terrainPaint.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RAW = join(ROOT, "raw");
/** Quale mappa: dalla riga di comando, e ai worker dal principale. */
const MAP_ID: string = isMainThread ? (process.argv.includes("--map") ? process.argv[process.argv.indexOf("--map") + 1]! : "europe-1933") : (workerData as Shared).mapId;
const WORLD = MAP_ID === "world-1939";
const MAP = join(ROOT, "maps", MAP_ID);
const miller = millerProjection();
const project = (p: LngLat): [number, number] => (WORLD ? miller.project(p) : mapProject(p));
const unproject = (p: [number, number]): LngLat => (WORLD ? miller.unproject(p) : mapUnproject(p));
const TEXTURES = join(ROOT, "textures", "terrain");
const OUT = process.env.TERRAIN_OUT ?? join(ROOT, "..", "client", "public", WORLD ? `terrain-${MAP_ID}` : "terrain");
const PROGRESS = join(RAW, WORLD ? `terrain-tiles.${MAP_ID}.progress.json` : "terrain-tiles.progress.json");

/**
 * Lato di un pixel del livello 0, in km proiettati. Nel mondo 192 tessere esatte per un giro intero (circa 407 m per pixel):
 * la mappa si srotola e le tessere combaciano a tutti i livelli.
 */
const PIXEL_KM = WORLD ? miller.wrapWidthKm! / (192 * 512) : 0.1;
/** Le texture e le macchie del terreno si stendono con questa scala (nel mondo quattro volte più grandi). */
const PAINT_SCALE = PIXEL_KM / 0.1;
/** Lato delle tessere, in pixel (uguale a ogni livello). */
const TILE_PX = 512;
/** Un pezzo di lavoro = 2×2 tessere del livello 0, con un margine per le sfocature dell'altitudine. */
const CHUNK_PX = TILE_PX * 2;
const CHUNK_KM = CHUNK_PX * PIXEL_KM;
const MARGIN = 32;
/** Livelli: 0 = 100 m per pixel, ogni livello il doppio. */
const LEVELS = 5;
const FORMAT = (process.env.TERRAIN_FORMAT ?? "avif") as "avif" | "jpg" | "png";
/** Qualità AVIF (scelta confrontando le tessere con l'originale senza perdite, 5/12/2026). */
const AVIF_QUALITY = Number(process.env.TERRAIN_QUALITY ?? 65);
/** Griglia della terra (province, terra fuori gioco), come build-relief.ts. */
const COARSE_DEG = WORLD ? 0.05 : 0.0125;
const LANDCOVER_STEP = WORLD ? 0.02 : 0.01;
const SEA: RGB = [0xa9, 0xc4, 0xd4];
const FOREIGN: RGB = [0xd3, 0xcf, 0xc4];
/** La terra fuori gioco sfuma nel mare entro questa distanza dai bordi dell'immagine e del riquadro della mappa. */
const FADE_KM = 280;

interface Shared {
  mapId: string;
  /** Città del mondo (lib/worldCities.ts); in Europa le immagini di build-cities.ts. */
  worldCities: WorldCity[];
  bbox: [number, number, number, number];
  extent: { x: number; y: number; width: number; height: number };
  coarse: SharedArrayBuffer;
  coarseW: number;
  coarseH: number;
  cover: SharedArrayBuffer;
  coverW: number;
  coverH: number;
}

interface Chunk {
  ci: number;
  cj: number;
  /** Ci sono province: terreno dipinto e altitudine dello zoom 10; altrimenti solo terra fuori gioco (zoom 7). */
  province: boolean;
}

// ——— Principale: griglie comuni, pezzi da fare, worker, livelli ridotti ———

async function main() {
  const args = process.argv.slice(2);
  const areaArg = args.includes("--area") ? args[args.indexOf("--area") + 1]!.split(",").map(Number) : null;
  const onlyCities = WORLD && args.includes("--cities");
  const onlyCoasts = WORLD && args.includes("--coasts");
  const repaint = onlyCoasts || (args.includes("--repaint") && areaArg !== null) || onlyCities;
  const resume = args.includes("--resume") || repaint;
  const extent = JSON.parse(readFileSync(join(MAP, "relief.json"), "utf8")) as Shared["extent"];
  const bbox: Shared["bbox"] = WORLD
    ? [-180, Math.round(unproject([0, extent.y + extent.height])[1]), 180, Math.round(unproject([0, extent.y])[1])]
    : (JSON.parse(readFileSync(join(MAP, "config.json"), "utf8")) as { bbox: Shared["bbox"] }).bbox;

  console.log("· Terra delle province e fuori gioco");
  const land = new Raster(bbox, COARSE_DEG);
  // Nel mondo la terra è solo l'unione delle province (docs/mappa-mondo.md): niente terra fuori gioco.
  if (!WORLD) {
    const world = JSON.parse(readFileSync(join(RAW, "ne_10m_admin_1_states_provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>;
    for (const f of world.features) if (f.geometry) land.fill(f.geometry, 2);
  }
  const shapes = JSON.parse(readFileSync(join(MAP, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>;
  for (const f of shapes.features) land.fill(f.geometry, 1);
  const coarse = new SharedArrayBuffer(land.width * land.height);
  const codes = new Uint8Array(coarse);
  for (let i = 0; i < codes.length; i++) codes[i] = land.cells[i] === 1 ? 1 : land.cells[i]! > 0 ? 2 : 0;
  const dropped = WORLD ? 0 : dropStrayLand(codes, land.width, land.height, bbox[3], COARSE_DEG, STRAY_LAND_KM);
  console.log(`  ${dropped} celle di terra sparsa diventano mare`);

  console.log("· Copertura del suolo");
  const coverW = Math.round((bbox[2] - bbox[0]) / LANDCOVER_STEP);
  const coverH = Math.round((bbox[3] - bbox[1]) / LANDCOVER_STEP);
  const cover = new SharedArrayBuffer(coverW * coverH);
  const coverCodes = new Uint8Array(cover);
  const dir = join(RAW, WORLD ? "landcover-world" : "landcover");
  for (const name of (await import("node:fs")).readdirSync(dir)) {
    const [lng0, lat0] = name.replace(".png", "").split("_").map(Number) as [number, number];
    const img = decodePng(readFileSync(join(dir, name)));
    const top = lat0 + img.height * LANDCOVER_STEP;
    for (let py = 0; py < img.height; py++)
      for (let px = 0; px < img.width; px++) {
        const o = (py * img.width + px) * img.channels;
        if (img.channels === 4 && img.data[o + 3] === 0) continue;
        const code = LANDCOVER_CODE.get(`${img.data[o]},${img.data[o + 1]},${img.data[o + 2]}`);
        if (!code) continue;
        const col = Math.floor((lng0 + (px + 0.5) * LANDCOVER_STEP - bbox[0]) / LANDCOVER_STEP);
        const row = Math.floor((bbox[3] - top + (py + 0.5) * LANDCOVER_STEP) / LANDCOVER_STEP);
        if (col >= 0 && row >= 0 && col < coverW && row < coverH) coverCodes[row * coverW + col] = code;
      }
  }

  // Nel mondo la costa è quella disegnata dalle province (13/12/2026, idea di Lorenzo): l'acqua dei satelliti collegata al mare
  // (baie, estuari, frange di costa) dentro la sagoma di una provincia prende il terreno che ha accanto. Restano i laghi.
  const coastCells = WORLD ? fillCoasts(coverCodes, coverW, coverH, codes, land.width, land.height) : null;

  console.log("· Pezzi da dipingere");
  const shared: Shared = { mapId: MAP_ID, worldCities: WORLD ? worldCities(shapes) : [], bbox, extent, coarse, coarseW: land.width, coarseH: land.height, cover, coverW, coverH };
  const nx = Math.ceil(extent.width / CHUNK_KM - 1e-6);
  const ny = Math.ceil(extent.height / CHUNK_KM);
  const done = new Map<string, [number, number][]>(resume && existsSync(PROGRESS) ? Object.entries(JSON.parse(readFileSync(PROGRESS, "utf8"))) : []);
  if (!resume) {
    rmSync(OUT, { recursive: true, force: true });
    rmSync(PROGRESS, { force: true });
    done.clear();
  }
  mkdirSync(join(OUT, "0"), { recursive: true });
  const area = areaArg ? ([project([areaArg[0]!, areaArg[1]!]), project([areaArg[2]!, areaArg[3]!]), project([areaArg[0]!, areaArg[3]!]), project([areaArg[2]!, areaArg[1]!])] as [number, number][]) : null;
  const chunks: Chunk[] = [];
  for (let cj = 0; cj < ny; cj++)
    for (let ci = 0; ci < nx; ci++) {
      const x0 = extent.x + ci * CHUNK_KM;
      const y0 = extent.y + cj * CHUNK_KM;
      if (area) {
        const minX = Math.min(...area.map((p) => p[0]));
        const maxX = Math.max(...area.map((p) => p[0]));
        const minY = Math.min(...area.map((p) => p[1]));
        const maxY = Math.max(...area.map((p) => p[1]));
        if (x0 + CHUNK_KM < minX || x0 > maxX || y0 + CHUNK_KM < minY || y0 > maxY) continue;
      }
      if (onlyCities && !shared.worldCities.some((c) => c.x + 90 > x0 && c.x - 90 < x0 + CHUNK_KM && c.y + 90 > y0 && c.y - 90 < y0 + CHUNK_KM)) continue;
      if (onlyCoasts) {
        const [lng0, lat0] = unproject([x0 - 3, y0 - 3]);
        const [lng1, lat1] = unproject([x0 + CHUNK_KM + 3, y0 + CHUNK_KM + 3]);
        const col = (v: number) => Math.max(0, Math.min(coverW - 1, Math.floor((v - bbox[0]) / LANDCOVER_STEP)));
        const row = (v: number) => Math.max(0, Math.min(coverH - 1, Math.floor((bbox[3] - v) / LANDCOVER_STEP)));
        let hit = false;
        for (let r = row(lat0); r <= row(lat1) && !hit; r++) for (let c = col(lng0); c <= col(lng1) && !hit; c++) hit = coastCells![r * coverW + c] === 1;
        if (!hit && !shared.worldCities.some((c) => c.x + 70 > x0 && c.x - 70 < x0 + CHUNK_KM && c.y + 70 > y0 && c.y - 70 < y0 + CHUNK_KM)) continue;
      }
      if (done.has(`${ci}_${cj}`) && !repaint) continue;
      let province = false;
      let any = false;
      const probe = 1.5 * PAINT_SCALE;
      for (let y = -2 * probe; y <= CHUNK_KM + 2 * probe && !province; y += probe)
        for (let x = -2 * probe; x <= CHUNK_KM + 2 * probe; x += probe) {
          const [lng, lat] = unproject([x0 + x, y0 + y]);
          const i = land.indexOf(lng, lat);
          const c = i < 0 ? 0 : codes[i]!;
          if (c > 0) any = true;
          if (c === 1) {
            province = true;
            break;
          }
        }
      if (any) chunks.push({ ci, cj, province });
    }
  const withProvinces = chunks.filter((c) => c.province).length;
  console.log(`  ${chunks.length} pezzi da ${CHUNK_KM} km (${withProvinces} con province), ${done.size} già fatti`);

  const workers = Math.max(1, Math.min(cpus().length - 1, 9));
  console.log(`· Pittura con ${workers} worker`);
  const started = Date.now();
  /** Tessere del livello 0 rifatte in questo giro: solo i livelli ridotti che le contengono si rifanno. */
  let changed = new Set<string>();
  let next = 0;
  let finished = 0;
  // Prima i pezzi con le province (i più lenti), così alla fine non resta un pezzo lungo da solo.
  chunks.sort((a, b) => Number(b.province) - Number(a.province));
  await Promise.all(
    Array.from({ length: workers }, () => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: shared });
      return new Promise<void>((resolve, reject) => {
        const feed = () => {
          if (next >= chunks.length) {
            void w.terminate().then(() => resolve());
            return;
          }
          w.postMessage(chunks[next++]);
        };
        w.on("message", (msg: { ci: number; cj: number; tiles: [number, number][] }) => {
          done.set(`${msg.ci}_${msg.cj}`, msg.tiles);
          for (const [i, j] of msg.tiles) changed.add(`${i}_${j}`);
          finished++;
          if (finished % 20 === 0 || finished === chunks.length) {
            writeFileSync(PROGRESS, JSON.stringify(Object.fromEntries(done)));
            const min = (Date.now() - started) / 60000;
            console.log(`  ${finished}/${chunks.length} pezzi · ${min.toFixed(1)} min · ancora circa ${((min / finished) * (chunks.length - finished)).toFixed(0)} min`);
          }
          feed();
        });
        w.on("error", reject);
        feed();
      });
    }),
  );
  writeFileSync(PROGRESS, JSON.stringify(Object.fromEntries(done)));

  console.log("· Livelli ridotti");
  const levels: string[][] = [[...new Set([...done.values()].flat().map(([i, j]) => `${i}_${j}`))].sort()];
  for (let level = 1; level < LEVELS; level++) {
    const parents = new Map<string, [number, number]>();
    for (const key of levels[level - 1]!) {
      const [i, j] = key.split("_").map(Number) as [number, number];
      parents.set(`${i >> 1}_${j >> 1}`, [i >> 1, j >> 1]);
    }
    mkdirSync(join(OUT, String(level)), { recursive: true });
    const have = new Set(levels[level - 1]);
    const rebuilt = new Set<string>();
    const reduce = async (key: string, pi: number, pj: number) => {
      const rgba = new Uint8Array(TILE_PX * TILE_PX * 4);
      for (let p = 0; p < TILE_PX * TILE_PX; p++) rgba.set([...SEA, 255], p * 4);
      for (let q = 0; q < 4; q++) {
        const ci = pi * 2 + (q & 1);
        const cj = pj * 2 + (q >> 1);
        if (!have.has(`${ci}_${cj}`)) continue;
        const child = { data: await readTile(join(OUT, String(level - 1), `${ci}_${cj}`)) };
        const half = TILE_PX / 2;
        for (let y = 0; y < half; y++)
          for (let x = 0; x < half; x++)
            for (let c = 0; c < 3; c++) {
              const s = (yy: number, xx: number) => child.data[(yy * TILE_PX + xx) * 4 + c]!;
              rgba[((y + (q >> 1) * half) * TILE_PX + x + (q & 1) * half) * 4 + c] = (s(2 * y, 2 * x) + s(2 * y, 2 * x + 1) + s(2 * y + 1, 2 * x) + s(2 * y + 1, 2 * x + 1) + 2) >> 2;
            }
      }
      await writeTile(join(OUT, String(level), key), rgba);
    };
    const todo = [...parents].filter(([, [pi, pj]]) => [0, 1, 2, 3].some((q) => changed.has(`${pi * 2 + (q & 1)}_${pj * 2 + (q >> 1)}`)));
    for (const [key] of todo) rebuilt.add(key);
    // Otto alla volta: leggere e scrivere gli AVIF prende quasi tutto il tempo, e lo fanno altri thread.
    let at = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (at < todo.length) {
          const [key, [pi, pj]] = todo[at++]!;
          await reduce(key, pi, pj);
        }
      }),
    );
    levels.push([...parents.keys()].sort());
    changed = rebuilt;
    console.log(`  livello ${level}: ${parents.size} tessere (${rebuilt.size} rifatte)`);
  }
  writeFileSync(
    join(OUT, "manifest.json"),
    JSON.stringify({ x: extent.x, y: extent.y, pixelKm: PIXEL_KM, tilePx: TILE_PX, format: FORMAT, levels: levels.map((tiles, l) => ({ km: PIXEL_KM * 2 ** l, tiles })) }) + "\n",
  );
  console.log(`  livello 0: ${levels[0]!.length} tessere · fatto in ${((Date.now() - started) / 60000).toFixed(1)} min`);
}

/**
 * Acqua (e celle senza dati) della copertura collegata al mare: diventa il terreno della cella di terra più vicina.
 * Restituisce le celle cambiate che stanno dentro una provincia. Modifica `cover`.
 */
function fillCoasts(cover: Uint8Array, w: number, h: number, land: Uint8Array, lw: number, lh: number): Uint8Array {
  const water = LANDCOVER_CODE.get("134,202,227")!;
  const wet = (i: number) => cover[i] === water || cover[i] === 0;
  const inLand = (i: number) => land[Math.min(lh - 1, Math.floor((Math.floor(i / w) / h) * lh)) * lw + Math.min(lw - 1, Math.floor(((i % w) / w) * lw))] === 1;
  const around = (i: number, visit: (j: number) => void) => {
    const c = i % w;
    visit(c > 0 ? i - 1 : i + w - 1);
    visit(c < w - 1 ? i + 1 : i - w + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  };
  // Dal mare verso l'interno, di acqua in acqua.
  const open = new Uint8Array(w * h);
  let queue: number[] = [];
  for (let i = 0; i < open.length; i++)
    if (wet(i) && !inLand(i)) {
      open[i] = 1;
      queue.push(i);
    }
  for (let k = 0; k < queue.length; k++)
    around(queue[k]!, (j) => {
      if (open[j] || !wet(j)) return;
      open[j] = 1;
      queue.push(j);
    });
  // Dalla terra verso il mare, il terreno si allarga nelle celle da riempire (e un po' oltre la costa, per le sfumature).
  const changed = new Uint8Array(w * h);
  queue = [];
  for (let i = 0; i < open.length; i++) {
    if (open[i] || wet(i)) continue;
    let edge = false;
    around(i, (j) => (edge ||= open[j] === 1));
    if (edge) queue.push(i);
  }
  let filled = 0;
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k]!;
    around(i, (j) => {
      if (open[j] !== 1) return;
      open[j] = 2;
      cover[j] = cover[i]!;
      if (inLand(j)) {
        changed[j] = 1;
        filled++;
      }
      queue.push(j);
    });
  }
  console.log(`  coste: ${filled} celle d'acqua dentro le province diventano terra`);
  return changed;
}

/** Città del mondo: pianta, posto e grandezza (superficie della provincia come si vede sulla mappa). */
function worldCities(shapes: FeatureCollection<Polygon | MultiPolygon>): WorldCity[] {
  const load = (id: string) => JSON.parse(readFileSync(join(ROOT, "maps", id, "map.json"), "utf8")) as MapData;
  const area = new Map<string, number>();
  const rings = new Map<string, [number, number][][]>();
  for (const f of shapes.features) {
    let sum = 0;
    for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const pts = poly[0]!.map((q) => project(q as LngLat));
      let a = 0;
      for (let i = 1; i < pts.length; i++) a += pts[i - 1]![0] * pts[i]![1] - pts[i]![0] * pts[i - 1]![1];
      sum += Math.abs(a) / 2;
      const id = (f.properties as { id: string }).id;
      rings.set(id, [...(rings.get(id) ?? []), pts]);
    }
    area.set((f.properties as { id: string }).id, sum);
  }
  const library = planLibrary(RAW, load("europe-1933"));
  console.log(`  piante intere: ${Object.entries(library).map(([k, v]) => `${k} ${v.length} (${v.filter((p) => p.full >= 7).length} grandi)`).join(", ")}`);
  // Confini con le altre province (non le coste), un punto ogni 3 km circa.
  const lines = new Map<string, [number, number][]>();
  const { borders } = JSON.parse(readFileSync(join(MAP, "borders.json"), "utf8")) as { borders: { a: string; b: string; points: LngLat[] }[] };
  for (const { a, b, points } of borders) {
    if (!a || !b) continue;
    const pts = points.map(project);
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1]!, pts[i]!];
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3));
      for (let k = 0; k <= n; k++) for (const id of [a, b]) {
        const line = lines.get(id) ?? [];
        if (k === 0) lines.set(id, line);
        line.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
      }
    }
  }
  const inside = (id: string, x: number, y: number) =>
    (rings.get(id) ?? []).some((r) => {
      let odd = false;
      for (let i = 1; i < r.length; i++) {
        const [p, q] = [r[i - 1]!, r[i]!];
        if (p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0])) odd = !odd;
      }
      return odd;
    });
  return placeCities(load(MAP_ID), library, project, (id) => area.get(id) ?? 0, (id) => lines.get(id) ?? [], inside);
}

// ——— Worker: dipinge un pezzo alla volta ———

async function worker() {
  // Un worker per core: libvips non deve aprire altri thread.
  sharp.concurrency(1);
  const shared = workerData as Shared;
  const coarse = new Uint8Array(shared.coarse);
  const cover = new Uint8Array(shared.cover);
  const textures = CLASSES.map((k) => loadTexture(TEXTURES, k, PIXEL_KM / PAINT_SCALE));
  const city = loadCities();
  const world = { cities: shared.worldCities, paint: cityPainter(RAW) };
  const cityValue = new Map(shared.worldCities.map((c) => [c.id, c.value]));
  const mountains = WORLD ? await loadMountainDetail() : null;
  const shapes = (JSON.parse(readFileSync(join(MAP, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>).features.map((f) => ({ geometry: f.geometry, box: boxOf(f.geometry), value: cityValue.get((f.properties as { id: string }).id) ?? 1 }));
  const dem10 = new Dem(10, 300);
  const dem7 = new Dem(7, 200);
  const queue: Chunk[] = [];
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const chunk = queue.shift()!;
      const tiles = await paintChunk(chunk, shared, coarse, cover, textures, city, shapes, chunk.province && !WORLD ? dem10 : dem7, mountains, world);
      parentPort!.postMessage({ ci: chunk.ci, cj: chunk.cj, tiles });
    }
    busy = false;
  };
  parentPort!.on("message", (chunk: Chunk) => {
    queue.push(chunk);
    void run();
  });
}

async function paintChunk(
  { ci, cj, province }: Chunk,
  shared: Shared,
  coarse: Uint8Array,
  cover: Uint8Array,
  textures: Texture[],
  city: ReturnType<typeof loadCities>,
  shapes: { geometry: Polygon | MultiPolygon; box: [number, number, number, number]; value: number }[],
  dem: Dem,
  mountains: MountainDetail | null,
  world: { cities: WorldCity[]; paint: ReturnType<typeof cityPainter> },
): Promise<[number, number][]> {
  const { bbox, extent } = shared;
  const E = CHUNK_PX + 2 * MARGIN;
  const n = E * E;
  const ox = extent.x + ci * CHUNK_KM - MARGIN * PIXEL_KM;
  const oy = extent.y + cj * CHUNK_KM - MARGIN * PIXEL_KM;
  const lngs = new Float64Array(n);
  const lats = new Float64Array(n);
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let py = 0; py < E; py++)
    for (let px = 0; px < E; px++) {
      const [lng, lat] = unproject([ox + (px + 0.5) * PIXEL_KM, oy + (py + 0.5) * PIXEL_KM]);
      const i = py * E + px;
      lngs[i] = lng;
      lats[i] = lat;
      box = [Math.min(box[0], lng), Math.min(box[1], lat), Math.max(box[2], lng), Math.max(box[3], lat)];
    }

  // Terra fuori gioco: quota letta (bilineare) dalla griglia larga, così la costa non ha scalini da 1 km.
  const coarseAt = (lng: number, lat: number, code: number) => {
    const x = (lng - bbox[0]) / COARSE_DEG - 0.5;
    const y = (bbox[3] - lat) / COARSE_DEG - 0.5;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const v = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= shared.coarseW || yy >= shared.coarseH ? 0 : coarse[yy * shared.coarseW + xx] === code ? 1 : 0);
    return (v(ix, iy) * (1 - fx) + v(ix + 1, iy) * fx) * (1 - fy) + (v(ix, iy + 1) * (1 - fx) + v(ix + 1, iy + 1) * fx) * fy;
  };
  const foreign = new Float32Array(n);
  for (let i = 0; i < n; i++) foreign[i] = coarseAt(lngs[i]!, lats[i]!, 2);

  // Province: griglia fine (circa 150 m) con le sole forme che toccano il pezzo; nel pezzo vero 4 punti per pixel.
  const prov = new Float32Array(n);
  /** Provincia con la città sotto il pixel (mondo), 0 altrove. */
  const within = new Uint16Array(n);
  if (province) {
    const fine = new Raster([box[0] - 0.01, box[1] - 0.01, box[2] + 0.01, box[3] + 0.01], WORLD ? 0.0035 : 0.0015);
    for (const s of shapes) if (s.box[0] <= fine.bbox[2] && s.box[2] >= fine.bbox[0] && s.box[1] <= fine.bbox[3] && s.box[3] >= fine.bbox[1]) fine.fill(s.geometry, s.value);
    const q = PIXEL_KM / 4;
    for (let py = 0; py < E; py++)
      for (let px = 0; px < E; px++) {
        const i = py * E + px;
        const inner = px >= MARGIN && py >= MARGIN && px < E - MARGIN && py < E - MARGIN;
        if (!inner) {
          prov[i] = fine.valueAt(lngs[i]!, lats[i]!) > 0 ? 1 : 0;
          continue;
        }
        let s = 0;
        for (const [dx, dy] of [[-q, -q], [q, -q], [-q, q], [q, q]] as const) {
          const [lng, lat] = unproject([ox + (px + 0.5) * PIXEL_KM + dx, oy + (py + 0.5) * PIXEL_KM + dy]);
          const v = fine.valueAt(lng, lat);
          if (v > 0) s++;
          if (v > 1) within[i] = v;
        }
        prov[i] = s / 4;
      }
  }

  // Altitudine solo sulla terra (in mare 0).
  const isLand = (i: number) => prov[i]! > 0 || foreign[i]! > 0.02;
  const need = new Set<number>();
  for (let i = 0; i < n; i++)
    if (isLand(i)) {
      need.add(dem.tileOf(lngs[i]!, lats[i]!));
      // Nel mondo le tessere sono larghe come il pezzo: servono anche le vicine, per i punti sul bordo.
      if (WORLD && i % 7 === 0) for (const d of [-0.03, 0.03]) for (const g of [-0.02, 0.02]) need.add(dem.tileOf(clampTo(lngs[i]! + d, -179.999, 179.999), lats[i]! + g));
    }
  await dem.ensure(need);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) if (isLand(i)) h[i] = Math.max(0, dem.at(lngs[i]!, lats[i]!));
  if (mountains) addMountainDetail(mountains, h, E, E, ci * CHUNK_PX - MARGIN, cj * CHUNK_PX - MARGIN);
  const hs = blurred(h, E, E, 0.8);
  const hBig = blurred(h, E, E, 6);

  // Copertura del suolo del pezzo, ammorbidita.
  const cv = province ? coverShares(cover, shared, box) : null;

  const alt = (40 * Math.PI) / 180;
  const L = [-Math.cos(alt) * Math.SQRT1_2, -Math.cos(alt) * Math.SQRT1_2, Math.sin(alt)] as const;
  const step = PIXEL_KM * 2000;
  const shadeAt = (hh: Float32Array, i: number, exaggeration: number) => {
    const nx = (-(hh[i + 1]! - hh[i - 1]!) / step) * exaggeration;
    const ny = (-(hh[i + E]! - hh[i - E]!) / step) * exaggeration;
    return (nx * L[0] + ny * L[1] + L[2]) / Math.hypot(nx, ny, 1) / L[2];
  };

  // Città che arrivano in questo pezzo.
  const near = city.places.filter((t) => t.x + t.width >= ox && t.x <= ox + E * PIXEL_KM && t.y + t.height >= oy && t.y <= oy + E * PIXEL_KM);
  const reach = E * PIXEL_KM;
  const nearWorld = world.cities.filter((c) => c.x + c.r * 1.4 >= ox && c.x - c.r * 1.4 <= ox + reach && c.y + c.r * 1.4 >= oy && c.y - c.r * 1.4 <= oy + reach);
  const w = new Float64Array(K);
  const vw = new Float64Array(3);
  const tiles: [number, number][] = [];
  for (let sy = 0; sy < 2; sy++)
    for (let sx = 0; sx < 2; sx++) {
      const rgba = new Uint8Array(TILE_PX * TILE_PX * 4);
      let anyLand = false;
      for (let ty = 0; ty < TILE_PX; ty++)
        for (let tx = 0; tx < TILE_PX; tx++) {
          const px = MARGIN + sx * TILE_PX + tx;
          const py = MARGIN + sy * TILE_PX + ty;
          const i = py * E + px;
          let c: RGB = SEA;
          const lng = lngs[i]!;
          const lat = lats[i]!;
          if (foreign[i]! > 0.02 && prov[i]! < 1) {
            const X = ox + (px + 0.5) * PIXEL_KM;
            const Y = oy + (py + 0.5) * PIXEL_KM;
            const fine = shadeAt(hs, i, 1.7);
            const k = clampTo(1 + (fine - 1) * 0.5, 0.72, 1.12);
            let f: RGB = [FOREIGN[0] * k, FOREIGN[1] * k, FOREIGN[2] * k];
            const edgeKm = Math.min(X - extent.x, Y - extent.y, extent.x + extent.width - X, extent.y + extent.height - Y);
            const bboxKm = Math.max(0, Math.min((lng - bbox[0]) * 111 * Math.cos((lat * Math.PI) / 180), (bbox[2] - lng) * 111 * Math.cos((lat * Math.PI) / 180), (lat - bbox[1]) * 111, (bbox[3] - lat) * 111));
            f = mix(f, SEA, 1 - smoothstep(0, FADE_KM, Math.min(edgeKm, bboxKm)));
            c = mix(SEA, f, smoothstep(0.3, 0.7, foreign[i]!));
          }
          if (prov[i]! > 0 && cv) {
            const X = ox + (px + 0.5) * PIXEL_KM;
            const Y = oy + (py + 0.5) * PIXEL_KM;
            const e = hs[i]!;
            const slope = Math.hypot((hs[i + 1]! - hs[i - 1]!) / step, (hs[i + E]! - hs[i - E]!) / step);
            for (let k = 0; k < K; k++) w[k] = cv.at(k, lng, lat);
            const water = cv.at(K, lng, lat);
            const Xp = X / PAINT_SCALE;
            const Yp = Y / PAINT_SCALE;
            if (WORLD) worldWeights(w, lat, e, slope, Xp, Yp);
            else terrainWeights(w, lat, e, slope, X, Y);
            variantWeights(Xp, Yp, vw);
            let p: RGB = [0, 0, 0];
            for (let k = 0; k < K; k++) if (w[k]! >= 0.004) addTexture(textures[k]!, k, Xp, Yp, vw, w[k]!, p);
            // Variazioni ampie di tono (decine di km): spezzano ancora la ripetizione.
            const tone = 1 + 0.06 * fbm(Xp / 30, Yp / 30, 2, 0, 71);
            const warm = 5 * fbm(Xp / 45, Yp / 45, 2, 0, 73);
            const shade = clampTo(1 + (shadeAt(hs, i, 1.7) - 1) * 0.85, 0.42, 1.3) * clampTo(1 + (shadeAt(hBig, i, 5) - 1) * 0.3, 0.75, 1.12);
            p = [(p[0] * tone + warm) * shade, p[1] * tone * shade, (p[2] * tone - warm) * shade];
            if (near.length) p = paintCity(p, city, near, X, Y, shade);
            if (within[i]) {
              const c = nearWorld.find((c) => c.value === within[i]);
              if (c) p = world.paint(p, c, X, Y, PIXEL_KM, shade, slope);
            }
            // Laghi (dalla copertura): stesso colore del mare.
            p = mix(p, SEA, smoothstep(0.45, 0.6, water + 0.15 * fbm(Xp / 2, Yp / 2, 2, 0, 75)));
            c = mix(c, p, prov[i]!);
          }
          if (c !== SEA) anyLand = true;
          const o = (ty * TILE_PX + tx) * 4;
          rgba[o] = clamp(c[0]);
          rgba[o + 1] = clamp(c[1]);
          rgba[o + 2] = clamp(c[2]);
          rgba[o + 3] = 255;
        }
      if (!anyLand) continue;
      const ti = ci * 2 + sx;
      const tj = cj * 2 + sy;
      await writeTile(join(OUT, "0", `${ti}_${tj}`), rgba);
      tiles.push([ti, tj]);
    }
  return tiles;
}

/** Quote dei tipi di terreno e dell'acqua intorno al riquadro `box`, dalla griglia comune dei codici MODIS, ammorbidite. */
function coverShares(cover: Uint8Array, shared: Shared, box: [number, number, number, number]) {
  const { bbox } = shared;
  const gx0 = Math.max(0, Math.floor((box[0] - bbox[0]) / LANDCOVER_STEP) - 5);
  const gy0 = Math.max(0, Math.floor((bbox[3] - box[3]) / LANDCOVER_STEP) - 5);
  const gx1 = Math.min(shared.coverW - 1, Math.ceil((box[2] - bbox[0]) / LANDCOVER_STEP) + 5);
  const gy1 = Math.min(shared.coverH - 1, Math.ceil((bbox[3] - box[1]) / LANDCOVER_STEP) + 5);
  const gw = gx1 - gx0 + 1;
  const gh = gy1 - gy0 + 1;
  const shares = Array.from({ length: K + 1 }, () => new Float32Array(gw * gh));
  const latShares = new Float32Array(K + 1);
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const code = cover[(gy0 + y) * shared.coverW + gx0 + x]!;
      if (WORLD) worldShares(code, bbox[3] - (gy0 + y + 0.5) * LANDCOVER_STEP, latShares);
      const s = WORLD ? latShares : COVER_SHARES[code]!;
      for (let k = 0; k <= K; k++) shares[k]![y * gw + x] = s[k]!;
    }
  const soft = shares.map((s) => blurred(s, gw, gh, 1.2));
  return {
    at(k: number, lng: number, lat: number): number {
      const s = soft[k]!;
      const x = (lng - bbox[0]) / LANDCOVER_STEP - 0.5 - gx0;
      const y = (bbox[3] - lat) / LANDCOVER_STEP - 0.5 - gy0;
      const ix = Math.max(0, Math.min(gw - 2, Math.floor(x)));
      const iy = Math.max(0, Math.min(gh - 2, Math.floor(y)));
      const fx = Math.max(0, Math.min(1, x - ix));
      const fy = Math.max(0, Math.min(1, y - iy));
      const a = s[iy * gw + ix]! + (s[iy * gw + ix + 1]! - s[iy * gw + ix]!) * fx;
      const b = s[(iy + 1) * gw + ix]! + (s[(iy + 1) * gw + ix + 1]! - s[(iy + 1) * gw + ix]!) * fx;
      return a + (b - a) * fy;
    },
  };
}


/**
 * Città disegnate (build-cities.ts): le stesse immagini che il gioco mostra da vicino, rimpicciolite e dipinte sul terreno,
 * così da lontano la città ha la stessa forma. Copie PNG in data/raw/cities; le ultime usate restano in memoria.
 */
function loadCities() {
  const file = join(ROOT, "..", "client", "public", "cities", "manifest.json");
  const manifest = !WORLD && existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as { pixelKm: number; cities: { id: string; x: number; y: number; width: number; height: number }[] })
    : { pixelKm: 0.04, cities: [] };
  const cache = new Map<string, { width: number; height: number; data: Uint8Array } | null>();
  const image = (id: string) => {
    if (!cache.has(id)) {
      const png = join(RAW, "cities", `${id}.png`);
      cache.set(id, existsSync(png) ? decodePng(readFileSync(png)) : null);
      if (cache.size > 12) cache.delete(cache.keys().next().value!);
    }
    return cache.get(id) ?? null;
  };
  return { pixelKm: manifest.pixelKm, places: manifest.cities, image };
}

/** Colore della città nel punto (X, Y), media dei pixel che cadono nel pixel del terreno; null fuori dalla città. */
function paintCity(p: RGB, city: ReturnType<typeof loadCities>, near: ReturnType<typeof loadCities>["places"], X: number, Y: number, shade: number): RGB {
  for (const place of near) {
    if (X < place.x || Y < place.y || X >= place.x + place.width || Y >= place.y + place.height) continue;
    const img = city.image(place.id);
    if (!img) continue;
    const c = [0, 0, 0];
    let alpha = 0;
    // 3×3 punti nel pixel del terreno (100 m, cioè 2,5 pixel della città).
    for (const dy of [-0.033, 0, 0.033])
      for (const dx of [-0.033, 0, 0.033]) {
        const u = Math.floor((X + dx - place.x) / city.pixelKm);
        const v = Math.floor((Y + dy - place.y) / city.pixelKm);
        if (u < 0 || v < 0 || u >= img.width || v >= img.height) continue;
        const o = (v * img.width + u) * 4;
        const a = img.data[o + 3]! / 255;
        c[0]! += img.data[o]! * a;
        c[1]! += img.data[o + 1]! * a;
        c[2]! += img.data[o + 2]! * a;
        alpha += a;
      }
    if (alpha <= 0) return p;
    // La città prende anche la luce delle colline sotto di lei, un po' attenuata.
    const k = Math.pow(shade, 0.6) / alpha;
    return mix(p, [c[0]! * k, c[1]! * k, c[2]! * k], alpha / 9);
  }
  return p;
}

/** Scrive una tessera (RGBA, TILE_PX di lato) nel formato scelto; `file` senza estensione. */
async function writeTile(file: string, rgba: Uint8Array): Promise<void> {
  const img = sharp(rgba, { raw: { width: TILE_PX, height: TILE_PX, channels: 4 } }).removeAlpha();
  const out = FORMAT === "avif" ? img.avif({ quality: AVIF_QUALITY, effort: 4 }) : FORMAT === "png" ? img.png() : img.jpeg({ quality: 82 });
  await out.toFile(`${file}.${FORMAT}`);
}

/** Legge una tessera già scritta (RGBA); `file` senza estensione. */
async function readTile(file: string): Promise<Uint8Array> {
  return new Uint8Array(await sharp(`${file}.${FORMAT}`).ensureAlpha().raw().toBuffer());
}

function boxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of g.type === "Polygon" ? [g.coordinates] : g.coordinates)
    for (const [lng, lat] of poly[0]!) {
      box[0] = Math.min(box[0], lng!);
      box[1] = Math.min(box[1], lat!);
      box[2] = Math.max(box[2], lng!);
      box[3] = Math.max(box[3], lat!);
    }
  return box;
}

const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// In fondo: classi e costanti qui sopra sono già pronte.
if (isMainThread) await main();
else await worker();
