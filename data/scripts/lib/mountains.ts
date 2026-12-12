import { fbm } from "./noise.js";
import { Dem } from "./dem.js";
import { blurred, variantWeights } from "./terrainPaint.js";

// Montagne "modulari" per la mappa del mondo (12/12/2026, idea di Lorenzo: dove stanno le montagne ci devono essere le
// montagne, ma il dettaglio si può ripetere). La forma vera, cioè dove stanno le catene e quanto sono alte, viene
// dall'altitudine leggera (zoom 7, circa 1 km); creste e valloni più piccoli vengono da un campione vero delle Alpi (zoom 10,
// già scaricato per l'Europa), ridotto alle sole forme piccole e reso ripetibile come una texture. Il campione si somma
// all'altitudine con una forza proporzionale al rilievo del posto: pieno sulle catene, niente in pianura.

/** Lato del campione in pixel, e km veri per pixel: steso a circa 0,4 km per pixel le creste vengono grandi il doppio. */
const SIZE = 512;
const SAMPLE_KM = 0.2;
/** Fascia su cui i bordi opposti si fondono. */
const SEAM = 96;
/** Si tengono le forme più piccole di così (sfocatura in pixel tolta dal campione). */
const HIGH_PASS = 4.5;
/** Centri dei campioni: Alpi (Engadina), creste affilate. */
const CENTER: [number, number] = [10.05, 46.62];
/** Altezza delle creste aggiunte, in proporzione al rilievo del posto. */
const STRENGTH = 0.42;
/** Rilievo (m) sotto il quale è pianura e sopra il quale il dettaglio non cresce più. */
const FLAT = 18;
const MAX_RELIEF = 620;

export interface MountainDetail {
  data: Float32Array;
}

/** Campione ripetibile delle creste alpine, con altezza media quadratica 1. */
export async function loadMountainDetail(): Promise<MountainDetail> {
  const dem = new Dem(10, 60);
  const n = SIZE + SEAM;
  const kx = SAMPLE_KM / (111.32 * Math.cos((CENTER[1] * Math.PI) / 180));
  const ky = SAMPLE_KM / 110.57;
  const at = (x: number, y: number): [number, number] => [CENTER[0] + (x - n / 2) * kx, CENTER[1] - (y - n / 2) * ky];
  const need = new Set<number>();
  for (let y = -8; y < n + 8; y += 8) for (let x = -8; x < n + 8; x += 8) need.add(dem.tileOf(...at(x, y)));
  await dem.ensure(need);
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = dem.at(...at(x, y));
  const low = blurred(h, n, n, HIGH_PASS);
  for (let i = 0; i < h.length; i++) h[i] = h[i]! - low[i]!;
  // I bordi si fondono con la fascia che sporge dal lato opposto (pesi a somma di quadrati 1: il rilievo non si spegne).
  const fold = (src: Float32Array, w: number, hgt: number, horizontal: boolean) => {
    const W = horizontal ? w - SEAM : w;
    const H = horizontal ? hgt : hgt - SEAM;
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = horizontal ? x : y;
        const v = src[y * w + x]!;
        if (k >= SEAM) out[y * W + x] = v;
        else {
          const other = horizontal ? src[y * w + x + W]! : src[(y + H) * w + x]!;
          const t = (k + 0.5) / SEAM;
          out[y * W + x] = v * Math.sin((t * Math.PI) / 2) + other * Math.cos((t * Math.PI) / 2);
        }
      }
    return out;
  };
  const data = fold(fold(h, n, n, true), SIZE, n, false);
  let sum = 0;
  for (const v of data) sum += v * v;
  const rms = Math.sqrt(sum / data.length);
  for (let i = 0; i < data.length; i++) data[i] = data[i]! / rms;
  return { data };
}

function sample(d: MountainDetail, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const m = SIZE - 1; // 512: si ripete con una maschera di bit
  const v = (xx: number, yy: number) => d.data[(yy & m) * SIZE + (xx & m)]!;
  const a = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * fx;
  const b = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * fx;
  return a + (b - a) * fy;
}

/** Tre versi del campione, girati e spostati: la ripetizione non si vede. */
const TURNS = [0, 1.05, -0.7].map((a, k) => ({ cos: Math.cos(a), sin: Math.sin(a), ox: k * 173, oy: k * 311 }));

/** Rilievo del posto (m): quanto l'altitudine si muove in una ventina di pixel intorno. */
export function localRelief(h: Float32Array, width: number, height: number): Float32Array {
  const mean = blurred(h, width, height, 9);
  const dev = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) dev[i] = (h[i]! - mean[i]!) ** 2;
  const out = blurred(dev, width, height, 9);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(Math.max(0, out[i]!));
  return out;
}

/**
 * Somma le creste all'altitudine `h` (griglia `width`×`height`, che comincia al pixel (px0, py0) della mappa): modifica `h`.
 */
export function addMountainDetail(detail: MountainDetail, h: Float32Array, width: number, height: number, px0: number, py0: number): void {
  const relief = localRelief(h, width, height);
  const vw = new Float64Array(3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const r = Math.min(MAX_RELIEF, relief[i]! - FLAT);
      if (r <= 0 || h[i]! <= 0) continue;
      const X = px0 + x;
      const Y = py0 + y;
      variantWeights(X / 4, Y / 4, vw);
      let d = 0;
      for (let v = 0; v < TURNS.length; v++) {
        if (vw[v]! < 0.02) continue;
        const t = TURNS[v]!;
        d += vw[v]! * sample(detail, X * t.cos - Y * t.sin + t.ox, X * t.sin + Y * t.cos + t.oy);
      }
      // Creste più alte e più basse a zone: una catena non è tutta uguale.
      const patch = 1 + 0.35 * fbm(X / 60, Y / 60, 2, 0, 301);
      h[i] = Math.max(1, h[i]! + d * r * STRENGTH * patch);
    }
}
