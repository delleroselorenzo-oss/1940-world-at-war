// Texture PROVVISORIE del terreno, generate al computer (prova del terreno dipinto, docs/da-fare.md).
// Ogni texture è un quadrato che si ripete senza cuciture, vista dall'alto, senza ombre proprie del rilievo (le mette
// build-relief-detail.ts dall'altitudine). Si possono sostituire con texture disegnate a mano con lo stesso nome
// (.jpg o .png, quadrate): build-relief-detail.ts le stende con TEXTURE_KM chilometri per lato.
//
// Scrive data/textures/terrain/{crops,meadow,forest,scrub,rock,snow}.jpg e, per il mondo, desert, jungle e savanna.
// Le città sono disegnate a parte (build-cities.ts).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import { fbm, gradientNoise, hash2 } from "./lib/noise.js";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "textures", "terrain");
/** Lato della texture in pixel (con TEXTURE_KM = 51,2 km sono 50 m per pixel). */
const S = 1024;

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const smooth = (from: number, to: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** Rumore che si ripete sul quadrato: `k` celle per lato. */
const tileNoise = (x: number, y: number, k: number, octaves: number, seed: number) => fbm((x / S) * k, (y / S) * k, octaves, k, seed);

/** Luce da nord-ovest (in alto a sinistra), come l'ombreggiatura del rilievo. */
const LIGHT = (() => {
  const v = [-0.55, -0.55, 0.63];
  const n = Math.hypot(v[0]!, v[1]!, v[2]!);
  return v.map((c) => c / n) as [number, number, number];
})();

interface Blob {
  x: number;
  y: number;
  r: number;
  color: RGB;
  /** Altezza della base: tra due chiome che si coprono vince la più alta. */
  base: number;
}

/** Chiome (alberi, cespugli) su una griglia sfalsata che si ripete: `cell` pixel per cella, `chance` di esserci. */
function blobs(cell: number, chance: number, radius: [number, number], colors: RGB[], seed: number): Blob[] {
  const n = Math.round(S / cell);
  const size = S / n;
  const out: Blob[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (hash2(i, j, seed) > chance) continue;
      out.push({
        x: (i + 0.1 + 0.8 * hash2(i, j, seed + 1)) * size,
        y: (j + 0.1 + 0.8 * hash2(i, j, seed + 2)) * size,
        r: radius[0] + (radius[1] - radius[0]) * hash2(i, j, seed + 3),
        color: colors[Math.floor(hash2(i, j, seed + 4) * colors.length)]!,
        base: hash2(i, j, seed + 5) * 2,
      });
    }
  return out;
}

/** Indice spaziale delle chiome, per trovare quelle vicine a un pixel anche oltre il bordo (la texture si ripete). */
function blobIndex(list: Blob[], bucket: number) {
  const n = Math.ceil(S / bucket);
  const grid: Blob[][] = Array.from({ length: n * n }, () => []);
  for (const b of list) grid[Math.floor(b.y / bucket) * n + Math.floor(b.x / bucket)]!.push(b);
  return (x: number, y: number, reach: number, visit: (b: Blob, dx: number, dy: number) => void) => {
    const span = Math.ceil(reach / bucket);
    const bx = Math.floor(x / bucket);
    const by = Math.floor(y / bucket);
    for (let j = by - span; j <= by + span; j++)
      for (let i = bx - span; i <= bx + span; i++) {
        const wi = ((i % n) + n) % n;
        const wj = ((j % n) + n) % n;
        const ox = (i - wi) * bucket;
        const oy = (j - wj) * bucket;
        for (const b of grid[wj * n + wi]!) visit(b, x - (b.x + ox), y - (b.y + oy));
      }
  };
}

/** La chioma più alta sopra il pixel: colore ombreggiato come una cupola, o null. */
function canopy(near: ReturnType<typeof blobIndex>, x: number, y: number, maxR: number): { color: RGB; h: number } | null {
  let best: { color: RGB; h: number } | null = null;
  near(x, y, maxR + 1, (b, dx, dy) => {
    // Bordo un po' mosso, non un cerchio perfetto.
    const r = b.r * (1 + 0.14 * gradientNoise(dx * 0.35 + b.x, dy * 0.35 + b.y, 0, 7));
    const d2 = (dx * dx + dy * dy) / (r * r);
    if (d2 >= 1) return;
    const nz = Math.sqrt(1 - d2);
    const h = b.base + nz * r * 0.5;
    if (best && best.h >= h) return;
    const lit = (dx / r) * LIGHT[0] + (dy / r) * LIGHT[1] + nz * LIGHT[2];
    const k = 0.55 + 0.6 * Math.max(0, lit) + 0.05 * gradientNoise(x * 0.9, y * 0.9, 0, 9);
    best = { color: scale(b.color, k), h };
  });
  return best;
}

function render(name: string, pixel: (x: number, y: number) => RGB) {
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const c = pixel(x + 0.5, y + 0.5);
      const o = (y * S + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(c[0])));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(c[1])));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(c[2])));
      data[o + 3] = 255;
    }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.jpg`), jpeg.encode({ data, width: S, height: S }, 90).data);
  console.log(`  ${name}.jpg`);
}

/**
 * Campi: blocchi divisi più volte in appezzamenti rettangolari (strisce e riquadri da 1,5 a 6 km, stilizzati come nel resto
 * della mappa), bordi appena mossi, colori smorzati, solchi nel verso lungo, siepi sottili.
 */
function crops() {
  const palette = ["#8fa060", "#b3aa6c", "#7f9257", "#b49a64", "#a39a5e", "#c0b47a", "#869a62", "#a68f62", "#9cab70"].map(hex);
  const hedge = hex("#6b7550");
  const blocks = 8;
  const size = S / blocks;
  render("crops", (x, y) => {
    let wx = x + 5 * tileNoise(x, y, 8, 2, 13);
    let wy = y + 5 * tileNoise(x, y, 8, 2, 14);
    wx = ((wx % S) + S) % S;
    wy = ((wy % S) + S) % S;
    const bi = Math.floor(wx / size);
    const bj = Math.floor(wy / size);
    // Divisione ricorsiva del blocco: sempre lungo il lato più lungo, in un punto a caso tra il 30 e il 70%.
    let [x0, y0, x1, y1] = [bi * size, bj * size, (bi + 1) * size, (bj + 1) * size];
    let id = bi * 977 + bj * 131;
    for (let depth = 0; depth < 4; depth++) {
      const w = x1 - x0;
      const h = y1 - y0;
      if (Math.max(w, h) < 34 || (depth >= 2 && hash2(id, depth, 15) < 0.35)) break;
      const t = 0.3 + 0.4 * hash2(id, depth, 16);
      const vertical = w > h * 1.15 || (h <= w * 1.15 && hash2(id, depth, 17) < 0.5);
      if (vertical) {
        const cut = x0 + w * t;
        if (wx < cut) x1 = cut;
        else x0 = cut;
        id = id * 2 + (wx < cut ? 0 : 1);
      } else {
        const cut = y0 + h * t;
        if (wy < cut) y1 = cut;
        else y0 = cut;
        id = id * 2 + (wy < cut ? 0 : 1);
      }
      id = (id * 2654435761) | 0;
    }
    let c = palette[Math.floor(hash2(id, 1, 18) * palette.length)]!;
    c = scale(c, 0.95 + 0.1 * hash2(id, 2, 18));
    // Solchi in metà dei campi, nel verso lungo.
    if (hash2(id, 3, 18) < 0.5) {
      const along = x1 - x0 > y1 - y0 ? wy : wx;
      c = scale(c, 1 + 0.05 * Math.sin((along / 3.5) * Math.PI * 2));
    }
    c = scale(c, 1 + 0.045 * tileNoise(x, y, 48, 2, 19));
    const edge = Math.min(wx - x0, x1 - wx, wy - y0, y1 - wy);
    return mix(c, hedge, 0.6 * smooth(1.8, 0.3, edge));
  });
}

/** Prati e pascoli: verde a chiazze con qualche cespuglio. */
function meadow() {
  const bushes = blobIndex(blobs(26, 0.3, [2.5, 4.5], ["#5d7044", "#667a49", "#55683e"].map(hex), 21), 64);
  const a = hex("#8e9e5e");
  const b = hex("#a9ae70");
  render("meadow", (x, y) => {
    const t = canopy(bushes, x, y, 5);
    if (t) return t.color;
    let c = mix(a, b, 0.5 + 0.5 * tileNoise(x, y, 8, 4, 22));
    c = scale(c, 1 + 0.05 * tileNoise(x, y, 64, 2, 23));
    return c;
  });
}

/** Bosco: chiome grandi e tonde (stilizzate, circa 1 km) fitte, con le ombre portate nei vuoti. */
function forest() {
  const greens = ["#4f6c55", "#587658", "#4a6650", "#5e7b5c", "#52705a", "#5a7451"].map(hex);
  const near = blobIndex([...blobs(20, 0.95, [9, 14], greens, 31), ...blobs(20, 0.55, [7, 11], greens, 37)], 64);
  const ground = hex("#2e3f33");
  render("forest", (x, y) => {
    const t = canopy(near, x, y, 16.5);
    // Ombra portata verso sud-est dalle chiome vicine.
    const s = canopy(near, x - 4, y - 4, 16.5);
    // Macchie più chiare e più scure: il bosco non è un tappeto uniforme.
    const tone = 1 + 0.08 * tileNoise(x, y, 6, 3, 38);
    if (t) return scale(s && s.h > t.h + 1.5 ? scale(t.color, 0.78) : t.color, tone);
    return scale(ground, s ? 0.75 : 1);
  });
}

/** Macchia mediterranea e zone aride: terra ocra con cespugli scuri fitti. */
function scrub() {
  const near = blobIndex(blobs(13, 0.55, [3, 5.5], ["#6b7445", "#5f6b3f", "#747a4a"].map(hex), 41), 64);
  const a = hex("#b3a676");
  const b = hex("#a39b6c");
  render("scrub", (x, y) => {
    const t = canopy(near, x, y, 6.5);
    const base = scale(mix(a, b, 0.5 + 0.5 * tileNoise(x, y, 10, 3, 42)), 1 + 0.05 * tileNoise(x, y, 64, 2, 43));
    if (t) return t.color;
    const s = canopy(near, x - 2.5, y - 2.5, 6.5);
    return s ? scale(base, 0.8) : base;
  });
}

/** Roccia: creste e crepe (rumore "ridged"), grigio bruno. */
function rock() {
  const dark = hex("#7a7163");
  const light = hex("#bcb2a0");
  render("rock", (x, y) => {
    let ridge = 0;
    let amp = 1;
    let norm = 0;
    for (let o = 0; o < 4; o++) {
      const k = 8 * 2 ** o;
      ridge += (1 - Math.abs(gradientNoise((x / S) * k, (y / S) * k, k, 51 + o))) * amp;
      norm += amp;
      amp *= 0.5;
    }
    ridge /= norm;
    const crack = smooth(0.06, 0.0, Math.abs(gradientNoise((x / S) * 40, (y / S) * 40, 40, 59)));
    let c = mix(dark, light, smooth(0.45, 0.95, ridge));
    c = scale(c, 1 - 0.25 * crack + 0.05 * tileNoise(x, y, 96, 1, 58));
    return c;
  });
}

/** Neve: bianca con ombre fredde appena accennate. */
function snow() {
  render("snow", (x, y) => mix(hex("#dfe5ea"), hex("#f7f8f6"), 0.6 + 0.4 * tileNoise(x, y, 10, 4, 61)));
}

/** Deserto (mappa del mondo, 12/12/2026): sabbia a dune lunghe e ondulate, con chiazze di ghiaia più scura. */
function desert() {
  const sand = hex("#dcc596");
  const crest = hex("#ead9b0");
  const shade = hex("#c2a673");
  const gravel = hex("#b8a37c");
  render("desert", (x, y) => {
    // Dune: onde di traverso al vento, piegate da un rumore che si ripete, con il lato in ombra più corto.
    const bend = 46 * tileNoise(x, y, 4, 3, 71) + 12 * tileNoise(x, y, 14, 2, 72);
    const w = ((((x + y + bend) / S) * 34) % 1 + 1) % 1;
    const dune = w < 0.72 ? w / 0.72 : 1 - (w - 0.72) / 0.28;
    const field = smooth(-0.25, 0.25, tileNoise(x, y, 3, 3, 73));
    let c = mix(sand, w < 0.72 ? crest : shade, 0.62 * field * (w < 0.72 ? dune : 1 - dune * 0.4));
    c = mix(c, gravel, 0.6 * smooth(0.12, 0.42, tileNoise(x, y, 5, 4, 74)));
    return scale(c, 1 + 0.035 * tileNoise(x, y, 64, 2, 75));
  });
}

/** Foresta tropicale: chiome fittissime, più scure e più verdi del bosco, con qualche albero emergente chiaro. */
function jungle() {
  const greens = ["#3c6444", "#42704a", "#38593f", "#4a7a4c", "#3f6a42"].map(hex);
  const near = blobIndex([...blobs(16, 0.98, [8, 12], greens, 81), ...blobs(16, 0.7, [6, 10], greens, 87), ...blobs(54, 0.4, [11, 14], ["#5d8c50", "#6a9455"].map(hex), 89)], 64);
  const ground = hex("#233a2a");
  render("jungle", (x, y) => {
    const t = canopy(near, x, y, 16.5);
    const s = canopy(near, x - 3, y - 3, 16.5);
    const tone = 1 + 0.09 * tileNoise(x, y, 6, 3, 88);
    if (t) return scale(s && s.h > t.h + 1.5 ? scale(t.color, 0.8) : t.color, tone);
    return scale(ground, s ? 0.8 : 1);
  });
}

/** Savana: erba gialla e bruciata con acacie sparse. */
function savanna() {
  const near = blobIndex(blobs(30, 0.5, [4, 7.5], ["#6f7d45", "#7c874c", "#65733f"].map(hex), 91), 64);
  const a = hex("#c0ac6a");
  const b = hex("#a9a262");
  render("savanna", (x, y) => {
    const t = canopy(near, x, y, 8.5);
    const base = scale(mix(a, b, 0.5 + 0.5 * tileNoise(x, y, 7, 4, 92)), 1 + 0.05 * tileNoise(x, y, 64, 2, 93));
    if (t) return t.color;
    const s = canopy(near, x - 3, y - 3, 8.5);
    return s ? scale(base, 0.8) : base;
  });
}

// Senza argomenti tutte; con i nomi (`build:textures -- desert jungle`) solo quelle.
const ALL = { crops, meadow, forest, scrub, rock, snow, desert, jungle, savanna };
const wanted = process.argv.slice(2);
console.log(`· Texture provvisorie del terreno in ${OUT}`);
for (const [name, draw] of Object.entries(ALL)) if (wanted.length === 0 || wanted.includes(name)) draw();
