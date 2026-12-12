// Dati del terreno di tutto il mondo per build-terrain-tiles.ts --map world-1939 (12/12/2026), in versione leggera:
//  - altitudine: tessere "terrarium" dello zoom 7 (circa 0,9 km per pixel alle nostre latitudini), solo quelle che toccano le
//    province, in data/raw/elevation/7 (archivio pubblico AWS Terrain Tiles; circa 4.400 tessere, 250 MB). Il dettaglio più
//    fino lo aggiunge lib/mountains.ts;
//  - copertura del suolo: MODIS (NASA GIBS) a 0,02°, in data/raw/landcover-world.
// Si può rilanciare: scarica solo quello che manca.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ZOOM = 7;
const N = 2 ** ZOOM;
/** Lato dei riquadri della copertura del suolo, in gradi, e passo dei pixel. */
const CHUNK = 18;
const STEP = 0.02;
const SOUTH = -60;
const NORTH = 84;

const shapes = JSON.parse(readFileSync(join(ROOT, "maps", "world-1939", "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon>;

/** Tessere dello zoom 7 che toccano le province: bordi campionati e righe interne riempite, con un vicino di margine. */
function elevationTiles(): Set<string> {
  const need = new Set<string>();
  const add = (x: number, y: number) => {
    if (y >= 0 && y < N) need.add(`${((Math.floor(x) % N) + N) % N}-${Math.floor(y)}`);
  };
  const m = 0.12;
  for (const f of shapes.features)
    for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const pts = poly[0]!.map(([lng, lat]) => [((lng! + 180) / 360) * N, ((1 - Math.log(Math.tan(Math.PI / 4 + (lat! * Math.PI) / 360)) / Math.PI) / 2) * N] as const);
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!];
        const s = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 8) + 1;
        for (let k = 0; k <= s; k++) for (const dx of [-m, m]) for (const dy of [-m, m]) add(a[0] + ((b[0] - a[0]) * k) / s + dx, a[1] + ((b[1] - a[1]) * k) / s + dy);
      }
      const ys = pts.map((p) => p[1]);
      for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
        const Y = y + 0.5;
        const xs: number[] = [];
        for (let i = 1; i < pts.length; i++) {
          const [a, b] = [pts[i - 1]!, pts[i]!];
          if (a[1] > Y !== b[1] > Y) xs.push(a[0] + ((Y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
        xs.sort((p, q) => p - q);
        for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.floor(xs[i]!); x <= xs[i + 1]!; x++) add(x, y);
      }
    }
  return need;
}

async function download(jobs: { file: string; url: string }[], parallel: number, label: string): Promise<void> {
  const todo = jobs.filter((j) => !existsSync(j.file));
  console.log(`· ${label}: ${jobs.length} immagini, ${todo.length} da scaricare`);
  let next = 0;
  let done = 0;
  let bytes = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (next < todo.length) {
        const { file, url } = todo[next++]!;
        for (let attempt = 1; ; attempt++) {
          try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${res.status} scaricando ${url}`);
            const data = new Uint8Array(await res.arrayBuffer());
            // Un servizio in difficoltà risponde con un testo di errore: solo PNG veri.
            if (data[0] !== 0x89 || data[1] !== 0x50) throw new Error(`Non è un'immagine: ${url}`);
            writeFileSync(file, data);
            bytes += data.length;
            break;
          } catch (err) {
            if (attempt >= 5) throw err;
            await new Promise((r) => setTimeout(r, 1500 * attempt));
          }
        }
        if (++done % 250 === 0 || done === todo.length) console.log(`  ${done}/${todo.length} · ${(bytes / 1e6).toFixed(0)} MB`);
      }
    }),
  );
}

const elevation = join(ROOT, "raw", "elevation", String(ZOOM));
const landcover = join(ROOT, "raw", "landcover-world");
mkdirSync(elevation, { recursive: true });
mkdirSync(landcover, { recursive: true });

const covers: { file: string; url: string }[] = [];
for (let lng = -180; lng < 180; lng += CHUNK)
  for (let lat = SOUTH; lat < NORTH; lat += CHUNK) {
    const size = Math.round(CHUNK / STEP);
    covers.push({
      file: join(landcover, `${lng}_${lat}.png`),
      url:
        "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap" +
        `&LAYERS=MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual&STYLES=&CRS=EPSG:4326&BBOX=${lat},${lng},${lat + CHUNK},${lng + CHUNK}` +
        `&WIDTH=${size}&HEIGHT=${size}&FORMAT=image/png&TIME=2020-01-01`,
    });
  }
await download(covers, 4, "Copertura del suolo (NASA GIBS)");
await download(
  [...elevationTiles()].map((key) => ({ file: join(elevation, `${key}.png`), url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${key.replace("-", "/")}.png` })),
  12,
  "Altitudine (AWS Terrain Tiles, zoom 7)",
);
