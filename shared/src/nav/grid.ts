import { lerpLngLat, lngDelta } from "../geo.js";
import type { LngLat } from "../map/types.js";
import { BLOCK_EAST, BLOCK_SOUTH, BLOCK_SOUTH_EAST, BLOCK_SOUTH_WEST, type NavData } from "./types.js";

// Operazioni sulla griglia: da coordinate a cella e ritorno, distanze, passaggi bloccati.

export function cellAt(nav: NavData, [lng, lat]: LngLat): number {
  const { bbox, step, width, height } = nav.grid;
  let col = Math.floor((lng - bbox[0]) / step);
  const row = Math.floor((bbox[3] - lat) / step);
  if (nav.grid.wrap) col = ((col % width) + width) % width;
  if (col < 0 || row < 0 || col >= width || row >= height) return -1;
  return row * width + col;
}

export function cellCenter(nav: NavData, cell: number): LngLat {
  const { bbox, step, width } = nav.grid;
  const col = cell % width;
  const row = Math.floor(cell / width);
  return [bbox[0] + (col + 0.5) * step, bbox[3] - (row + 0.5) * step];
}

/**
 * Cella accanto a (col, row) spostata di (dc, dr), o -1 se fuori dalla griglia. Sulla mappa che si srotola la colonna 0
 * confina con l'ultima.
 */
export function neighborCell(nav: NavData, col: number, row: number, dc: number, dr: number): number {
  const { width, height } = nav.grid;
  let nc = col + dc;
  const nr = row + dr;
  if (nr < 0 || nr >= height) return -1;
  if (nc < 0 || nc >= width) {
    if (!nav.grid.wrap) return -1;
    nc = (nc + width) % width;
  }
  return nr * width + nc;
}

/** Differenza di colonna da `a` a `b` (sulla mappa che si srotola, per la via più corta). */
export function colDelta(nav: NavData, a: number, b: number): number {
  const { width } = nav.grid;
  let d = (b % width) - (a % width);
  if (nav.grid.wrap) {
    if (d > width / 2) d -= width;
    else if (d < -width / 2) d += width;
  }
  return d;
}

/** Indice della provincia (in `nav.provinceIds`) sotto il punto, o -1 se mare o fuori gioco. */
export function provinceIndexAt(nav: NavData, at: LngLat): number {
  const cell = cellAt(nav, at);
  return cell < 0 ? -1 : nav.grid.province[cell]! - 1;
}

export function provinceIdAt(nav: NavData, at: LngLat): string | null {
  const i = provinceIndexAt(nav, at);
  return i >= 0 ? nav.provinceIds[i]! : null;
}

/** Distanza approssimata in km tra due punti vicini (proiezione locale, precisa entro pochi km). */
export function flatKm(a: LngLat, b: LngLat): number {
  const lat = ((a[1] + b[1]) / 2) * (Math.PI / 180);
  const dx = lngDelta(a, b) * 111.32 * Math.cos(lat);
  const dy = (b[1] - a[1]) * 110.57;
  return Math.hypot(dx, dy);
}

/** Chiave di un passaggio tra due celle adiacenti, uguale nei due versi. */
export function passageKey(nav: NavData, a: number, b: number): number {
  const cells = nav.grid.width * nav.grid.height;
  return a < b ? a * cells + b : b * cells + a;
}

/**
 * Il passaggio tra due celle adiacenti (anche in diagonale) è bloccato da un fiume?
 * `open` sono i passaggi riaperti da un ponte di barche (chiavi di `passageKey`).
 */
export function isBlocked(nav: NavData, from: number, to: number, open?: ReadonlySet<number>): boolean {
  if (open?.has(passageKey(nav, from, to))) return false;
  const { width, blocked } = nav.grid;
  let dc = colDelta(nav, from, to);
  let dr = Math.floor(to / width) - Math.floor(from / width);
  // Si normalizza in modo che il passaggio vada verso est o verso sud.
  let cell = from;
  if (dr < 0 || (dr === 0 && dc < 0)) [cell, dc, dr] = [to, -dc, -dr];
  const bits = blocked[cell]!;
  if (dr === 0) return (bits & BLOCK_EAST) !== 0;
  if (dc === 0) return (bits & BLOCK_SOUTH) !== 0;
  return (bits & (dc > 0 ? BLOCK_SOUTH_EAST : BLOCK_SOUTH_WEST)) !== 0;
}

/**
 * Il segmento a→b si può percorrere fuori strada? Tutte le celle toccate devono essere
 * ammesse da `canEnter` e nessun passaggio tra loro deve attraversare un fiume.
 */
export function segmentClear(nav: NavData, a: LngLat, b: LngLat, canEnter: (cell: number) => boolean, open?: ReadonlySet<number>): boolean {
  const samples = Math.max(1, Math.ceil(Math.hypot(lngDelta(a, b), b[1] - a[1]) / (nav.grid.step / 4)));
  let prev = cellAt(nav, a);
  if (prev < 0 || !canEnter(prev)) return false;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const cell = cellAt(nav, lerpLngLat(a, b, t));
    if (cell === prev) continue;
    if (cell < 0 || !canEnter(cell)) return false;
    const w = nav.grid.width;
    const adjacent = Math.abs(colDelta(nav, prev, cell)) <= 1 && Math.abs(Math.floor(cell / w) - Math.floor(prev / w)) <= 1;
    if (!adjacent || isBlocked(nav, prev, cell, open)) return false;
    prev = cell;
  }
  return true;
}
