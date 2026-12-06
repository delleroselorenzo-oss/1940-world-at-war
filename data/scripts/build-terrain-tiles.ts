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
//   --repaint                  con --area: ridipinge solo quel riquadro, tiene il resto, rifà i livelli ridotti che lo toccano
//
// Formato delle tessere: AVIF (circa metà del JPG a parità di aspetto). Per le prove: TERRAIN_FORMAT=png|jpg|avif,
// TERRAIN_QUALITY (qualità AVIF), TERRAIN_OUT (cartella al posto di client/public/terrain).
//
// Scrive client/public/terrain/<livello>/<i>_<j>.avif e client/public/terrain/manifest.json.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import sharp from "sharp";
import { mapProject, mapUnproject, TERRAIN_RULES, type MapData } from "@waw/shared";
import { fbm } from "./lib/noise.js";
import { decodePng } from "./lib/png.js";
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
const MAP = join(ROOT, "maps", "europe-1933");
const TEXTURES = join(ROOT, "textures", "terrain");
const OUT = process.env.TERRAIN_OUT ?? join(ROOT, "..", "client", "public", "terrain");
const PROGRESS = join(RAW, "terrain-tiles.progress.json");

/** Lato di un pixel del livello 0, in km proiettati. */
const PIXEL_KM = 0.1;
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
const COARSE_DEG = 0.0125;
const LANDCOVER_STEP = 0.01;
const SEA: RGB = [0xa9, 0xc4, 0xd4];
const FOREIGN: RGB = [0xd3, 0xcf, 0xc4];
/** La terra fuori gioco sfuma nel mare entro questa distanza dai bordi dell'immagine e del riquadro della mappa. */
const FADE_KM = 280;

interface Shared {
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
  const repaint = args.includes("--repaint") && areaArg !== null;
  const resume = args.includes("--resume") || repaint;
  const config = JSON.parse(readFileSync(join(MAP, "config.json"), "utf8")) as { bbox: [number, number, number, number] };
  const extent = JSON.parse(readFileSync(join(MAP, "relief.json"), "utf8")) as Shared["extent"];
  const bbox = config.bbox;

  console.log("· Terra delle province e fuori gioco");
  const land = new Raster(bbox, COARSE_DEG);
  const world = JSON.parse(readFileSync(join(RAW, "ne_10m_admin_1_states_provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>;
  for (const f of world.features) if (f.geometry) land.fill(f.geometry, 2);
  const shapes = JSON.parse(readFileSync(join(MAP, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>;
  for (const f of shapes.features) land.fill(f.geometry, 1);
  const coarse = new SharedArrayBuffer(land.width * land.height);
  const codes = new Uint8Array(coarse);
  for (let i = 0; i < codes.length; i++) codes[i] = land.cells[i] === 1 ? 1 : land.cells[i]! > 0 ? 2 : 0;
  const dropped = dropStrayLand(codes, land.width, land.height, bbox[3], COARSE_DEG, STRAY_LAND_KM);
  console.log(`  ${dropped} celle di terra sparsa diventano mare`);

  console.log("· Copertura del suolo");
  const coverGrid = new Raster(bbox, LANDCOVER_STEP);
  const cover = new SharedArrayBuffer(coverGrid.width * coverGrid.height);
  const coverCodes = new Uint8Array(cover);
  const dir = join(RAW, "landcover");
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
        const cell = coverGrid.indexOf(lng0 + (px + 0.5) * LANDCOVER_STEP, top - (py + 0.5) * LANDCOVER_STEP);
        if (cell >= 0) coverCodes[cell] = code;
      }
  }

  console.log("· Pezzi da dipingere");
  const shared: Shared = { bbox, extent, coarse, coarseW: land.width, coarseH: land.height, cover, coverW: coverGrid.width, coverH: coverGrid.height };
  const nx = Math.ceil(extent.width / CHUNK_KM);
  const ny = Math.ceil(extent.height / CHUNK_KM);
  const done = new Map<string, [number, number][]>(resume && existsSync(PROGRESS) ? Object.entries(JSON.parse(readFileSync(PROGRESS, "utf8"))) : []);
  if (!resume) {
    rmSync(OUT, { recursive: true, force: true });
    rmSync(PROGRESS, { force: true });
    done.clear();
  }
  mkdirSync(join(OUT, "0"), { recursive: true });
  const area = areaArg ? ([mapProject([areaArg[0]!, areaArg[1]!]), mapProject([areaArg[2]!, areaArg[3]!]), mapProject([areaArg[0]!, areaArg[3]!]), mapProject([areaArg[2]!, areaArg[1]!])] as [number, number][]) : null;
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
      if (done.has(`${ci}_${cj}`) && !repaint) continue;
      let province = false;
      let any = false;
      for (let y = -3; y <= CHUNK_KM + 3 && !province; y += 1.5)
        for (let x = -3; x <= CHUNK_KM + 3; x += 1.5) {
          const [lng, lat] = mapUnproject([x0 + x, y0 + y]);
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
    for (const [key, [pi, pj]] of parents) {
      if (![0, 1, 2, 3].some((q) => changed.has(`${pi * 2 + (q & 1)}_${pj * 2 + (q >> 1)}`))) continue;
      rebuilt.add(key);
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
    }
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

// ——— Worker: dipinge un pezzo alla volta ———

async function worker() {
  // Un worker per core: libvips non deve aprire altri thread.
  sharp.concurrency(1);
  const shared = workerData as Shared;
  const coarse = new Uint8Array(shared.coarse);
  const cover = new Uint8Array(shared.cover);
  const textures = CLASSES.map((k) => loadTexture(TEXTURES, k, PIXEL_KM));
  const city = loadCities();
  const shapes = (JSON.parse(readFileSync(join(MAP, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>).features.map((f) => ({ geometry: f.geometry, box: boxOf(f.geometry) }));
  const dem10 = new Dem(10, 300);
  const dem7 = new Dem(7, 200);
  const queue: Chunk[] = [];
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const chunk = queue.shift()!;
      const tiles = await paintChunk(chunk, shared, coarse, cover, textures, city, shapes, chunk.province ? dem10 : dem7);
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
  shapes: { geometry: Polygon | MultiPolygon; box: [number, number, number, number] }[],
  dem: Dem,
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
      const [lng, lat] = mapUnproject([ox + (px + 0.5) * PIXEL_KM, oy + (py + 0.5) * PIXEL_KM]);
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
  if (province) {
    const fine = new Raster([box[0] - 0.01, box[1] - 0.01, box[2] + 0.01, box[3] + 0.01], 0.0015);
    for (const s of shapes) if (s.box[0] <= fine.bbox[2] && s.box[2] >= fine.bbox[0] && s.box[1] <= fine.bbox[3] && s.box[3] >= fine.bbox[1]) fine.fill(s.geometry, 1);
    const q = PIXEL_KM / 4;
    for (let py = 0; py < E; py++)
      for (let px = 0; px < E; px++) {
        const i = py * E + px;
        const inner = px >= MARGIN && py >= MARGIN && px < E - MARGIN && py < E - MARGIN;
        if (!inner) {
          prov[i] = fine.valueAt(lngs[i]!, lats[i]!) === 1 ? 1 : 0;
          continue;
        }
        let s = 0;
        for (const [dx, dy] of [[-q, -q], [q, -q], [-q, q], [q, q]] as const) {
          const [lng, lat] = mapUnproject([ox + (px + 0.5) * PIXEL_KM + dx, oy + (py + 0.5) * PIXEL_KM + dy]);
          if (fine.valueAt(lng, lat) === 1) s++;
        }
        prov[i] = s / 4;
      }
  }

  // Altitudine solo sulla terra (in mare 0).
  const isLand = (i: number) => prov[i]! > 0 || foreign[i]! > 0.02;
  const need = new Set<number>();
  for (let i = 0; i < n; i++) if (isLand(i)) need.add(dem.tileOf(lngs[i]!, lats[i]!));
  await dem.ensure(need);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) if (isLand(i)) h[i] = Math.max(0, dem.at(lngs[i]!, lats[i]!));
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
  const near = city.towns.filter((t) => t.x + t.r * 1.4 >= ox && t.x - t.r * 1.4 <= ox + E * PIXEL_KM && t.y + t.r * 1.4 >= oy && t.y - t.r * 1.4 <= oy + E * PIXEL_KM);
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
            terrainWeights(w, lat, e, slope, X, Y);
            variantWeights(X, Y, vw);
            let p: RGB = [0, 0, 0];
            for (let k = 0; k < K; k++) if (w[k]! >= 0.004) addTexture(textures[k]!, k, X, Y, vw, w[k]!, p);
            // Variazioni ampie di tono (decine di km): spezzano ancora la ripetizione.
            const tone = 1 + 0.06 * fbm(X / 30, Y / 30, 2, 0, 71);
            const warm = 5 * fbm(X / 45, Y / 45, 2, 0, 73);
            const shade = clampTo(1 + (shadeAt(hs, i, 1.7) - 1) * 0.85, 0.42, 1.3) * clampTo(1 + (shadeAt(hBig, i, 5) - 1) * 0.3, 0.75, 1.12);
            p = [(p[0] * tone + warm) * shade, p[1] * tone * shade, (p[2] * tone - warm) * shade];
            if (near.length) p = paintTown(p, city, near, X, Y, extent.x, extent.y, lng, lat, slope, shade);
            // Laghi (dalla copertura): stesso colore del mare.
            p = mix(p, SEA, smoothstep(0.45, 0.6, water + 0.15 * fbm(X / 2, Y / 2, 2, 0, 75)));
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
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const s = COVER_SHARES[cover[(gy0 + y) * shared.coverW + gx0 + x]!]!;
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

/** Altitudine dalle tessere "terrarium" di uno zoom, scaricate la prima volta in data/raw/elevation/<zoom>/; le ultime usate restano in memoria. */
class Dem {
  private readonly n: number;
  private readonly cache = new Map<number, Float32Array>();
  constructor(
    private readonly zoom: number,
    private readonly limit: number,
  ) {
    this.n = 2 ** zoom;
  }

  private gx(lng: number) {
    return ((lng + 180) / 360) * this.n * 256;
  }

  private gy(lat: number) {
    return ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * this.n * 256;
  }

  tileOf(lng: number, lat: number): number {
    return Math.floor(this.gx(lng) / 256) * 100000 + Math.floor(this.gy(lat) / 256);
  }

  async ensure(keys: Set<number>): Promise<void> {
    const missing = [...keys].filter((k) => !this.cache.has(k));
    for (const k of keys) {
      const t = this.cache.get(k);
      if (t) {
        this.cache.delete(k);
        this.cache.set(k, t);
      }
    }
    let next = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (next < missing.length) {
          const key = missing[next++]!;
          this.cache.set(key, await this.load(Math.floor(key / 100000), key % 100000));
        }
      }),
    );
    for (const k of this.cache.keys()) {
      if (this.cache.size <= Math.max(this.limit, keys.size)) break;
      if (!keys.has(k)) this.cache.delete(k);
    }
  }

  private async load(tx: number, ty: number): Promise<Float32Array> {
    const file = join(RAW, "elevation", String(this.zoom), `${tx}-${ty}.png`);
    if (!existsSync(file)) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${this.zoom}/${tx}/${ty}.png`;
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${res.status} scaricando ${url}`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
          break;
        } catch (err) {
          if (attempt >= 4) throw err;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }
    const img = decodePng(readFileSync(file));
    const out = new Float32Array(256 * 256);
    for (let i = 0; i < out.length; i++) {
      const o = i * img.channels;
      out[i] = img.data[o]! * 256 + img.data[o + 1]! + img.data[o + 2]! / 256 - 32768;
    }
    return out;
  }

  private value(x: number, y: number): number {
    const t = this.cache.get(Math.floor(x / 256) * 100000 + Math.floor(y / 256));
    if (!t) return 0;
    return t[(y & 255) * 256 + (x & 255)]!;
  }

  at(lng: number, lat: number): number {
    const x = this.gx(lng) - 0.5;
    const y = this.gy(lat) - 0.5;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const a = this.value(ix, iy) + (this.value(ix + 1, iy) - this.value(ix, iy)) * fx;
    const b = this.value(ix, iy + 1) + (this.value(ix + 1, iy + 1) - this.value(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  }
}

/** Raggio dell'abitato (km) dalla popolazione della provincia (migliaia di abitanti), come gli isolati di prima (CityLayer). */
function townRadius(population: number): number {
  return Math.min(22, TERRAIN_RULES.cityRadiusKm + 4 * Math.sqrt(population / 1000));
}

/** Città da dipingere (province urbane e capitali) e le texture dei tetti per regione (build-terrain-textures.ts). */
function loadCities() {
  const data = JSON.parse(readFileSync(join(MAP, "map.json"), "utf8")) as MapData;
  const towns = data.provinces
    .filter((p) => p.type === "urban" || p.isCapital)
    .map((p) => {
      const [x, y] = mapProject(p.center);
      let h = 2166136261;
      for (let k = 0; k < p.id.length; k++) h = Math.imul(h ^ p.id.charCodeAt(k), 16777619);
      // Ogni città prende un pezzo diverso della pianta (spostamento in pixel interi: si legge pixel per pixel).
      return { x, y, r: townRadius(p.population), core: p.isCapital ? 0.4 : 0.3, ox: (h >>> 0) % 512, oy: ((h >>> 9) >>> 0) % 512 };
    });
  const tex = (["med", "north", "east"] as const).map((name) => {
    const img = decodePng(readFileSync(join(TEXTURES, `city_${name}.png`)));
    if (img.width !== img.height) throw new Error(`city_${name}.png deve essere quadrata`);
    return img;
  });
  return { towns, tex };
}

/**
 * Città dipinte (6/12/2026): densità piena nel centro, che cala fino al bordo dell'abitato con un contorno irregolare e
 * non sale sui pendii ripidi; ogni isolato della pianta c'è se la densità supera il suo rango (canale alfa), così verso la
 * periferia le case si diradano tra i campi. Tetti per regione: mediterranei al sud, nord, est. Stessa luce del terreno.
 */
function paintTown(p: RGB, city: ReturnType<typeof loadCities>, near: ReturnType<typeof loadCities>["towns"], X: number, Y: number, x0: number, y0: number, lng: number, lat: number, slope: number, shade: number): RGB {
  let density = 0;
  let core = 0;
  let town = near[0]!;
  const wobble = fbm(X / 6, Y / 6, 2, 0, 300);
  for (const t of near) {
    const d = Math.hypot(X - t.x, Y - t.y) + 0.3 * t.r * wobble;
    const v = 1 - smoothstep(0.45 * t.r, t.r, d);
    if (v > density) {
      density = v;
      core = 1 - smoothstep(0, t.core * t.r, d);
      town = t;
    }
  }
  density *= 1 - smoothstep(0.15, 0.35, slope);
  if (density <= 0.01) return p;
  const med = 1 - smoothstep(45.5, 47.5, lat);
  const east = smoothstep(19, 24, lng) * (1 - med);
  const weights = [med, 1 - med - east, east];
  const size = city.tex[0]!.width;
  // La pianta si piega un po' (spostamenti di pixel interi): le vie non sono righe dritte da un capo all'altro.
  const wx = Math.round(2.5 * fbm(X / 2, Y / 2, 2, 0, 310));
  const wy = Math.round(2.5 * fbm(X / 2, Y / 2, 2, 0, 311));
  const ix = (((Math.floor((X - x0) / PIXEL_KM) + town.ox + wx) % size) + size) % size;
  const iy = (((Math.floor((Y - y0) / PIXEL_KM) + town.oy + wy) % size) + size) % size;
  const o = (iy * size + ix) * 4;
  const c: RGB = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    if (weights[k]! <= 0) continue;
    const img = city.tex[k]!;
    for (let ch = 0; ch < 3; ch++) c[ch]! += img.data[o + ch]! * weights[k]!;
  }
  const rank = city.tex[0]!.data[o + 3]! / 255;
  const built = smoothstep(rank - 0.03, rank + 0.03, density);
  const k = shade * (1 - 0.12 * core);
  return mix(p, [c[0] * k, c[1] * k, c[2] * k], built);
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
