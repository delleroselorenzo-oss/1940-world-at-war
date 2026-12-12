import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { fbm, hash2 } from "./noise.js";
import { decodePng, type Image } from "./png.js";

// Il "pennello" del terreno dipinto (build-terrain-tiles.ts): quali tipi di terreno ci sono in un punto, con che peso,
// e il colore che ne viene mescolando le texture ripetute di data/textures/terrain (build-terrain-textures.ts).

export type RGB = [number, number, number];

/** Gli ultimi tre solo nella mappa del mondo (lib/worldPaint.ts): in Europa pesano sempre zero. */
export const CLASSES = ["crops", "meadow", "forest", "scrub", "rock", "snow", "desert", "jungle", "savanna"] as const;
export type Kind = (typeof CLASSES)[number];
export const K = CLASSES.length;
const idx = (k: Kind) => CLASSES.indexOf(k);

/** Km coperti da un lato di ogni texture. */
export const TEXTURE_KM = 51.2;

/** Copertura MODIS (colori delle tessere GIBS) → quote dei tipi di terreno; "water" (laghi) a parte. */
export const LANDCOVER: [string, Partial<Record<Kind | "water", number>>][] = [
  ["33,138,33", { forest: 1 }],
  ["49,204,49", { forest: 1 }],
  ["152,204,49", { forest: 1 }],
  ["150,250,150", { forest: 1 }],
  ["141,186,141", { forest: 1 }],
  ["218,235,157", { forest: 0.6, meadow: 0.2, crops: 0.2 }],
  ["250,239,115", { crops: 0.45, meadow: 0.25, forest: 0.3 }],
  ["255,213,0", { crops: 0.5, meadow: 0.5 }],
  ["153,147,86", { crops: 0.55, forest: 0.25, meadow: 0.2 }],
  ["240,185,103", { crops: 1 }],
  ["255,0,0", { crops: 0.7, meadow: 0.3 }],
  ["245,222,179", { scrub: 1 }],
  ["186,141,141", { scrub: 1 }],
  ["191,191,189", { meadow: 1 }],
  ["71,131,181", { meadow: 1 }],
  ["255,255,255", { snow: 1 }],
  ["134,202,227", { water: 1 }],
];
/** Codice (1…) di ogni colore della copertura; 0 = nessun dato. */
export const LANDCOVER_CODE = new Map(LANDCOVER.map(([color], i) => [color, i + 1]));

/** Quote (K tipi di terreno + acqua) per ogni codice della copertura. */
export const COVER_SHARES: Float32Array[] = [
  // Nessun dato (coste): campi e prati.
  Float32Array.from([...CLASSES.map((k) => (k === "crops" || k === "meadow" ? 0.5 : 0)), 0]),
  ...LANDCOVER.map(([, m]) => Float32Array.from([...CLASSES.map((k) => m[k] ?? 0), m.water ?? 0])),
];

/**
 * Pesi dei tipi di terreno (somma 1) in un punto: quote della copertura `w` (già lette), corrette con altitudine `e`
 * e pendenza, poi sporcate con un rumore e accentuate, così i confini sono frastagliati.
 * Più a nord il limite degli alberi, la roccia e la neve scendono; più a sud salgono; i campi del sud salgono di più.
 */
export function terrainWeights(w: Float64Array, lat: number, e: number, slope: number, X: number, Y: number): void {
  const below = (from: number, to: number, v: number) => 1 - smoothstep(from, to, v);
  const high = e + (lat > 45 ? (lat - 45) * 60 : -(45 - lat) * 50);
  const south = smoothstep(41, 45, lat);
  const cropsFrom = 1100 - 450 * south;
  const cropsTo = 1700 - 600 * south;
  w[idx("crops")] = (w[idx("crops")]! + 0.25 * below(400, 700, e)) * below(0.07, 0.2, slope) * below(cropsFrom, cropsTo, e);
  w[idx("forest")] = (w[idx("forest")]! + 0.55 * smoothstep(0.1, 0.3, slope) + 0.25 * smoothstep(500, 900, e)) * below(1650, 1950, high);
  w[idx("meadow")]! += 0.04 + 0.7 * smoothstep(1500, 1850, high) * below(2300, 2600, high);
  w[idx("rock")]! += 1.3 * smoothstep(1750, 2350, high) * (0.4 + smoothstep(0.2, 0.5, slope)) + 0.9 * smoothstep(0.6, 1, slope);
  w[idx("snow")]! += 1.6 * smoothstep(2350, 2750, high);
  let sum = 0;
  for (let k = 0; k < K; k++) {
    const v = w[k]! <= 0 ? 0 : (w[k]! * Math.exp(1.1 * fbm(X / 6, Y / 6, 3, 0, 200 + k * 17))) ** 3;
    w[k] = v;
    sum += v;
  }
  if (sum <= 0) {
    w.fill(0);
    w[idx("meadow")] = 1;
    return;
  }
  for (let k = 0; k < K; k++) w[k]! /= sum;
}

export interface Texture {
  size: number;
  /** Km per pixel della texture (dopo averla rimpicciolita fino a circa un pixel dell'immagine). */
  km: number;
  data: Float32Array;
}

/** Texture di un tipo di terreno (`<tipo>.png` o `.jpg`), rimpicciolita finché i suoi pixel non sono più piccoli di `pixelKm`. */
export function loadTexture(dir: string, kind: Kind, pixelKm: number): Texture {
  const png = join(dir, `${kind}.png`);
  let img: Image;
  if (existsSync(png)) img = decodePng(readFileSync(png));
  else {
    const j = jpeg.decode(readFileSync(join(dir, `${kind}.jpg`)), { useTArray: true });
    img = { width: j.width, height: j.height, channels: 4, data: j.data };
  }
  let size = img.width;
  let data = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = img.data[i * img.channels + c]!;
  while ((TEXTURE_KM / size) * 2 <= pixelKm * 1.01) {
    const half = size / 2;
    const next = new Float32Array(half * half * 3);
    for (let y = 0; y < half; y++)
      for (let x = 0; x < half; x++)
        for (let c = 0; c < 3; c++)
          next[(y * half + x) * 3 + c] =
            (data[(2 * y * size + 2 * x) * 3 + c]! + data[(2 * y * size + 2 * x + 1) * 3 + c]! + data[((2 * y + 1) * size + 2 * x) * 3 + c]! + data[((2 * y + 1) * size + 2 * x + 1) * 3 + c]!) / 4;
    data = next;
    size = half;
  }
  return { size, km: TEXTURE_KM / size, data };
}

function sampleTexture(t: Texture, u: number, v: number, out: RGB, weight: number): void {
  const x = u / t.km - 0.5;
  const y = v / t.km - 0.5;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const s = t.size;
  const x0 = ((ix % s) + s) % s;
  const y0 = ((iy % s) + s) % s;
  const x1 = (x0 + 1) % s;
  const y1 = (y0 + 1) % s;
  const d = t.data;
  for (let c = 0; c < 3; c++) {
    const a = d[(y0 * s + x0) * 3 + c]! + (d[(y0 * s + x1) * 3 + c]! - d[(y0 * s + x0) * 3 + c]!) * fx;
    const b = d[(y1 * s + x0) * 3 + c]! + (d[(y1 * s + x1) * 3 + c]! - d[(y1 * s + x0) * 3 + c]!) * fx;
    out[c]! += (a + (b - a) * fy) * weight;
  }
}

/** Tre varianti di ogni texture (girate e spostate), scelte da un rumore ampio con passaggi brevi: la ripetizione non si vede. */
const VARIANTS = [0, 0.6, -0.45].map((angle, v) => ({ cos: Math.cos(angle), sin: Math.sin(angle), ox: hash2(v, 1, 81) * 400, oy: hash2(v, 2, 81) * 400 }));

export function variantWeights(X: number, Y: number, out: Float64Array): void {
  let sum = 0;
  for (let v = 0; v < VARIANTS.length; v++) {
    out[v] = Math.exp(4 * fbm(X / 70, Y / 70, 2, 0, 90 + v * 13));
    sum += out[v]!;
  }
  let norm = 0;
  for (let v = 0; v < VARIANTS.length; v++) {
    out[v] = out[v]! / sum >= 0.02 ? out[v]! / sum : 0;
    norm += out[v]!;
  }
  for (let v = 0; v < VARIANTS.length; v++) out[v]! /= norm;
}

/** Aggiunge a `out` il colore della texture `k` nel punto (X, Y) in km, con peso `weight`. */
export function addTexture(t: Texture, k: number, X: number, Y: number, vw: Float64Array, weight: number, out: RGB): void {
  for (let v = 0; v < VARIANTS.length; v++) {
    const wv = vw[v]!;
    if (wv === 0) continue;
    const { cos, sin, ox, oy } = VARIANTS[v]!;
    sampleTexture(t, X * cos - Y * sin + ox + k * 7.3, X * sin + Y * cos + oy + k * 3.1, out, wv * weight);
  }
}

/** Sfocatura gaussiana approssimata (tre passate di media mobile per verso). */
export function blurInPlace(data: Float32Array, width: number, height: number, sigma: number): void {
  const r = Math.max(1, Math.round(sigma * 1.2));
  const line = new Float32Array(Math.max(width, height));
  const pass = (len: number, at: (j: number) => number) => {
    for (let rep = 0; rep < 3; rep++) {
      let s = 0;
      let w = 0;
      for (let j = 0; j < Math.min(r, len); j++) {
        s += data[at(j)]!;
        w++;
      }
      for (let j = 0; j < len; j++) {
        if (j + r < len) {
          s += data[at(j + r)]!;
          w++;
        }
        if (j - r - 1 >= 0) {
          s -= data[at(j - r - 1)]!;
          w--;
        }
        line[j] = s / w;
      }
      for (let j = 0; j < len; j++) data[at(j)] = line[j]!;
    }
  };
  for (let y = 0; y < height; y++) pass(width, (j) => y * width + j);
  for (let x = 0; x < width; x++) pass(height, (j) => j * width + x);
}

export function blurred(values: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const copy = Float32Array.from(values);
  blurInPlace(copy, width, height, sigma);
  return copy;
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function smoothstep(from: number, to: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
}
