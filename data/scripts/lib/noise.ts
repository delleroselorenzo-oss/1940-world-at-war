// Rumore deterministico per le texture del terreno e per mescolarle (niente Math.random: stesso risultato a ogni giro).
// Con `period` il rumore si ripete ogni `period` celle: serve alle texture che si affiancano senza cuciture.

/** Numero tra 0 e 1 che dipende solo da (x, y, seed). */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const wrap = (v: number, period: number) => (period > 0 ? ((v % period) + period) % period : v);

function gradDot(ix: number, iy: number, dx: number, dy: number, period: number, seed: number): number {
  const a = hash2(wrap(ix, period), wrap(iy, period), seed) * Math.PI * 2;
  return Math.cos(a) * dx + Math.sin(a) * dy;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Rumore a gradiente (tipo Perlin) tra circa -0,7 e 0,7; `period` in celle (0 = non si ripete). */
export function gradientNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);
  const a = gradDot(ix, iy, fx, fy, period, seed);
  const b = gradDot(ix + 1, iy, fx - 1, fy, period, seed);
  const c = gradDot(ix, iy + 1, fx, fy - 1, period, seed);
  const d = gradDot(ix + 1, iy + 1, fx - 1, fy - 1, period, seed);
  return a + (b - a) * u + (c - a + (a - b + d - c) * u) * v;
}

/** Somma di ottave (frattale), circa tra -1 e 1. Con `period` ogni ottava si ripete sullo stesso riquadro. */
export function fbm(x: number, y: number, octaves: number, period: number, seed: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += gradientNoise(x * f, y * f, period * f, seed + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return (sum / norm) * 1.4;
}
