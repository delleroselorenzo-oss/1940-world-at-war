import { Graphics } from "pixi.js";
import { TERRAIN_RULES } from "@waw/shared";
import type { LoadedMap } from "./loadMap.js";
import { project } from "./projection.js";

// Città sulla mappa: da vicino gli isolati del centro abitato, in km come le province. È solo grafica: almeno grande quanto
// la zona di città del gioco (`cityRadiusKm`), di più nelle province più popolose. Gli isolati sono sempre gli stessi per
// ogni città (generati dal suo id), così non cambiano a ogni ridisegno. Niente stemma: il padrone lo dice il colore della
// provincia, le capitali hanno la stella dorata prima del nome (`MapRenderer`).
// Dal 6/12/2026 le città sono dipinte nelle tessere del terreno (build-terrain-tiles.ts): questi isolati servono solo
// quando le tessere non ci sono e si usa la mappa base del rilievo (`enabled` a false con le tessere).

/** L'abitato compare tra queste scale (sfumando): da lontano sarebbe solo una macchia. */
const BLOCKS_FROM = 0.6;
const BLOCKS_FULL = 1.1;
/** Isolati: passo della griglia delle strade e lato di un isolato, in km. */
const BLOCK_STEP = 2;
const BLOCK_SIZE = 1.4;
/** Raggio massimo dell'abitato disegnato, in km. */
const MAX_TOWN_KM = 22;
const BLOCK_COLOR = "#4a3d33";

export class CityLayer {
  /** Isolati, nello spazio della mappa (km): vanno sopra i colori delle province e sotto confini ed etichette. */
  readonly blocks = new Graphics();
  /** False quando le città sono già dipinte nel terreno a tessere. */
  enabled = true;

  constructor(map: LoadedMap) {
    for (const p of map.data.provinces) {
      if (!p.isCapital && p.type !== "urban") continue;
      const [x, y] = project(p.center);
      drawBlocks(this.blocks, x, y, p.id, p.isCapital, townRadius(p.population));
    }
    this.blocks.visible = false;
  }

  update(scale: number): void {
    if (!this.enabled) {
      this.blocks.visible = false;
      return;
    }
    const t = (scale - BLOCKS_FROM) / (BLOCKS_FULL - BLOCKS_FROM);
    this.blocks.visible = t > 0;
    this.blocks.alpha = Math.min(1, Math.max(0, t));
  }
}

/** Isolati di una città su una griglia di strade un po' ruotata: fitti al centro, radi verso il bordo della zona di città. */
function drawBlocks(g: Graphics, cx: number, cy: number, id: string, capital: boolean, radius: number): void {
  const rand = mulberry32(hash(id));
  const angle = rand() * Math.PI;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const n = Math.ceil(radius / BLOCK_STEP);
  // Il centro storico occupa una parte della zona di città; le capitali sono più grandi.
  const core = radius * (capital ? 0.55 : 0.4);
  for (let i = -n; i <= n; i++)
    for (let j = -n; j <= n; j++) {
      const u = i * BLOCK_STEP;
      const v = j * BLOCK_STEP;
      const d = Math.hypot(u, v);
      if (d > radius) continue;
      // Probabilità che ci sia un isolato: piena nel centro, poi cala fino al bordo (i sobborghi).
      const p = d <= core ? 0.95 : 0.75 * (1 - (d - core) / (radius - core)) ** 1.6;
      if (rand() > p) continue;
      // Isolati di misure un po' diverse, qualche volta allungati.
      const w = BLOCK_SIZE * (0.7 + rand() * 0.45) * (rand() < 0.25 ? 1.6 : 1);
      const h = BLOCK_SIZE * (0.7 + rand() * 0.45);
      const corners: number[] = [];
      for (const [a, b] of [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
      ] as const) {
        const x = u + a;
        const y = v + b;
        corners.push(cx + x * cos - y * sin, cy + x * sin + y * cos);
      }
      g.poly(corners);
    }
  g.fill({ color: BLOCK_COLOR, alpha: 0.5 });
}

/** Raggio dell'abitato disegnato, dalla popolazione della provincia (migliaia di abitanti). */
function townRadius(population: number): number {
  return Math.min(MAX_TOWN_KM, TERRAIN_RULES.cityRadiusKm + 4 * Math.sqrt(population / 1000));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Numeri pseudo-casuali ripetibili da un seme (solo grafica). */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
